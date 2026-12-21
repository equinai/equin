# speech

The local speech host: on-device speech-to-text (Parakeet TDT v3) behind a
voice detector (Silero VAD v5), text-to-speech (Phonon 31M English) and
end-of-turn detection (Smart Turn v3.2), on MLX and numpy — the plumbing of the
conversation voice mode. Plans: `research/2026-12-10-primitives-local-voice-input-v2.md`
(the host), `research/2026-12-17-conversations-voice-mode.md` (voice mode;
this plugin is its stages 1–2).

## Opt-in, and what it costs

Nothing here costs an install that never opts in:

- **Dependencies** (`deps/`): `speech-python` (a uv env, ≈470 MB: mlx,
  parakeet-mlx, mlx-audio, websockets) and one sha256-pinned model download
  per engine (`speech-parakeet-v3` 2.5 GB, `speech-phonon-31m-en` 103 MB,
  `speech-smart-turn-v3` 32 MB, `speech-silero-vad` 2 MB — every transcribe
  engine's, so a machine set up before it sees Update) are
  infra/deps declarations — installed only by `useSpeechSetup(engine).install()`,
  which the user's Set up press calls. That install marks them **kept**
  (infra/deps): an upgrade that moves one (a `uv.lock` bump, a new `uv`) is
  installed by main on its next boot instead of asking the user to set up
  again, and `useSpeechSetup` reads a kept dependency's `absent` as `update`
  (the button says Update, sized by what is missing). An old identity is
  swept after 14 days unused. A dictation-only user carries mlx-audio's
  ≈170 MB in the env, never in memory: an engine imports its packages in its
  `load`.
- **Process** (`machine/`): `speech.host` (`defineDaemon`, on-demand) is a
  child of the backend, spawned by a session's first `open` once the engine's
  deps are ready. It exits on its own 10 min after its last session
  (`--idle-exit-s`), and with its backend. One host per **env**: its socket
  (`services/speech-host/<backend pid>-<env key>.sock`) and daemon instance are
  keyed by the `speech-python` folder, so when the env moves (a voice set up
  after dictating, an upgrade) the next session starts a host on the new env
  and the old one finishes its sessions and idles out. The relay never
  installs: a missing dependency answers `error { kind: "needs-setup" }`.
- **Page** (`web/`): `useSpeechSession` / `useSpeakSession` load nothing and
  open no socket before `start()`; `prompt-editor/voice-input` lazy-loads the
  first.

## Scheduling tier

The host runs at the tier of a GUI app's interactive work (`python/equin_speech/priority.py`):
it leaves darwinbg, and its loop thread and every engine thread run at
`QOS_CLASS_USER_INTERACTIVE` — someone waits on every frame it makes. This is
the cause-level answer to the stage-0 stalls (load 45–61: 6 s to first audio,
RTF up to 23): the GPU work per step is milliseconds, the threads waited for a
CPU behind builds and agents at the same default QoS. Measured 2026-12-17 on
the M5 Pro (18 cores) with CPU burners at default QoS, Phonon, same sentences:

| Load average | Default QoS (before) | User-interactive (now) |
|---|---|---|
| 2 (idle) | RTF 0.14, first audio 20 ms | RTF 0.04, 6 ms |
| 12–25 (36 burners) | RTF 1.08–1.17 (slower than real time), 150–230 ms | RTF 0.04–0.06, 2–23 ms |
| 50–57 (72 burners) | — | RTF 0.09–0.31 |

(Default QoS also lands the threads on efficiency cores when idle.) The
player's stall handling below is the bound around what remains.

The tier is the same in every checkout: a host starts only for a speech
session (a page's microphone or voice, or a selftest run by hand) — no
automated test or check starts one — so a host on an agent worktree mostly
serves a person testing that build, who waits on its frames as much as on
main's.

## Memory

The host holds Parakeet's 1.2 GB of weights and live arrays (peak 2.2 GB),
Phonon's 0.1 GB, and MLX's **buffer cache, capped at 512 MB**
(`python/equin_speech/memory.py`, set at start). MLX keeps every freed Metal
buffer for reuse up to its memory limit (60.8 GB here), and Parakeet's window
changes length each step, so uncapped the cache only grew: a voice-mode host
reached 10.3 GB in 18 min. A cap of 0 triples the step time; why 512 MB, with
the measurements: `memory.py`.

No host-admission grant: admission measures the host as the rest of the
machine (`otherBytes`, `infra/host/host-admission`), like any app the person
runs, and a person's session is never queued behind agent work.

## The wire

`core/protocol.ts` (`SPEECH_PROTOCOL` 5), spoken end to end — page ⇄ relay
(`machine/internal/relay.ts`) ⇄ host (`python/equin_speech/server.py`,
WebSocket over the host's Unix socket). The first client message is `open`
(`SpeechOpen`); its `capability` decides the rest.

- **transcribe** — client: `open { protocol, capability: "transcribe",
  engine, turn? }`, then binary 16 kHz mono s16le PCM frames, `settle` (and,
  with a `turn` engine, `judge { from }`) any number of times, then
  `finish`. Host: `warming` / `ready`, `voice { at }` (the voice detector
  heard speech in the 32 ms from sample `at`), `partial { text }`
  (replaced by the next), `final { text }` (appended, never revised),
  `settled` (answers each `settle`, in order, once its finals are sent; the
  stream stays open), `judged { complete }` (answers each `judge`, in
  order), `done` (answers `finish`), `error { kind, message }`.
  **`judge`** asks the turn engine whether the turn — the audio from sample
  `from` (counted from the session's first sample sent) to the last sent
  before it, at most its last 8 s (the host keeps a ring of them) — sounds
  finished: `complete` is the model's chance, 0–1. `useSpeechSession({ turn
  })` names the engine; `judge(from)` resolves with the chance; `onVoice(at)`
  says where each voiced frame starts, in those samples.
  **`settle`** is for a caller that decides a pause ends a turn: everything
  heard so far becomes `final` at once (the engine's ~2 s draft decoded
  against silence) instead of after 2 s more audio or `finish`.
  `useSpeechSession().settle()` resolves on its `settled`.
  `useSpeechSession({ muted })`: while `muted` is true the microphone keeps
  streaming, as silence (the frames zeroed in the page) — the engine's clock
  and draft go on, it just hears nothing (voice mode: the user's mute).
  `useSpeechSession({ onVoice })`: called per `voice` — each 32 ms the
  host's **voice detector** heard as speech, never while muted (the host
  hears silence then) — the pause a caller ends a turn on is the voice's,
  since the engine's draft trails it by a second or two.
  `useSpeechSession({ onSound })`: each captured frame well above the room
  (the page's level gate, `core/voice-gate.ts`, `gateFrame`: over
  `VOICE_RMS_MIN`, about −50 dBFS, and ×4 the room's floor, which follows
  the room), speech or not — a caller reads sound with no `onVoice` after
  it as noise.
  **Only speech reaches the engine** (`python/equin_speech/speech_gate.py`):
  every transcribe session runs Silero VAD v5 (MIT, the engine's
  `TranscribeEngine.vad`) on each 32 ms as it lands
  (`engines/silero_vad.py`, numpy, ≈ 1 ms per chunk on a CPU core); speech
  is a run of at least 5 chunks (160 ms, `MIN_SPEECH_CHUNKS`) over its
  threshold — loud music and a fan cross it for 1–3 chunks (music alone was
  sent as "Yeah"), the shortest word said alone holds 9 or more — so a
  `voice` can come up to ≈ 130 ms after its chunk, at a run's start only; a
  chunk
  is heard as it is within 10 chunks (≈ 320 ms) before detected speech or
  10 (≈ 320 ms) after it, and as silence of the same length otherwise — so
  the session's clock is unchanged and rain, keys, a fan or music alone
  never become words. Speech itself is released at once; only an
  utterance's start waits for its prefix. `settle` / `finish` decide what
  is held first. Before (a level gate only), Parakeet made words up from a
  quiet room and voice mode sent them as turns ("It was", "I could have
  been": conv-1797771861-qmgdbz, 2026-12-20). Design and measurements:
  `research/2026-12-20-conversations-voice-mode-noise.md`. The turn engine
  still judges the audio as it was. **A word over silence is never kept**
  (`engines/parakeet.py` `_kept`): Parakeet makes words up from digital
  silence and faint noise ("Yeah.", "Mm-hmm.", "No, no." — measured on
  zeros and −70 / −90 dBFS noise), and the gate feeds it silence; a word
  token with no sound within 4 encoder frames (≈ 320 ms) is dropped (a
  muted microphone, zeros too, makes no words either). Punctuation stays.
- **speak** — client: `open { protocol, capability: "speak", voice }` (a
  voice, never an engine), then `say { id, text }` (one sentence each,
  queued), `stop`, `finish`. Host: `warming`, `ready { sampleRate }`,
  `started { id }`, then binary mono s16le frames at `sampleRate` (≈80 ms
  each) that belong to that sentence, `spoken { id }`; `stopped` (answers each
  `stop`), `done` (answers `finish`, once everything said was spoken),
  `error`. **`stop`** takes effect when it lands, not when the host's queue
  reaches it: the sentence being generated is cut at its next frame (no
  `spoken` for it), every `say` sent before the stop is dropped, and says
  sent after it are spoken right away. Nothing said before a stop makes
  another `started`, frame or `spoken` after its `stopped`.
- The relay passes everything through but `open`: it sends the host
  `SpeechHostOpen` — the same plus `modelDir` (the engine's installed model
  folder), for a transcribe session its voice detector's `vadModelDir` and,
  naming a turn engine, its `turnModelDir`, and for speak, `engine` and `engineVoice` (the voice's
  engine and its name for it). It speaks only `error`: no host to reach, an unknown
  engine or voice, or the host's socket closed with a code other than 1000
  (the host died mid-session).
- **One-shot, reopened once in the open.** The page's socket is
  `useOneShotWebSocket` (`primitives/networking`): a close the page did not
  ask for is never turned into a new session behind its back. The page
  closes the socket itself on `done` and `error`. What a loss becomes is
  each hook's decision, by where the session was:
  - lost before `ready`, a host `error`, or a new session lost before its
    `ready`: an error (the caller's Restart);
  - lost after `ready` with no word from the host — the link dropped (the
    backend restarted: the relay and the host are its) — ONE new session on
    the same playback / microphone, so no new gesture is needed (the
    AudioContext and the capture are kept; sticky activation is never
    asked again). The state says `reconnecting` until the new `ready`.
    - **speak**: sentences the player holds whole play on; every other
      sentence (cut while made, or not started) is said again from its
      start under its own id (`PcmPlayer.remake`), then what was said
      meanwhile. A sentence heard in part is heard again from its start.
    - **transcribe**: the draft shown is handed to `onFinal` (its words
      were heard); the words the engine had not drafted yet are lost (≈ the
      last second or two). Audio captured meanwhile is held and sent once
      the new session opens, behind the settles and judges still owed,
      asked again (a judge then hears only the new session's audio — the
      turn is sent either way). While finishing, the draft is kept and the
      session ends.
  - The host's socket is per backend PROCESS
    (`<backend pid>-<env key>.sock`): during a hot restart the new backend
    starts its own host beside the old one. On one shared path the old
    host, exiting with its backend, unlinked the new one's socket file and
    left it unreachable (task-1797622991-pj1suu).
- Under a transport no URL reaches (the demo's in-browser server) no socket
  can open: both session hooks answer state `unavailable` and `start()` does
  nothing.

Bump `SPEECH_PROTOCOL` on any change; the host refuses another.

## Engines and voices

Engines are a closed list, plain data in `core/engines.ts`: id, `capability`
(the `open` it serves; `turn`: never a session of its own, named by a
transcribe session's `open`; `vad`: never a session of its own, a transcribe
engine's `vad`, run by every session of it), `model` (its model files' infra/deps id), size, and
for a speak engine its output `sampleRate` (the page builds its playback
context at that rate inside the user's gesture, before the host answers;
`ready` must agree). Every engine runs in the one Python env;
`speechEngineDeps(engine)` is what setting it up installs. The host takes no
engine list: it loads an engine on the first session naming it (by id and
`modelDir`; a new folder for an id — an upgraded model — replaces it), so an
engine installed while the host runs is served at once.

Voices are a closed list too (`core/voices.ts`, `SPEECH_VOICES`): id, label
(the speaker's name), engine, `language` (BCP 47 primary subtag), `locale`
(its accent, `en-US`), `gender` (for languages that mark it), `engineVoice`
(for Phonon: a voice FILE in the model folder — a bare name makes mlx-audio
fetch from the hub). `speechVoice(id)`, `speechVoicesFor(language)`,
`voiceEngine(voice)`. Setup is per engine: `useSpeechSetup(voice.engine)`.

Today: 12 English voices of Gradium's catalogue (`gradium/phonon-voices`,
Apache 2.0, pinned at one commit in `deps/internal/phonon-model.ts`), three
per accent (US, UK) and gender, chosen for reading replies (calm and clear;
not the catalogue's bubbly, theatrical or character voices). The default,
`phonon-en-reuben`, is the model's own `default-voice.safetensors` — byte for
byte Gradium's Reuben. Every one of the catalogue's 30 English voices speaks
on the 31M model; its French, German, Spanish… voices do not (the 31M model
reads French text with English pronunciation — measured 2026-12-17), so
another language needs another engine.

**The preferred voice** is a setting, one field per language
(`speechVoiceConfig`, Settings → Config, derived from the catalogue);
`usePreferredVoice(language)` reads it (`loading` until the document is
known) and `pick(id)` writes it.

Adding a voice of an existing engine: its file in the engine's model
dependency, its entry in `SPEECH_VOICES` (`deps/engine-models.test.ts` checks
the file is downloaded). Adding an engine: its model dep in `deps/`
(`speechModelDeps`), its entry in `SPEECH_ENGINES`, its module in
`equin_speech.engines` — `CAPABILITY`, `load(model_dir)`, and per capability
`Model.open_stream` / `Stream.feed` / `settle` / `finish` (transcribe) or
`Model.sample_rate` / `voice(engine_voice)` / `speak(voice, text)` → one frame
per `next()` (speak; build any per-utterance state fresh — Phonon's reused
voice state conditions each sentence on the last). A new capability adds its
`open` variant, its message kinds and its own session loop in `server.py`.

**Parakeet between utterances.** A voice-mode session stays open for minutes,
mostly silent. Past `QUIET_CONTEXT` encoder frames (4 s) after the last
settled word with no draft open, the stream keeps only that much left context
and resets its decoder state (`_between_utterances`): a long window of
silence, normalized per window, and a decoder state carried across it left
the engine deaf — measured, nothing transcribed after a pause of 12 s or more,
8 s fine. Both halves are needed; either alone still lost the next sentence.
Known, older than this: a `settle` in the middle of a sentence can change a
word near it (a 26 s paragraph settled at 3 / 9.5 / 20 s: "checker" →
"cherker"); voice mode only settles after a pause.

## Saying text: `speakableSentences`

`core/speakable.ts` turns (streamed) markdown into what a voice says, one
sentence per `say`: code blocks, tables, rules, images and URLs left out,
markup characters stripped (a tag's text is kept), split at `.` `!` `?` +
whitespace (not after an abbreviation or at an ellipsis), the first sentence
cut after its first clause of ≥ 4 words so the voice starts early;
punctuation kept (it sets the voice's rhythm). With `closed: false` only
sentences that can no longer change are returned — the result for any prefix
is a prefix of the whole's (tested at every cut point), so a caller keeps a
count of what it said.

## Playback: `useSpeakSession`

`useSpeakSession({ voice, pace, onStarted?, onPlayed? })` → `{ state, start,
say, stop, end }`. `start()` in the user's gesture; `say(text)` → id, allowed
from `start()` on (queued until the socket opens); `stop()` → `{ cut: { id,
text, playedMs } | null, dropped }` (what was heard, synchronously) and the
session stays open; `end()` says the rest, then goes idle. State: `idle` ·
`starting` · `warming` · `ready` / `ending` `{ now: { id, text, playedMs,
durationMs | null } | null, waiting, stalled }` · `error`. **`playedMs` and
`durationMs` are heard time, at the pace the sentence plays**: map a position
to the text by their ratio, never by a rate of speech.

The player (`web/internal/pcm-player.ts`) schedules each frame on the audio
clock right behind the one before (no worklet, no timer), starts a sentence
once 160 ms is buffered, and on running dry mid-sentence waits for twice as
much before playing on. `stalled` turns true after 300 ms dry with a sentence
still owed.

## Pace

Measured 2026-12-18 (`research/2026-12-18-media-voice-pace.md`): the voices
speak at 232–278 wpm while speaking, but were heard at 159–174 wpm — a
third of what was heard was silence, ~1.05 s between every two sentences:
Phonon raises its end-of-speech flag ~0.4 s late and makes 3–5 more 80 ms
frames (0.7 s of digital silence), then the player added 250 ms. The model
has no pace control of its own (none in `generate()`; resampling the voice
prompt's latents moved the rate by noise only). So, at each cause:

- **The host drops the trailing silence** (`engines/phonon.py`
  `without_trailing_silence`: a frame under −55 dBFS RMS is held until a
  voiced one follows, dropped at the end; a voiced frame is never delayed).
- **The pause is the player's, by how the sentence ends**
  (`speakableBreak(text)`: `clause` 120 ms — the short first clause — or
  `sentence` 400 ms; with the voice's own ~130 ms lead-in, ~0.25 / ~0.53 s).
  At pace 1 that is 196–223 wpm as heard (Reuben 173 → 212). The pause
  belongs between two sentences said in a row only: after a `stop()` the
  next sentence plays as from silence (just the lead), so a caller that
  stops and says again (a jump inside a message) is heard at once, not
  ~400 ms later.
- **A pace setting** (`speechVoiceConfig.pace`, `SPEECH_PACES` 0.8–1.5, default 1;
  Settings → Config and the voice surface's voice menu; `usePreferredPace()`):
  the page plays speech `pace` times faster through WSOLA
  (`web/internal/time-stretch.ts`: 21 ms Hann windows half-overlapped, each
  nudged ±5 ms to line up with the last — the pitch is kept, nothing is
  resampled; identity at 1) and divides the pauses by it. It costs a few ms
  of page CPU per 80 ms frame, only off pace 1, and no first-audio latency
  (its ~30 ms lookahead is inside the 160 ms prebuffer). Past 1.5× syllables
  blur, hence the cap. A sentence keeps the pace it started being heard at;
  a change re-plays every sentence not heard yet from its frames
  (`PcmPlayer.setPace`), since the host generates far ahead of playback.

`duck(on)` turns the voice down to `DUCKED_GAIN` (20 %) in 30 ms, and back
up — for a caller that heard something that may be the user and is still
deciding (voice mode: a backchannel, or one word over the voice). `stop()`
undoes it.

## Checking the host by hand

From `python/`, against the `speech-python` env:

- `python -m equin_speech.selftest --socket <sock> --model-dir <dir>
  --vad-model-dir <silero-vad dir> --wav
  <16 kHz mono .wav> --settle-at 4` — fails unless each `settle` is answered
  by `settled` with no partial left and the finals are non-empty.
- `python -m equin_speech.speak_selftest --socket <sock> --model-dir <phonon
  dir> [--out <dir>] [--transcribe-model-dir <parakeet dir> --vad-model-dir
  <silero-vad dir> --wav <wav>]` —
  three sentences in a row (first audio, RTF, load average printed), a stop
  mid-generation (no `spoken` for it, the queued sentence never starts, the
  next starts right after `stopped`), and with `--wav` a dictation beside it.
- In the app: Debug → Exhibits → `speech/speak` says a markdown text, all at
  once or streamed, with Stop and the first sentence's latency.

**Smart Turn on MLX.** Pipecat ships Smart Turn v3.2 (BSD-2-Clause, 23
languages, French included) as ONNX only, and onnxruntime has no wheel for
the host's Python (3.15). `engines/smart_turn.py` re-builds the network (a
Whisper-Tiny encoder, attention pooling, a small classifier) on MLX and reads
its weights straight out of the pinned fp32 ONNX file with a small protobuf
reader — no new package. Checked against onnxruntime on 78 turn windows:
largest difference 0.014, same verdict on every one; ~10 ms per judgement
(`research/2026-12-18-conversations-voice-mode-turn-end/`, `port.py` and
`ref.py`). `selftest --turn-model-dir <dir> --judge-at <s>` checks the wire.

Platform: macOS on Apple Silicon (MLX). Elsewhere a session answers
`unsupported`.

<!-- AUTOGENERATED:BEGIN — do not edit; regenerated by `./equin build` -->

## Plugin reference

- Description: The local speech host, page half. useSpeechSetup(engine): whether the engine's dependencies are installed (pushed live from deps.states) and install() — the user's opt-in, which downloads them once per machine. useSpeechSession({ engine, onFinal }): one speech-to-text session — start() opens the microphone (an AudioWorklet, resampled to 16 kHz PCM) and the session's one-shot socket (a session lost before it listens is an error; one whose link drops later — a backend restart — opens one new session on the same microphone, its draft kept and what was said meanwhile held, the state saying reconnecting), settled text goes to onFinal, settle() makes everything said so far final while listening goes on, with a turn engine judge(from) answers whether the turn since that sample sounds finished (Smart Turn, on-device), stop() waits for the last words. useSpeakSession({ voice, onPlayed }): one text-to-speech session in a catalogue voice — start() (in the user's gesture) opens playback at the voice's rate and the one-shot socket (a link dropped after ready opens one new session on the same playback: whole sentences play on, the rest is said again from its start), say(text) queues one sentence and returns its id, each played as the voice makes it with a pause between sentences; the state says which sentence is playing, how far, what waits, and when the voice stalls (generating slower than it speaks); stop() silences at once and says what was heard; duck(on) turns it down while a caller decides whether the user is talking; end() says the rest, then closes. Nothing loads or connects before start(). usePreferredVoice(language): the user's voice for a language (the speechVoiceConfig setting, Settings → Config) and pick(id) to change it. usePreferredPace(): the pace replies are played at (the pace field of speechVoiceConfig), passed to useSpeakSession({ pace }) — speech time-stretched at its pitch, pauses shortened alike, heard from the next sentence on. Registers the preferred voice per language (speechVoiceConfig) and the speaking pace (the pace field of speechVoiceConfig) for Settings → Config, and lists the huggingface-models download service (the speech engines' pinned models) in the external-service catalogue.
- Web:
  - Contributes: `ConfigV2.WebRegister` "config"
  - Uses:
    - `config_v2.ConfigV2`
    - `config_v2.useConfigResult`
    - `config_v2.useSetConfig`
    - `infra/deps/setup.DepSetup`
    - `infra/deps/setup.useDepSetup`
    - `network/live/live-state.foldResource`
    - `primitives/dom/audio-context.openAudioContext`
    - `primitives/dom/audio-context.OwnedAudioContext`
    - `primitives/latest-ref.useLatestRef`
    - `primitives/networking.useOneShotWebSocket`
  - Exports (types):
    - `PreferredPace`
    - `PreferredVoice`
    - `SpeakingNow`
    - `SpeakSessionState`
    - `SpeakStopped`
    - `SpeechSessionState`
    - `SpeechSetup`
    - `SpokenSentence`
  - Exports (values):
    - `SpeechSettleAbandonedError`
    - `usePreferredPace`
    - `usePreferredVoice`
    - `useSpeakSession`
    - `useSpeechSession`
    - `useSpeechSetup`
- Server:
  - Contributes:
    - `ConfigV2.Register` "config"
    - `external-services` "huggingface-models"
  - Uses:
    - `config_v2.ConfigV2`
    - `integrations/billing.ExternalService`
- Core:
  - Uses:
    - `config_v2.defineConfig`
    - `fields/enum/config.enumField`
    - `fields/enum/config.EnumFieldDef`
    - `integrations/billing.declareDownloadService`
  - Exports (types):
    - `SpeakClientMessage`
    - `SpeakEngine`
    - `SpeakHostMessage`
    - `SpeechCapability`
    - `SpeechEngine`
    - `SpeechErrorKind`
    - `SpeechHostOpen`
    - `SpeechOpen`
    - `SpeechPace`
    - `SpeechVoice`
    - `TranscribeClientMessage`
    - `TranscribeEngine`
    - `TranscribeHostMessage`
    - `TurnEngine`
    - `VadEngine`
    - `VoiceGate`
  - Exports (values):
    - `FLOOR_RISE_DB_PER_S`
    - `frameRms`
    - `gateFrame`
    - `huggingFaceModelsService`
    - `NEW_VOICE_GATE`
    - `PARAKEET_ENGINE`
    - `PARAKEET_MODEL_DEP_ID`
    - `PHONON_EN_DEFAULT_VOICE`
    - `PHONON_EN_ENGINE`
    - `PHONON_EN_MODEL_DEP_ID`
    - `SILERO_VAD_ENGINE`
    - `SILERO_VAD_MODEL_DEP_ID`
    - `SMART_TURN_ENGINE`
    - `SMART_TURN_MODEL_DEP_ID`
    - `speakableBreak`
    - `speakableSentences`
    - `SpeakClientMessageSchema`
    - `speakEngine`
    - `SpeakHostMessageSchema`
    - `SPEECH_ENGINES`
    - `SPEECH_PACES`
    - `SPEECH_PROTOCOL`
    - `SPEECH_PYTHON_DEP_ID`
    - `SPEECH_SAMPLE_RATE`
    - `SPEECH_VOICES`
    - `SPEECH_WS_PATH`
    - `speechEngine`
    - `speechEngineDeps`
    - `SpeechErrorKindSchema`
    - `SpeechHostOpenSchema`
    - `SpeechOpenSchema`
    - `speechPace`
    - `speechPaceLabel`
    - `speechVoice`
    - `speechVoiceConfig`
    - `speechVoicesFor`
    - `TranscribeClientMessageSchema`
    - `TranscribeHostMessageSchema`
    - `turnEngine`
    - `VOICE_OVER_FLOOR`
    - `VOICE_RMS_MIN`
    - `voiceEngine`
- Deps:
  - Uses:
    - `infra/deps.defineDep`
    - `infra/deps/download.download`
    - `infra/deps/download.DownloadFile`
    - `infra/deps/python.pythonEnv`
  - Exports (values):
    - `speechModelDeps`
    - `speechPythonDep`
- Cross-plugin:
  - Imported by:
    - `conversations/conversation-view/voice-mode`
    - `primitives/prompt-editor/voice-input`
- Exemptions:
  - Exempts itself from: `no-raw-websocket` — `machine/internal/relay.ts` (sanctioned)
- Machine:
  - Register: `defineDaemon('speech.host')`

<!-- AUTOGENERATED:END -->
