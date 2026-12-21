# voice-mode

Voice mode on a conversation — stages 3 (replies are heard), 4 (the user
talks) and 5 (the user talks over the agent,
`research/2026-12-18-conversations-voice-mode-interruptions.md`) of `research/2026-12-17-conversations-voice-mode.md`. The speech host,
its voices, dictation and playback are `media/speech`'s.

## How it reads a reply

- **Source**: `conversationPartialMessage` (the main agent's streaming
  message, `null` when nothing streams). The pure reader
  (`core/reader.ts`) walks it: per text block, `speakableSentences(text,
{ closed })` minus the count already said; thinking and tool calls are
  never said.
- **What is never said**: the value on screen when the voice opened (held,
  `startReading`), and any message read or lost before (`passed`, capped).
- **A lost tail**: the value going `null` or to another message while a text
  block was still open (an interrupt, a restart) — what was not said is
  marked "Not read aloud" in the transcript and on the surface, never
  silently skipped.
- **Transcript**: the reply being read is bright up to the word being said,
  the rest faint (a CSS highlight painted by `assistant-text` from
  `setReadAloud` marks; the words heard are the sentences played plus the
  share of the one playing).
- **A question** the agent holds open (AskUserQuestion, read from
  `question-relay`'s `pendingQuestions`) is said once per tool call: the
  question, then its option labels (`core/question-speech.ts`). The answer
  is an ordinary spoken turn.

## How it hears a turn

- The microphone opens with the voice (Parakeet, `LISTEN_ENGINE`), in the
  same press (`use-voice-listening.ts`).
- **The end of a turn is the pure `listen` reducer** (`core/turn-end.ts`;
  design and measurements:
  `research/2026-12-18-conversations-voice-mode-turn-end.md`). A pause of
  `TURN_CHECK_PAUSE_MS` (300 ms) with no voice (the speech session's
  `onVoice`: `media/speech`'s voice detector) asks the turn engine (Smart Turn
  v3.2, `TURN_ENGINE`) whether the turn's audio — from its first voiced
  frame, minus 500 ms, at most its last 8 s — sounds finished
  (`useSpeechSession().judge`). Finished (≥ `FINISHED_THRESHOLD`): the
  engine's draft is settled (so the ending is intact) and sent, unless its
  words end on a filler, an open word or a comma (`UNFINISHED_ENDINGS`, per
  language, all checked: the engine names no language). Otherwise the turn
  is **unfinished**: the floor stays the user's ("Go on" with dots on the
  surface; "Sending" once judged finished), their voice brings it back to
  `hearing`, and the next pause judges the whole turn again. An unfinished
  turn is sent as it is after `UNFINISHED_PAUSE_MS` (3 s) with no voice:
  the bound on any wait (plus the settle). Only the VOICE moves the phase
  back: the engine's words trail it by a second or two.
- **Voice is a human voice**: `onVoice` is the speech host's voice detector
  (Silero VAD, `media/speech`), and only what it calls speech reaches the
  recogniser — rain, keys, a fan, a door or music alone start no turn and
  hold no pause open. Sound the microphone hears with no voice in it
  (`onSound` with no `onVoice`, `core/sound.ts`) is said on the surface —
  "Listening · Hearing sound, not speech: nothing is sent" — never drawn as
  words (`research/2026-12-20-conversations-voice-mode-noise.md`).
- Voice mode's ear needs both engines set up (`EAR_ENGINES`: Parakeet, with
  its voice detector, and Smart Turn); a machine set up before needs the
  missing models (Update).

