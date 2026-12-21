import type { ReactNode } from "react";
import {
  SPEECH_PACES,
  speechPace,
  speechPaceLabel,
  speechVoicesFor,
} from "@plugins/media/plugins/speech/core";
import type { SpeechSetup } from "@plugins/media/plugins/speech/web";
import {
  Button,
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@plugins/primitives/plugins/css/plugins/ui-kit/web";
import { Grid } from "@plugins/primitives/plugins/css/plugins/grid/web";
import { Inline } from "@plugins/primitives/plugins/css/plugins/inline/web";
import { Stack } from "@plugins/primitives/plugins/css/plugins/spacing/web";
import {
  SegmentedControl,
  ToggleChip,
} from "@plugins/primitives/plugins/css/plugins/toggle-chip/web";
import { Fill } from "@plugins/primitives/plugins/css/plugins/fill/web";
import { Text } from "@plugins/primitives/plugins/css/plugins/text/web";
import { IconButton } from "@plugins/primitives/plugins/icon-button/web";
import {
  ComposerActions,
  ComposerBox,
  ComposerLine,
  ComposerText,
  type ComposerBoxEdge,
} from "@plugins/primitives/plugins/text-editor/web";
import { symbol } from "@plugins/ui/plugins/icons/core";
import { Icon } from "@plugins/ui/plugins/icons/web";
import type { ListenPhase } from "../../core";
import type { VoiceMode } from "../internal/use-voice-mode";
import "./voice-wave.css";

const keyboardIcon = symbol("keyboard");
const micIcon = symbol("mic");
const micOffIcon = symbol("mic-off");
const checkIcon = symbol("check");
const closeIcon = symbol("close");
const downloadIcon = symbol("download");
const chevronIcon = symbol("expand-more");
const voiceIcon = symbol("record-voice-over");

/** Whose voice the surface shows, and what it does: the wave's look. */
export type VoiceTone =
  | "listening"
  | "you"
  | "hold"
  | "speaking"
  | "working"
  | "waiting"
  | "muted"
  | "warn";

/** Why replies cannot be read aloud in this conversation at all. */
export type VoiceBlocked = "no-stream" | "no-machine" | null;

/** One line of what voice mode is doing: the wave, who, and the words. */
export interface VoiceLine {
  tone: VoiceTone;
  who: string;
  caption: ReactNode;
}

/**
 * The line the surface shows, from voice mode's state and the conversation's.
 * The surface sits in the prompt box, so it draws only the user's side: their
 * words as heard and where their turn is, and otherwise what voice mode and
 * the agent are doing as a state (speaking, the voice stalled, working on
 * what, a reply that cannot be said, listening) — never the agent's words,
 * which the transcript follows.
 */
export function voiceLine(
  mode: VoiceMode,
  conversation: {
    working: boolean;
    activity: string | null;
    blocked: VoiceBlocked;
    /** The reply's stream failed (its message), or null. */
    feedError: string | null;
  },
): VoiceLine {
  const { session } = mode;
  if (conversation.blocked === "no-stream") {
    return {
      tone: "warn",
      who: "Not read aloud",
      caption: (
        <Soft>
          This conversation's agent doesn't stream its replies, so they stay on
          screen.
        </Soft>
      ),
    };
  }
  if (conversation.blocked === "no-machine") {
    return {
      tone: "warn",
      who: "Not read aloud",
      caption: <Soft>No computer is behind this page to stream replies.</Soft>,
    };
  }
  if (conversation.feedError !== null) {
    return {
      tone: "warn",
      who: "Not read aloud",
      caption: <Soft>Lost the reply's stream: {conversation.feedError}</Soft>,
    };
  }
  if (session.kind === "error") {
    return {
      tone: "warn",
      who: "Voice stopped",
      caption: <Soft>{session.message}</Soft>,
    };
  }
  const ear = mode.listening.session;
  if (ear.kind === "error") {
    return {
      tone: "warn",
      who: "Not listening",
      caption: <Soft>{ear.message}</Soft>,
    };
  }
  if (session.kind === "unavailable" || ear.kind === "unavailable") {
    return {
      tone: "warn",
      who: "Not available",
      caption: (
        <Soft>
          The voice needs this computer, and none is behind this page.
        </Soft>
      ),
    };
  }
  if (
    session.kind === "idle" ||
    session.kind === "starting" ||
    session.kind === "warming" ||
    ear.kind === "idle" ||
    ear.kind === "starting" ||
    ear.kind === "warming"
  ) {
    return {
      tone: "working",
      who: "Starting",
      caption: <Soft>Warming up the voice</Soft>,
    };
  }
  if (mode.listening.muted)
    return { tone: "muted", who: "Muted", caption: null };
  // The link to the computer dropped (its backend restarted) and the voice
  // or the microphone is opening a new session on its own: said, so a
  // pause in the voice is never a mystery.
  if (
    ((session.kind === "ready" || session.kind === "ending") &&
      session.reconnecting) ||
    (ear.kind === "listening" && ear.reconnecting)
  ) {
    return {
      tone: "waiting",
      who: "Reconnecting",
      caption: (
        <Soft>The connection to this computer dropped; coming back…</Soft>
      ),
    };
  }
  // The box is the user's side: their words come first, whatever the voice
  // does — and the agent's words are never drawn here (the transcript follows
  // the reply being said, bright up to the word heard).
  const you = heardLine(mode.listening.phase, mode.listening.heard);
  if (you) return you;
  if (session.kind === "ready" && session.now !== null && !session.stalled)
    return { tone: "speaking", who: "Speaking", caption: null };
  if (session.kind === "ready" && session.stalled) {
    return {
      tone: "waiting",
      who: "Catching up",
      caption: <Soft>The voice is behind this computer's load…</Soft>,
    };
  }
  if (mode.lostSinceSpoken) {
    return {
      tone: "warn",
      who: "Not read aloud",
      caption: (
        <Soft>
          The reply was cut before its end, so its rest stays on screen.
        </Soft>
      ),
    };
  }
  if (conversation.working) {
    return {
      tone: "working",
      who: "Working",
      caption: conversation.activity ? (
        <Soft>{conversation.activity}</Soft>
      ) : null,
    };
  }
  // Sound with no voice in it (rain, keys, music): the recogniser hears
  // silence in its place, so nothing comes of it — said, never drawn as
  // words. Below every other state: it explains a quiet Listening only.
  if (mode.listening.noise) {
    return {
      tone: "listening",
      who: "Listening",
      caption: <Soft>Hearing sound, not speech: nothing is sent</Soft>,
    };
  }
  return { tone: "listening", who: "Listening", caption: null };
}

/**
 * The user's turn as it is heard, or null while they are quiet: their words
 * while they talk; "Go on" with dots while it sounds unfinished (the floor is
 * still theirs — sent after a few seconds of silence); "Sending" once it was
 * judged finished and is being settled to be sent.
 */
export function heardLine(phase: ListenPhase, heard: string): VoiceLine | null {
  if (phase === "unfinished") {
    return {
      tone: "hold",
      who: "Go on",
      caption: (
        <>
          {heard}{" "}
          <span
            data-voice-dots=""
            aria-label="still listening: it sounds unfinished"
          >
            <i />
            <i />
            <i />
          </span>
        </>
      ),
    };
  }
  if (phase === "settling" && heard) {
    return { tone: "you", who: "Sending", caption: <>{heard}</> };
  }
  if ((phase === "hearing" || phase === "judging") && heard) {
    // The last word is still being made out: faint until it settles.
    const cut = heard.lastIndexOf(" ") + 1;
    return {
      tone: "you",
      who: "You",
      caption: (
        <>
          {heard.slice(0, cut)}
          <Soft>{heard.slice(cut)}</Soft>
        </>
      ),
    };
  }
  return null;
}

export function Soft({ children }: { children: ReactNode }) {
  return <span className="text-faint-foreground">{children}</span>;
}

/**
 * The voice surface, in the prompt box's place: the line of what the voice
 * does, then the keyboard (back to typing; voice mode stays on), the voice,
 * mute and End.
 */
export function VoiceSurface({
  mode,
  line,
  onKeyboard,
  onEnd,
}: {
  mode: VoiceMode;
  line: VoiceLine;
  onKeyboard: () => void;
  onEnd: () => void;
}) {
  if (mode.setup.kind !== "ready") {
    return (
      <VoiceSetup
        setup={mode.setup}
        setups={mode.setups}
        install={mode.install}
        language={mode.voice.language}
        onEnd={onEnd}
      />
    );
  }
  return (
    <VoiceLineBox line={line}>
      <IconButton
        icon={keyboardIcon}
        label="Type instead"
        tooltip="Type instead — voice mode stays on"
        onClick={onKeyboard}
      />
      <VoicePicker mode={mode} />
      <Fill />
      {(mode.session.kind === "error" ||
        mode.listening.session.kind === "error") && (
        <Button variant="outline" onClick={mode.begin}>
          Restart voice
        </Button>
      )}
      <IconButton
        icon={mode.listening.muted ? micOffIcon : micIcon}
        label={mode.listening.muted ? "Unmute" : "Mute"}
        tooltip={mode.listening.muted ? "Unmute" : "Mute"}
        pressed={mode.listening.muted}
        onClick={mode.listening.toggleMute}
        className={
          mode.listening.muted ? "text-warning bg-warning/10" : undefined
        }
      />
      <Button variant="secondary" onClick={onEnd}>
        <Icon icon={closeIcon} />
        End
      </Button>
    </VoiceLineBox>
  );
}

/** The surface's box: the line of what the voice does, then its actions. */
export function VoiceLineBox({
  line,
  children,
}: {
  line: VoiceLine;
  children: ReactNode;
}) {
  return (
    <ComposerBox edge={EDGE[line.tone]} data-voice-surface={line.tone}>
      {/* Wraps: what is said or heard can run for several lines. */}
      <ComposerText
        lead={
          <>
            <Wave tone={line.tone} />
            <Text
              variant="label"
              tone={
                line.tone === "speaking" || line.tone === "working"
                  ? "primary"
                  : "muted"
              }
            >
              {line.who}
            </Text>
          </>
        }
      >
        <Text variant="body">{line.caption}</Text>
      </ComposerText>
      <ComposerActions>{children}</ComposerActions>
    </ComposerBox>
  );
}

/**
 * The box's edge per tone, as the mock draws it: lit (the accent) while voice
 * mode listens, speaks or works; the text colour while the user talks or is
 * held; the warning colour when something is not read aloud.
 */
const EDGE: Record<VoiceTone, ComposerBoxEdge> = {
  listening: "active",
  speaking: "active",
  working: "active",
  waiting: "active",
  muted: "active",
  you: "user",
  hold: "user",
  warn: "attention",
};

function Wave({ tone }: { tone: VoiceTone }) {
  return (
    <span data-voice-wave="" data-voice-tone={tone} aria-hidden="true">
      <i />
      <i />
      <i />
      <i />
      <i />
    </span>
  );
}

const LANGUAGE_NAMES = new Intl.DisplayNames(["en"], { type: "language" });

const GENDERS = [
  { id: "female", label: "Women" },
  { id: "male", label: "Men" },
] as const;

/**
 * The voice control: a pill that says it is the voice (icon, "Voice", the
 * speaker's name, the speed when it is not normal), opening a panel of the
 * reply's language's voices — a grid by accent, a row per gender (the
 * agent's wording follows it) — and the speed they are played at on one row.
 * A pick is the user's setting — it holds across reloads; a new voice
 * introduces itself, a new speed is heard from the next sentence on. The
 * panel stays open on a pick, so voices can be tried one after the other.
 */
function VoicePicker({ mode }: { mode: VoiceMode }) {
  const voices = speechVoicesFor(mode.voice.language);
  const locales = [...new Set(voices.map((v) => v.locale))];
  const accent = (locale: string): string =>
    LANGUAGE_NAMES.of(locale) ?? locale;
  return (
    <Popover>
      <PopoverTrigger
        render={<Button variant="outline" tooltip="Voice and speed" />}
      >
        <Icon icon={voiceIcon} />
        <Text variant="caption" tone="muted">
          Voice
        </Text>
        {mode.voice.label}
        {mode.pace !== 1 && (
          <Text variant="caption" tone="faint">
            {speechPaceLabel(mode.pace)}
          </Text>
        )}
        <Icon icon={chevronIcon} />
      </PopoverTrigger>
      <PopoverContent align="start" side="top" width="2xl">
        <Stack gap="md">
          <Inline gap="sm" align="baseline">
            <Text variant="label">Voice</Text>
            <Text variant="caption" tone="faint">
              {mode.voice.label} · {accent(mode.voice.locale)},{" "}
              {mode.voice.gender}
            </Text>
          </Inline>
          <Stack gap="md" role="radiogroup" aria-label="Voice">
            {locales.map((locale) => (
              <Stack key={locale} gap="xs">
                <Text variant="caption" tone="faint">
                  {accent(locale)}
                </Text>
                {GENDERS.map((gender) => {
                  const row = voices.filter(
                    (v) => v.locale === locale && v.gender === gender.id,
                  );
                  if (row.length === 0) return null;
                  return (
                    <Grid key={gender.id} cols={4} gap="xs" align="center">
                      <Text variant="caption" tone="muted">
                        {gender.label}
                      </Text>
                      {row.map((v) => (
                        <ToggleChip
                          key={v.id}
                          variant="tinted"
                          role="radio"
                          aria-checked={v.id === mode.voice.id}
                          active={v.id === mode.voice.id}
                          onClick={() => mode.pickVoice(v.id)}
                        >
                          {v.label}
                        </ToggleChip>
                      ))}
                    </Grid>
                  );
                })}
              </Stack>
            ))}
          </Stack>
          <Stack gap="xs">
            <Inline gap="sm" align="baseline" justify="between">
              <Text variant="label">Speed</Text>
              <Text variant="caption" tone="faint">
                {mode.pace === 1 ? "Normal" : speechPaceLabel(mode.pace)}
              </Text>
            </Inline>
            <SegmentedControl
              variant="track"
              label="Speed"
              options={SPEECH_PACES.map((p) => ({
                id: String(p),
                label: p === 1 ? "1×" : speechPaceLabel(p),
              }))}
              value={String(mode.pace)}
              onChange={(value) => mode.pickPace(speechPace(value))}
            />
          </Stack>
        </Stack>
      </PopoverContent>
    </Popover>
  );
}

/** First use: dictation and the voice are downloaded once, on the user's press. */
export function VoiceSetup({
  setup,
  setups,
  install,
  language: languageCode,
  onEnd,
}: {
  /** The two engines' setup combined (`combineSetup`). */
  setup: SpeechSetup;
  setups: { voice: SpeechSetup; ear: SpeechSetup };
  install: () => void;
  /** The voice's language. */
  language: string;
  onEnd: () => void;
}) {
  const language = LANGUAGE_NAMES.of(languageCode) ?? languageCode;
  return (
    <ComposerBox
      edge={setup.kind === "failed" ? "attention" : "active"}
      data-voice-surface="setup"
    >
      <ComposerLine>
        <Text variant="label">Voice mode runs on this computer</Text>
      </ComposerLine>
      <SetupRow label="Dictation" setup={setups.ear} />
      <SetupRow label={`Voice · ${language}`} setup={setups.voice} />
      <ComposerActions>
        <Fill>
          <Text variant="caption" tone="faint">
            {setupNote(setup)}
          </Text>
        </Fill>
        <Button variant="ghost" onClick={onEnd}>
          Not now
        </Button>
        {setup.kind === "absent" || setup.kind === "failed" ? (
          <Button variant="default" onClick={install}>
            <Icon icon={downloadIcon} />
            {setup.kind === "failed"
              ? "Try again"
              : setup.update
                ? "Update"
                : "Download"}
          </Button>
        ) : setup.kind === "unavailable" ? null : (
          <Button variant="default" disabled>
            {setup.kind === "installing" ? "Downloading…" : "Checking…"}
          </Button>
        )}
      </ComposerActions>
    </ComposerBox>
  );
}

/** One engine of the setup: installed, or what it downloads. */
function SetupRow({ label, setup }: { label: string; setup: SpeechSetup }) {
  const ready = setup.kind === "ready";
  return (
    <ComposerLine>
      <Icon icon={ready ? checkIcon : downloadIcon} />
      <Fill>
        <Text variant="body" tone="subtle">
          {label}
        </Text>
      </Fill>
      <Text variant="code" tone="muted">
        {ready ? "installed" : setup.kind === "absent" ? setup.sizeHint : ""}
      </Text>
    </ComposerLine>
  );
}

function setupNote(setup: SpeechSetup): string {
  switch (setup.kind) {
    case "installing":
      return setup.line ?? "Downloading the voice…";
    case "failed":
      return `Setting up the voice failed: ${setup.message}`;
    case "unavailable":
      return "The voice needs this computer, and none is behind this page.";
    case "absent":
    case "loading":
    case "ready":
      return "Speech is processed on this computer.";
  }
}
