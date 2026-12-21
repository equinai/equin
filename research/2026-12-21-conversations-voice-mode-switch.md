# Voice mode: switching conversation finishes the reply

Task: task-1797877112-ykjl59. User's report: "when switching conversation, the
message currently read stop suddenly". Their decision (dec-1797876926-eyiekd,
A): the voice finishes the reply after a switch; the microphone stops until
they come back.

## Cause

Voice mode's whole session (the speak session, the reader, the microphone)
lived in `VoiceModeTakeover`, a `Conversation.PromptTakeover` mounted inside
the conversation view. Leaving the view unmounted it: the speak session's
teardown cut the sentence playing, and an unmount effect turned voice mode
off. React cannot keep a component's state past its parent's unmount, so the
session has to live above the view.

## Design

- **The session lives at page level.** `VoiceModeSessions`, a `Core.Root`
  with `scope: "each"` (a host per transport scope, as background music's),
  renders one `VoiceModeSession` per conversation that is **viewed** (a
  takeover is mounted for it) or **finishing** (away, with something still
  to say). The takeover is a view: it registers itself (with its
  conversation record) in a transport-scoped store and draws the surface
  from what the session publishes. One session per conversation, so two
  panes of the same conversation share one voice (before: two sessions).
- **Away** = no takeover of that conversation is mounted. `useVoiceMode({
  viewed })`:
  - The microphone closes (`useVoiceListening({ away })`): the unsent turn
    is dropped, the ear is deaf to any final that trails the close, the
    mute is kept. Nothing said while away reaches the conversation.
  - **What "the reply" is**: the agent message being read at the switch
    (the reader's unit, one `conversationPartialMessage` message), including
    the sentences not yet written when the user left. The reader runs on
    while away with `readStep(…, { newMessages: false })`: a message that
    starts after it is passed, never said — even later in the same agent
    turn (text after a tool call is a new message). An open question is not
    said while away (said on return if still open). A message read on
    demand (Read aloud) is finished the same way.
  - Once nothing is left to say the session reports itself idle and the
    host unmounts it (its speak session torn down). Voice mode stays on for
    that conversation (page state): coming back mounts a session that opens
    the voice and the microphone with no press (sticky activation; the
    microphone needs no gesture). Replies written while away are on screen
    and not read (the reader starts from the value then, as at turn-on).
- **One voice at a time** (`voice-floor.ts`, page-wide): a session takes
  the floor when it hands a sentence to its voice. A viewed session always
  may; the holder it takes it from, if still speaking, is silenced (its
  queue dropped, its reply passed). An away session never takes the floor
  from another: if someone else holds it, it yields and ends. So when the
  conversation switched to starts speaking (a reply, Read aloud, a voice
  pick's intro), the away voice stops at once.
- **Which conversation speaks, and stopping it**: an `ActionBar.Item`
  (the wave, animated while an away voice speaks) appears only while one
  does; its popover names the conversation (title) and offers Stop and
  Open. Stop silences and ends that session; Open goes to it.
- **The Home voice start** (`VoiceStartHost`, a page `Core.Root`) was the
  precedent for a page-level place; it still hands its ear to the
  conversation's session, now page-level too.

## Not built (asked not to): the whole voice conversation at page level

The session is now page-level, keyed by conversation; what remains to let
the Wish popover or the menu bar start by voice with no conversation view:
a session started for a conversation that has no takeover (today `viewed`
is derived from takeovers; a start would mark it viewed "headless"), a
surface to draw outside the prompt (the popover's), and the microphone kept
open while away for that case (today away always closes it).

## Checking

- Pure: `readStep(…, { newMessages: false })` (reader.test.ts), the floor.
- e2e `e2e/switch-away.ts`: the `voice-mode/switch` exhibit, two
  conversations in one page over the stubbed speech host, the microphone a
  recording (the harness's scripted mic): voice on in A, A's reply
  streaming, switch to B mid-sentence → every sentence of A's reply reaches
  the voice and plays, the gap between sentences measured from the audio
  frames the page receives; no turn sent while away (the mic speaks the
  whole time); back to A → listening again and a spoken turn sent; B
  speaking silences an away A.