- The surface's mute is the **microphone's** mute (the same silence).
- **The sent turn** is the words plus a `<voice-mode language="…">` token
  (`core/spoken-turn.ts`) carrying the note: Settings → Config → Voice mode
  → Instructions (`voiceModeConfig`, a prompt field; its variables
  `{{language}}` and `{{voiceGender}}` are the voice's). The transcript
  draws the token as a small "Spoken" chip (`InlineChip.Tag`). The chip is
  `sentOnly`: a Stop that hands the turn back to the draft drops it
  (`draftFromSentTurn`), so a later typed turn never carries it.
- **Thinking**: while voice mode is on the agent thinks `low`, set live
  (`useVoiceEffort` → `setConversationEffort`); off, back to its launch
  level (`as-launched`, ultracode kept). An agent started before the runtime
  could do it answers `unsupported` and keeps its level.

## Talking over the voice (stage 5)

- **The microphone is never muted for the voice.** Chrome's echo
  cancellation (`getUserMedia` `echoCancellation`) removes what the page
  plays: measured 2026-12-18 on a MacBook Pro's own speakers and mic, the
  engine transcribed none of the agent's words with it on and the whole
  reply with it off (2 runs; indicative). What leaks is judged by its
  words, never by a level tuned to a room.
- **The pure `bargeIn` reducer** (`core/barge-in.ts`) judges what is heard
  while the voice plays (`classifyOverlap`): words the engine makes up from
  near-silence or with no voiced frame under them → noise; the sentences
  being said, heard back (ordered word pairs, `ECHO_SHARE`) → echo;
  `BACKCHANNELS` only ("mm-hmm", "yeah", "ouais") → the voice ducks
  (`useSpeakSession().duck`), never stops; `STOP_PHRASES` alone → stop;
  two words or more of anything else → **cut**. A cut stops the voice at
  once (`use-voice-mode.ts` `cutIn`, logged with the time from the user's
  first voiced frame), never says the rest of that reply (`passReading`),
  and hands the words to `listen` (`cut-in`): they start the user's turn.
  An echo run they start with is left out (`judgeOverlap`), and out of the
  engine's later drafts of the same stretch too (`withoutEchoPrefix`).
- **Edges**: a run made only of the voice's words is echo whatever words it
  holds ("I think it should work"). An unsure word is let go after
  `UNSURE_EXPIRES_MS` with no voice, and the voice comes back up. A
  backchannel said in the gap before the next sentence (nothing audible)
  is kept: it starts the turn once the voice is over. A turn whose voice
  began more than 300 ms after the voice stopped is never judged as echo
  ("Run the tests." repeating the reply is the user's).
- **What the agent is told**: the turn carries how far the reply was heard
  (`heardUpTo`, the Instructions' `{{heardUpTo}}`: "the end", "nothing of
  it", or its last words). The transcript marks the point with a "heard to
  here" chip (`assistant-text`'s cut mark), the rest faint.
- **When it reaches the agent** (`core/spoken-intent.ts`, decided by the
  session): while the agent writes, the turn interrupts it
  (`postTurnWhileWritingDelivery`: only if the computer still holds that
  same message being written when the turn lands — a race with a tool
  starting interrupts nothing); while a tool runs, it waits for it like a typed
  turn — a side remark never kills a build. "Stop" alone stops the agent's
  turn (`stopConversation`); with no turn running it only silences the voice.

## Where it lives in the view

- Entry: a `PromptEditorSlots.FloatingAction` (the wave, beside the mic).
  The press turns voice mode on and opens the voice and the microphone in
  the same gesture (`registerVoiceBegin` → the session's `begin`).
- Sessions: `VoiceModeSessions` (`Core.Root`, `scope: "each"`; the first
  host mounted over a transport runs, `voice-sessions-store.ts`, one store
  per transport) holds one `VoiceModeSession` per conversation — the voice,
  the microphone, the reader, the sends — above every conversation view.
  One session per conversation, however many panes show it.
- Surface: a `Conversation.PromptTakeover` — always mounted under the
  prompt, it **views** its conversation (`useViewVoiceSession`: the session
  lives, its microphone open) and draws what the session publishes
  (`useVoiceSessionView`), only while it holds the prompt's place. It is the user's side only: their words as heard and where their
  turn is (You, Go on, Sending — first, whatever the voice does), else a
  state with no words (Speaking, Catching up, Working with what runs,
  Listening). The agent's words are never drawn in it — the transcript
  follows the reply being said (asked by the user, 2026-12-18: "Prompt
  should only be for input"). The keyboard gives the prompt back (voice mode stays on, the wave
  lit); the wave brings the surface back. The prompt stays mounted, hidden,
  so a `<go>` pick or a template still sends.
- State is page state (`voice-mode-store.ts`): a reload turns it off;
  leaving the conversation does not (below).
- A runtime that does not stream (`runtimeStreamsReplies`), or no computer
  behind the page, says "Not read aloud" instead of staying quiet.

## Leaving the conversation

Design: `research/2026-12-21-conversations-voice-mode-switch.md`. Asked by
the user (dec-1797876926-eyiekd): the voice finishes the reply after a
switch; the microphone stops until they come back.

- **Away** = no takeover of the conversation mounted (`useVoiceMode({
  viewed: false })`). The microphone closes (`useVoiceListening({ away })`):
  an unsent turn is dropped, anything the engine hands back after is
  ignored, the mute is kept. Nothing said meanwhile reaches the
  conversation.
- **The reply** is the agent message being read at the switch, sentences
  not yet written included: the reader goes on with `readStep(…, {
  newMessages: false })`, which passes any message starting after it — a
  later message of the same turn too. An open question is not said while
  away. A message read on demand (Read aloud) is finished the same way.
- Once nothing is left to hear (`busy` false: nothing plays or waits, the
  reply read is closed, nothing waits to be read) the host unmounts the
  session. Voice mode stays on: coming back mounts a session that opens the
  voice and the microphone with no press; replies written meanwhile are on
  screen, not read.
- **One voice at a time** (`voice-floor.ts`, page-wide): a session holds
  the floor while it is `busy` — a viewed one as soon as its reply starts
  streaming, before any whole sentence. A viewed one always takes it and
  silences a holder the user left (`yieldFloor`: queue dropped, its reply
  passed), never yields to one; a left one only takes a free floor and
  yields to anyone. Two panes showing two conversations with voice mode on:
  the newest to have something to say wins. Open questions already said
  are remembered per conversation (`saidQuestionsOf`), so coming back never
  says one twice.
- **Which one speaks**: while a left conversation still speaks, the action
  bar shows the wave (`VoiceAwayButton`): its popover names the
  conversation, Open goes back to it, Stop silences it.
- Logged: `<conv> left: microphone closed, the voice finishes the reply…`
  and `<conv> voice silenced: …`.
- Not built: the whole voice conversation at page level (a voice start
  from the Wish popover or the menu bar, which have no takeover) — it needs
  a session viewed headless, a surface outside the prompt, and the
  microphone kept open while no view shows it.

## When the backend restarts

Main's backend restarts on every auto-build; the speech host is its child
and the page's speech sockets go through its relay, so both sessions lose
their link at once. They come back on their own (`media/speech`'s *One-shot,
reopened once in the open*): the surface says "Reconnecting", a voice
sentence that was being made is heard again from its start, the user's
draft is kept as heard, and the reply being read stays intact — the reader
goes on with the same speak session, and the reply's stream's first read
after the restart is the agent's held message (`watchPartial` resolves once
its first connect settled), never a `null` that would mark the tail lost.
The voice-mode log says `<conv> voice|microphone link dropped` and
`… reconnected: usable again N ms after its link dropped` (or `could not
reconnect`). A part that cannot come back fails as below.

## When a part fails

The voice, the microphone or the reply's stream can fail while voice mode is
on (a reconnect that fails, a host error, a microphone lost). The surface turns
yellow ("Voice stopped", "Not listening", "Not read aloud") with Restart
voice, and the session files a `voice-mode-failed` report
(`useVoiceFailureReport`: once per part and message until it clears, with a
`<conv> failed: …` line in the voice-mode log), so a failure is never only a
colour on screen. Before (conv-1797622140-4h44ec, 2026-12-18) nothing
recorded which part failed or why.

## Reading a message on demand

- **Read aloud** (`JsonlRowActions.Item` `read-aloud`, `read-aloud-action.tsx`)
  is on every agent text row with words a voice says. It reads that row's
  text from its start through the conversation's one voice — the session's
  speak session (`useVoiceMode().play`), reached through page state
  (`read-aloud-store.ts`), so a message played and a reply never talk over
  each other. While it reads, the same action is Stop.
- **Voice mode on or off.** Off, the press opens the voice only (no
  microphone: playing is not a conversation), and the voice closes once
  nothing is left to read. On, the microphone stays open as usual, so the
  user can still talk over it. Before the voice is set up the press is the
  opt-in: it sets the voice up and reads once it is (sticky activation).
- **A new reply takes the voice** (voice mode on): when the reader starts a
  new message, the message read on demand is dropped. Playing a message
  passes the reply being read (`passReading`): the user chose this one.
- **Jumping**: while a message (or a reply) is read, its marks carry `seek`
  (`ReadAloudMark.seek`: the block's sentences as the voice says them). A
  plain click on its words (`assistant-text`'s `useReadAloudSeek`: not a
  link, control, chip, code block, a drag that selected text, or a click
  with a modifier) maps the clicked word to its sentence (`sentenceOfWord`,
  the same word matching as the heard highlight) and the voice goes on from
  there (`seek`): what plays and waits is dropped, the sentences before the
  point count as passed (`skipped`, drawn heard and counted in how far it
  was heard), the rest said again in order; a reply still streaming keeps
  adding its new sentences after them. The highlight follows both ways.
- Timings in the log channel: each play and jump, press → its first
  sentence heard. `e2e/read-aloud.ts` (manual, the real host, no sound)
  measures them.

## Starting a conversation by voice (Home)

Design: `research/2026-12-18-conversations-voice-mode-home-start.md`.

- Entry: `VoiceStartButton` (the wave) in a new-task composer's bar, beside
  its mic — today Home's (agent-manager/welcome). `VoiceStartSurface` takes
  the composer's place while the start runs (setup, Listening, the words,
  Starting; Type instead hands what was heard to the draft; End).
- The ear is `VoiceStartHost`, a `Core.Root` (page scope): it outlives Home,
  which the new conversation replaces. It runs the same `useVoiceListening`
  (nothing plays), so the first turn ends like any spoken turn. The page
  plays the reply later on the press's sticky activation; the microphone
  needs no gesture.
- What becomes of each turn is the pure `voiceStart` reducer
  (`core/voice-start.ts`): the first launches the task (its text the spoken
  turn with its note; the title derived from the words only); turns said
  while it launches are queued; the **hand-over** happens when the
  conversation's ear is open AND this ear is quiet (no turn heard or held,
  and no voice for `QUIET_EAR_MS` — `useVoiceListening`'s `voiced`:
  the engine's words trail the voice by a second or two, so a user who just
  started talking has none yet), so no turn is cut between two microphones. The queued turns are sent by
  the session, in order, once.
- The conversation's ear opens **deferred** (`useVoiceListening({ deferred
})`): listening, so there is no start-up gap at the hand-over, but deaf;
  at the hand-over it settles its draft and drops it (the start's ear has
  those words), then hears for real.
- Thinking level: the agent is not up when voice mode turns on, so
  `useVoiceEffort` asks again when the status moves after `not-running`. The
  first reply runs at the effort picked on Home's pills.
- Timings in the log channel: end of speech → launch asked, → the task
  exists, → the reply's first spoken word.
- Only Home has the wave: the Wish popover and the menu bar launch without
  opening the conversation, so there is no takeover to hand the ear to.
- Each start has an id carried by its launch: a launch answering after End
  (or for an earlier start) opens its conversation as a typed one. A
  conversation ear that fails to open still takes the hand-over (its surface
  says so, with Restart), so the queued turns are sent.
- Known limits (reviewed, not fixed): the start's ear has no echo judging —
  a reply that starts playing before the hand-over could be heard as the
  user (the hand-over normally lands seconds before the agent replies); a
  word begun in the same frame as the hand-over, or during the
  conversation's settle, can be lost; the start keeps the microphone while
  its Home tab is hidden but still mounted; the effort re-ask waits for a
  status change, so the first reply runs at the launch's effort.

## Checking

- `./equin test plugins/conversations/plugins/conversation-view/plugins/voice-mode`
  — the reader, the end of a turn, the token, the question's speech.
- `e2e/turn-end-wav.ts` (manual) — the `voice-mode/ear` exhibit (the ear
  alone) on the real engines, a WAV as the microphone (nothing played):
  every turn it sends, timed; with `--manifest`, each clip scored (a
  hesitation cut, or the time from its end to its turn sent). The corpus
  and its scripts: `research/2026-12-18-conversations-voice-mode-turn-end/`.
- `e2e/scripted-reply.ts` — the `voice-mode/scripted` exhibit with the
  speech host stubbed (the harness's scripted microphone, voiced while the
  script's words are said; nothing is played): a held "and so" not sent, the
  turn sent once with its token, the reply's sentences reaching `say` once
  each, in order, a question said; then over a playing voice its own echo
  and an "mm-hmm" not stopping it, words that do (and the turn they make,
  sent now, with how far the reply was heard), and "stop" stopping the turn.
- `e2e/real-turn.ts` (manual) — a real Sonnet conversation spoken to from
  a WAV (`--wav`, made with `say` + `afconvert`), printing each turn sent
  and its reply measured (words, sentences, lists, code), beside an optional
  typed `--control`.
- `e2e/home-start.ts` (manual: files a task, spawns an agent) — from Home's
  wave: the task created with the spoken words, a turn said while it
  launches sent once, the deferred ear's words never sent, the reply said;
  `--wav` runs it on the real engines.
- `e2e/switch-away.ts` (manual: the real speech host, a recording made
  with `say -o`, nothing played) — the `voice-mode/switch` exhibit: leaving
  A mid-reply, every sentence still heard with the gaps measured from what
  the player played, no turn from the talk while away, listening again on
  return, and B taking the voice from A with no overlap.
- `e2e/read-aloud.ts` (manual: the real speech host, nothing played on a
  speaker) — the `voice-mode/read-aloud` exhibit: Read aloud from the first
  sentence, a click moving the voice forward and back with the highlight
  following, a click in code or a drag selecting moving nothing, Stop, the
  voice closing; prints each latency.
- Timings: `~/.equin/worktrees/<wt>/logs/voice-mode.jsonl` — end of speech
  → turn sent, turn sent → first token of the reply, each sentence handed →
  heard, and each thinking-level outcome.

<!-- AUTOGENERATED:BEGIN — do not edit; regenerated by `./equin build` -->

## Plugin reference

- Description: Voice mode on a conversation: talk with the agent and hear it. A wave button beside the dictation mic turns it on (per conversation, page state only — first use downloads dictation and the voice), and the prompt box becomes the voice surface (the keyboard gives the prompt back while voice mode keeps going). The microphone stays open: what the user says shows live and is sent as their turn once they pause and an on-device turn model (Smart Turn v3.2) judges from the audio that they sound finished — the engine's draft settled first so the ending is intact; a turn that sounds unfinished (the model's verdict, or an ending on a filler: 'uh', 'and so', 'euh') keeps the floor ('Go on', still listening) and is sent as it is after 3 s of silence — carrying a <voice-mode> token (the Voice mode instructions from Settings → Config, filled with the voice's language and gender), drawn as a Spoken chip and dropped when Stop hands the turn back to the draft. The microphone stays open while the voice speaks: words said over it stop the voice at once and become the user's turn (sent at once while the agent writes, after its running tool otherwise), carrying how far the reply was heard, marked 'heard to here' in the transcript; 'stop' alone stops the agent's turn; the voice's own echo, a cough or an 'mm-hmm' never cut it (judged by the words, not the level). The agent thinks at low effort while voice mode is on (set live), back to its launch level after. Each reply the main agent writes from then on is said sentence by sentence as it streams, never the reply already on screen and never twice, and an open question is said with its options; the reply in the transcript is bright up to the word being said; a reply that cannot be said says so. Microphone mute, the voice picker and End on the surface. The sessions live above the conversation views (a root host per transport scope, one session per conversation): leaving a conversation closes its microphone (nothing said meanwhile is sent to it) while its voice finishes the reply it was saying — sentences not written yet included, never a later reply — and coming back listens again with no press; one voice speaks at a time in the page (the conversation switched to, speaking, silences the one left), and while a left conversation still speaks, an action-bar wave names it, with Open and Stop. Any agent message can be read aloud on demand (Read aloud, a row action; voice mode on or off — off, no microphone): from its start, a new reply taking the voice from it while voice mode is on; while a message is read, a click on a sentence of it moves the voice there, the heard part following. A conversation can be started by voice from a new-task composer (VoiceStartButton, the wave beside its mic; VoiceStartSurface in its place while it runs): a page-level ear (Core.Root) hears the first turn and launches the task with it as a spoken turn, keeps hearing while the task and its agent are made, and hands the microphone to the conversation — opened with voice mode on — at a quiet moment, with the turns said meanwhile sent once, in order. A failure while voice mode is on — the voice, the microphone or the reply's stream lost — files a voice-mode-failed report and a voice-mode log line, beside the yellow surface. Voice mode, server half: registers the Voice mode config — the instructions every spoken turn carries to the agent (an editable prompt with its declared variables: the reply's language and the voice's gender). Registers the voice-mode-failed report kind: the voice, the microphone or the reply's stream lost while voice mode was on, filed by the page.
- Web:
  - Contributes:
    - `Core.Root` → `VoiceStartHost`
    - `Core.Root` → `VoiceModeSessions`
    - `ActionBar.Item` → `VoiceAwayButton`
    - `PromptEditorSlots.FloatingAction` → `VoiceModeEntry`
    - `Conversation.PromptTakeover` → `VoiceModeTakeover`
    - `InlineChip.Tag` "voice-mode-spoken" → `SpokenChip`
    - `ConfigV2.WebRegister` "config"
    - `Reports.KindView` → `VoiceModeFailedKindView`
    - `JsonlRowActions.Item` "read-aloud" → `ReadAloudAction`
  - Uses: 65 symbols — full list in [REFERENCE.md](./REFERENCE.md)
    - `media/speech` ×9
    - `primitives/css/ui-kit` ×5
    - `primitives/text-editor` ×5
    - `conversations/conversation-view` ×4
    - `conversations/conversation-view/jsonl-viewer/assistant-text` ×3
    - `primitives/text-editor/inline-chip` ×3
    - `config_v2` ×2
    - `conversations/conversation-view/jsonl-viewer/row-actions` ×2
    - `conversations/conversation-view/pending-turn` ×2
    - `primitives/css/control-panel` ×2
    - `primitives/css/toggle-chip` ×2
    - `primitives/latest-ref` ×2
    - `primitives/networking` ×2
    - `reports` ×2
    - `apps-core/tabs.useAppLinkProps`
    - `conversations/conversation-view/prompt-input.useSetConversationPromptDraft`
    - `conversations.useLiveConversation`
    - `infra/endpoints.useEndpointMutation`
    - `network/live/live-state.foldResource`
    - `network/live.useLive`
    - `primitives/css/badge.Badge`
    - `primitives/css/fill.Fill`
    - `primitives/css/grid.Grid`
    - `primitives/css/inline.Inline`
    - `primitives/css/rigid.rigidClass`
    - `primitives/css/row.Row`
    - `primitives/css/spacing.Stack`
    - `primitives/css/text.Text`
    - `primitives/icon-button.IconButton`
    - `primitives/log-channels.clientLog`
    - `primitives/prompt-editor.PromptEditorSlots`
    - `shell/action-bar.ActionBar`
    - `shell/notifications.useToast`
    - `ui/icons.Icon`
  - Exports (types):
    - `VoiceStartLaunch`
    - `VoiceStartLaunched`
    - `VoiceStartTurn`
  - Exports (values):
    - `useVoiceStarting`
    - `VoiceStartButton`
    - `VoiceStartSurface`
- Server:
  - Contributes:
    - `ConfigV2.Register` "config"
    - `report-kind` "voice-mode-failed"
  - Uses:
    - `config_v2.ConfigV2`
    - `reports.ReportKind`
- Core:
  - Uses:
    - `config_v2.defineConfig`
    - `config_v2/prompts.promptField`
    - `media/speech.speakableSentences`
  - Exports (types):
    - `AgentActivity`
    - `BargeAction`
    - `BargeClass`
    - `BargeEvent`
    - `BargeState`
    - `ListenAction`
    - `ListenEvent`
    - `ListenPhase`
    - `ListenState`
    - `LostTail`
    - `ReadBlock`
    - `ReaderState`
    - `ReaderStep`
    - `ReadingMessage`
    - `SoundTimes`
    - `SpokenIntent`
    - `SpokenQuestion`
    - `Utterance`
    - `VoiceFailurePart`
    - `VoiceModeFailedPayload`
    - `VoiceStartAction`
    - `VoiceStartEvent`
    - `VoiceStartState`
  - Exports (values):
    - `BACKCHANNELS`
    - `bargeIn`
    - `bargeText`
    - `classifyOverlap`
    - `ECHO_SHARE`
    - `endsUnfinished`
    - `FINISHED_THRESHOLD`
    - `formatSpokenTurn`
    - `HEARD_QUOTE_WORDS`
    - `heardText`
    - `heardUpTo`
    - `hearsNoise`
    - `IMAGINED`
    - `isStopCommand`
    - `judgeOverlap`
    - `listen`
    - `NO_BARGE`
    - `NOISE_AFTER_MS`
    - `NOISE_FADES_MS`
    - `passReading`
    - `questionSentences`
    - `QUIET`
    - `QUIET_EAR_MS`
    - `readStep`
    - `spokenIntent`
    - `spokenPart`
    - `spokenTurnLanguage`
    - `startReading`
    - `STOP_PHRASES`
    - `stripSpokenTurn`
    - `TURN_CHECK_PAUSE_MS`
    - `UNFINISHED_ENDINGS`
    - `UNFINISHED_PAUSE_MS`
    - `UNSURE_EXPIRES_MS`
    - `VOICE_FAILURE_LABEL`
    - `VOICE_MODE_RE`
    - `VOICE_MODE_TAG`
    - `VOICE_NOTE_TEMPLATE`
    - `VOICE_NOTE_VARIABLES`
    - `VOICE_START_OFF`
    - `VoiceFailurePartSchema`
    - `voiceModeConfig`
    - `voiceModeFailedFingerprint`
    - `VoiceModeFailedPayloadSchema`
    - `voiceStart`
    - `wantsVoice`
    - `withoutEchoPrefix`
    - `wordsOf`
- Cross-plugin:
  - Uses tokens:
    - `ui/tokens/color-palette --faint-foreground`
    - `ui/tokens/color-palette --foreground`
    - `ui/tokens/color-palette --muted-foreground`
    - `ui/tokens/color-palette --primary`
    - `ui/tokens/color-palette --primary-text`
    - `ui/tokens/color-palette --toolbar-foreground`
    - `ui/tokens/color-palette --warning`
  - Imported by: `apps/agent-manager/welcome`
- Exemptions:
  - Exempts itself from:
    - `e2e-harness/no-request-interception` — `e2e/scripted-reply.ts`, `e2e/voice-pick.ts`, `e2e/home-start.ts` (sanctioned)
    - `page-hosts-on-demand` — `web/index.ts` (sanctioned)

<!-- AUTOGENERATED:END -->
