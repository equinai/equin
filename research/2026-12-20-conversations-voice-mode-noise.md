# Voice mode: sound that is not speech (rain, keys, a fan, a door, music)

Task: task-1797772071-rupted. Reported by the user after trying voice mode on
their own microphone: "Even when I'm not talking, it is detecting some
voice/sound. For example if there's rain or when I'm typing on the keyboard.
Why ?" Their session was conv-1797771861-qmgdbz (main, 2026-12-20 13:04 UTC):
one real turn ("Salut Claude, comment ça va?"), then four the user did not
say, each sent on its own: "It was", "I could have been", "a little bit more
than", "that.".

## What happened in the user's session

From main's `voice-mode.jsonl` and `conversation_turns`:

- `turn sent 29756 ms after the voice was last heard (6 chars)` — "It was":
  words with **no voice under them at all** by the level gate. The engine
  made them up; nothing upstream of it judged "is this a human voice".
- The other three were sent 533–879 ms after a frame the level gate called
  voice (keys or rain above the room's floor).
- Why they all waited on "Waiting for the agent to start…": the agent never
  started. Its checkout took over three minutes (`worktree-prepare`:
  dep-store 76.0 s, install 9.5 s, fsmonitor 95.8 s, under host memory
  pressure), and the user closed the conversation at 13:07:43 with
  `claude_session_id` still null. Queued turns are sent in order once the
  agent starts, like typed ones. Noise turns should never have existed to
  queue. The slow start is a separate follow-up.

## The cause, link by link

1. **Capture**: `getUserMedia` already had `noiseSuppression: true` and
   `echoCancellation: true` (Chrome's defaults also leave `autoGainControl`
   on). Noise suppression lowers stationary noise. It does not make rain or
   key clicks silent, and gain control raises a quiet room between words.
2. **Voice**: the only judge of "voice" was a level gate
   (`media/speech/core/voice-gate.ts`): a frame 12 dB over the room's floor.
   Rain, keys, a door and music pass it. It decided the pause timing
   (`onVoice`), so in a noisy room a real turn's pause never came.
3. **Recogniser**: Parakeet heard every sample. **It makes words up from
   silence and faint noise.** Measured on the speech host's own stream,
   12 s of input: digital zeros gave "Yeah." (3 of 3 runs); Gaussian noise
   at −70 dBFS gave "Ready!", "Yeah.", "Okay.", "No, no.", "No.",
   "Yeah, yeah."; at −90 dBFS, "Mm-hmm." and "No, no.". Its windows are
   normalised per feature, so how loud the input is changes nothing.
4. **Turn**: a draft with any word started a turn (`listen`: quiet →
   hearing). Smart Turn judges whether speech sounds *finished*, not whether
   there *was* speech, and scores invented fragments as finished (0.99 on
   the drafts below). The turn was sent once its settled words survived.
5. **Confidence**: parakeet-mlx computes a per-token confidence, but the
   host's greedy decoder (`_decode`) never computed it. A threshold on it
   would be a level tuned to a room again. The cause is upstream: the
   recogniser should never hear what is not speech.

## What current voice agents do (primary sources, fetched 2026-12-20)

- **Pipecat Smart Turn** (github.com/pipecat-ai/smart-turn): "designed to be
  used in conjunction with a lightweight VAD model such as Silero. Once the
  VAD model detects silence, run Smart Turn on the entire recording of the
  user's turn." Smart Turn sits behind a VAD and never replaces one.
- **LiveKit Agents** (docs.livekit.io/agents/build/turns/vad): Silero VAD
  "helps optimize resource usage by only performing speech-to-text while the
  user speaks". Defaults: activation threshold 0.5, prefix padding 0.5 s,
  min silence 0.55 s.
- **OpenAI Realtime** `server_vad`: threshold, `prefix_padding_ms` ("audio
  to include before the VAD detected speech", 300 in the example),
  `silence_duration_ms`.
- **faster-whisper**: "integrates the Silero VAD model to filter out parts of
  the audio without speech" (`vad_filter`) before Whisper decodes.
- **Silero VAD** (github.com/snakers4/silero-vad): MIT licence ("no
  telemetry, no keys, no registration"), about 2 MB, a 30 ms or longer chunk
  in under 1 ms on one CPU thread.

## What shipped

- **Silero VAD v5 in the speech host**, on every transcribe session
  (voice mode and dictation alike: they share the host path).
  - Weights: mlx-audio's conversion `mlx-community/silero-vad` at commit
    7bc17f22, `model.safetensors`, 2.2 MB, sha256-pinned, not gated, MIT.
    It is a new dependency, `speech-silero-vad`, every transcribe engine's
    (`TranscribeEngine.vad`), so a machine set up before it sees Update.
  - Run: `engines/silero_vad.py`, the network in numpy. mlx-audio's own MLX
    module costs 1.7–5 ms per 32 ms chunk (a GPU sync per step); this costs
    0.8–1.05 ms per chunk on one CPU core and leaves the GPU to Parakeet.
  - Checked against mlx-audio's `Model.feed` on 1,875 chunks (rain under
    speech, music, clean speech): largest difference 0.0006, the same
    verdict on every chunk (`vad_check.py`).
  - Hysteresis as Silero's own: speech starts at p ≥ 0.5 and goes on while
    p ≥ 0.35.
  - **Speech is a run of at least 5 chunks (160 ms)**, `MIN_SPEECH_CHUNKS`,
    as Silero's own `get_speech_timestamps` drops runs under
    `min_speech_duration_ms` (250 by default). Measured offline: loud music
    and a fan cross the threshold for 1–3 chunks; the shortest word said
    alone ("Oui." 9, "No."/"Non." 13, "Stop."/"Yes." 15), a sentence 15 and
    more. Without it, loud music alone was sent as "Yeah" once in the
    browser (its probability peaks at 0.49 offline: the browser's capture
    pushed one or two chunks over). A run's verdicts wait until it is long
    enough (≈ 130 ms more at an utterance's start only); the gate keeps its
    clock by sample position, so verdicts may come late.
- **Only speech reaches Parakeet** (`speech_gate.py`, checked by
  `gate_check.py`). A 32 ms chunk is fed as it is within 10 chunks (≈ 320 ms)
  before detected speech or 10 after it, and as silence of the same length
  otherwise, so the session's clock is unchanged. Speech is released at once;
  only an utterance's start waits for its prefix. `settle` and `finish`
  decide what is held. The turn model still judges the raw audio.
- **A word over silence is never kept** (`parakeet.py` `_kept`). The gate
  feeds Parakeet silence, and Parakeet invents words from silence (point 3).
  A word token with no non-zero audio within 4 encoder frames (≈ 320 ms) is
  dropped. Punctuation stays: a "?" comes a few frames after its sound, and
  alone it starts no turn. Without this the gate made things worse on music:
  a 5-chunk false positive opened a turn, and Parakeet's "Mm ." from the
  silence around it was sent.
- **`onVoice` is the detector's**: the host sends `voice { at }` for each
  32 ms chunk it hears as speech (protocol 5). Pauses, the turn's start,
  barge-in's "voiced" all follow a human voice, not a level.
- **The surface says what it hears.** The level gate now drives `onSound`.
  Sound with no voice for 400 ms reads "Listening · Hearing sound, not
  speech: nothing is sent" (`core/sound.ts`, `hearsNoise`), with a
  voice-mode log line. It is never drawn as words.

## Measurements

All runs feed recordings as the fake microphone of the harness's Chromium,
whose audio output is disabled: nothing was played on this machine. The
corpus is in `make_noise_corpus.py`:

- ESC-50 field recordings (CC BY-NC 3.0, 5 s clips concatenated to 45 s):
  rain, keyboard typing, a vacuum cleaner standing in for a fan, door knocks
  and creaks.
- A CC0 instrumental track (no words).
- Each sound at a normal level (−30 to −38 dBFS) and 12 dB louder
  (`loud-*`: what a microphone's gain control does to a quiet room).
- Five sentences from macOS `say` (four English, one French) at −26 dBFS
  over each sound and over nothing.

Run with `e2e/turn-end-wav.ts --manifest`, scored by `score.py`.
Before = build-1797772403-cyzhhg (main's code); after =
build-1797786161-eisu7z (what ships). The steps between, on the same corpus:
gate only (build-1797775067-s4r01u): music sent "Mm ." from the silence
around a false positive → the word-over-silence filter; with it and a 224 ms
prefix (build-1797776839-mnmfh0): "Can" lost 2 times in 30 → 320 ms; then
(build-1797778392-g7t634) loud music sent "Yeah" once → the 160 ms minimum
run (build-1797779810-a4yprf); then, from the review, a chunk before speech
is released as soon as speech is known after it (it waited for its whole
prefix to be judged) — what ships.

| | before | after |
|---|---|---|
| Sound alone, 10 files × 45 s: turns sent | 0 | 0 |
| Sound alone: drafts that opened a turn (hearing) | rain 1, loud-fan 2, loud-music 1 | 0 |
| Sentences under a sound, 30: sent whole | 27 | 29 |
| lost | 1 (rain) | 0 |
| words differ | 2 (fan "bide", rain cut "Open the latest") | 1 (rain: the French "vide") |
| sent 3 s late | 4 (the level gate held the pause open in rain/fan) | 3 (the French sentence under fan, keyboard and rain: judged unfinished, sent at the 3 s bound) |
| end of speech → turn sent, median (all sent) | 341 ms (93–5410) | 396 ms (305–3110) |

The turn is sent ≈ 55 ms later at the median: the detector holds a word's
tail longer than the level gate did (Silero's hysteresis keeps speech while
p ≥ 0.35), so the 300 ms pause starts later (493 ms on
build-1797779810-a4yprf, before the gate released a prefix with its first
speech chunk). The level gate's fast sends (93–200 ms) were also how it cut
words off; its slow ones (1.7–5.4 s) were noise holding the pause open.

**The user's exact case did not reproduce from these recordings.** Before
the change, no file made of sound alone produced a sent turn, so "target:
none" holds on both sides. What the before runs do show is the mechanism:
drafts with words opened turns from rain, a fan and music (they settled to
nothing), and in noise the level gate held real turns 3 s late or lost them.
The words in the user's session ("It was", "I could have been…") read like
real speech heard far off (a video, someone in another room) or Parakeet's
silence inventions. The detector takes the first for a voice (a human voice
is speech to it) and removes the second.

### Talking over the voice (stage 5), after

`e2e/barge-in-wav.ts`, the scripted reply streamed at 6 s; `make_barge_corpus.py`:
the reply's words read by `say` as an echo at −30 dBFS (no canceller), from
6.8 s; the user's "Wait, actually, look at the report first." at 9 s. 3 tries each.

Before = build-1797781940-2531k4 (main's code built again for this table),
after = build-1797786161-eisu7z. Stop time is ms into the file (the user
starts at 9.0 s).

| case, 3 tries | before | after |
|---|---|---|
| user over no echo (cut) | 3/3 stopped, 10.25–10.36 s | 3/3 stopped, 10.05–10.39 s |
| user over the echo (cut) | 3/3 stopped by the user, 10.46–10.88 s (2 turns began with the echo's "failed.") | 3/3 stopped by the user, 11.59–11.67 s (turns clean) |
| echo alone (no stop) | 3/3 ok | 2/3 ok; 1/3 cut by the echo heard as "look at the same thing." |
| keys over the echo (no stop) | 1/3 ok; 2/3 cut by "type check" heard as "type chat" | 0/3: the same "type chat" cut |
| keys alone (no stop) | 3/3 ok | 3/3 ok |

Time to silence (the cut-in's first voiced frame → voice stopped, the
voice-mode log), on the user's own cut-ins: before 179–1361 ms (258, 561,
179, 1361, 267, 556), after 239–575 ms (372, 251, 367, 575, 239, 255).
Over the echo the voice stops ≈ 0.8 s later than before (11.6 s against
10.5–10.9 s): a draft "look at the build." (the reply's own words) read as
echo, so the cut waited for "look at the report".

**The echo cases got worse, and why.** Without a canceller (the harness's
fake microphone has none to work with) the echo reaches the recogniser, and
stage 5 judges each engine draft as it comes. Parakeet's draft guesses at
its last words, and the guess can be two words the reply does not hold:
"Sure, I look at the same thing.", "it felt like it's a little bit more.",
"the fix is what I'm talking about." — one such draft cuts. Offline, over
16 random frame patterns, the raw stream holds such a draft in 16/16 runs
and the gated one in 15/16: the gate does not make the guessing, it moves
it — the stretch before speech is zeros instead of the room, which changes
Parakeet's normalised window, so the guess lands elsewhere (here, at the
echo's start, where the voice is playing). Filling that stretch with faint
noise (−90 / −75 / −60 dBFS) only moved it again (5–8 of 8). Cutting only
when two drafts in a row read as the user removed every false cut (0/8,
raw and gated) but stopped the voice ≈ 650 ms later in every run (10.0 →
10.7 s): not taken. With Chrome's canceller on, as in use, the echo is
removed before the recogniser (stage 5 measured none of it transcribed).
Stage 5's own table (2026-12-18, a different corpus, the level gate) had
258–266 ms over echo and 450–1149 ms with no echo.

## What still fails / limits

- Speech that is not the user's (a TV, a person nearby) is speech to the
  detector and is transcribed. Telling the user's voice from another needs
  speaker verification, which is not in this change.
- A word said under 320 ms after a long silence can lose its onset if the
  detector is late on it; 2 of 6 first sentences lost "Can" at a 224 ms
  prefix, hence 320.
- Stage 5 cuts on one draft; Parakeet's guessed draft endings can make an
  uncancelled echo cut the voice (above). Filed as a follow-up.
- A settle that lands inside a run not yet long enough (the first ≈ 130 ms
  of a word said at that instant) hears it as silence.
- `noise-surface.ts` checks the surface on keys only; the other sounds are
  covered by the corpus (no turn sent).
- The French sentence is misheard under fan and rain ("bill", "vide"),
  before and after: a recogniser limit with English-accented `say`.
