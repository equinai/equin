import type { Preset } from "@plugins/apps/plugins/flashcards/plugins/presets/core";
import type { GenerationRow } from "@plugins/apps/plugins/flashcards/plugins/generate/web";
import {
  useEffect,
  useRef,
  useState,
  type ReactElement,
  type RefObject,
} from "react";
import {
  answerFacesOf,
  facePairs,
  type CardId,
  type CardJson,
  type DeckModel,
} from "@plugins/apps/plugins/flashcards/plugins/decks/core";
import {
  CardExtras,
  CardFace,
  useDeckModel,
} from "@plugins/apps/plugins/flashcards/plugins/decks/web";
import {
  OFFERED_ANSWERS,
  restAfter,
  ANSWER_NAMES,
  restLabel,
  type ClearedCard,
  type Memory,
  type Answer,
  type DeckProgress,
  type LoggedAnswer,
  type RoundState,
  type RoundView,
} from "@plugins/apps/plugins/flashcards/plugins/memory/core";
import type {
  DeckRow,
  NodeRow,
  PlacementRow,
} from "@plugins/apps/plugins/flashcards/plugins/selector/web";
import { useMediaQuery } from "@plugins/primitives/plugins/dom/plugins/render-mode/web";
import { Scroll } from "@plugins/primitives/plugins/css/plugins/scroll/web";
import { Grid } from "@plugins/primitives/plugins/css/plugins/grid/web";
import { Halo } from "@plugins/primitives/plugins/css/plugins/halo/web";
import { cn } from "@plugins/primitives/plugins/css/plugins/ui-kit/web";
import {
  hoverRevealGroup,
  hoverRevealTarget,
} from "@plugins/primitives/plugins/hover-reveal/web";
import { linkProps } from "@plugins/primitives/plugins/link-gesture/web";
import { PLAIN_GESTURE } from "@plugins/primitives/plugins/link-gesture/core";
import { useSurfaceShortcuts } from "@plugins/primitives/plugins/shortcuts/web";
import { symbol } from "@plugins/ui/plugins/icons/core";
import { Icon } from "@plugins/ui/plugins/icons/web";
import { keyActivatesFocusedControl } from "@plugins/primitives/plugins/css/plugins/ui-kit/web";
import { AskButton } from "@plugins/apps/plugins/flashcards/plugins/ask/web";
import { lastAnswerOf } from "@plugins/apps/plugins/flashcards/plugins/ask/core";
import { roundPane } from "../panes";
import { SidePane, type AskTarget, type SideContent } from "./side-pane";

const closeIcon = symbol("close");
const settingsIcon = symbol("tune");
const chevronIcon = symbol("chevron-right");
const checkIcon = symbol("check");
const hideIcon = symbol("undo");

/** Everything a round's screens read, loaded. */
export interface RoundData {
  readonly view: RoundView;
  readonly deck: DeckRow;
  readonly cards: ReadonlyMap<
    CardId,
    { id: CardId; payload: CardJson; derived: CardJson | null }
  >;
  readonly nodes: readonly NodeRow[];
  /** Where each of the deck's cards sits (the revealed card's sections). */
  readonly placements: readonly PlacementRow[];
  readonly progress: DeckProgress;
  /** Each lesson's last "10 more" (the settings pane's lesson rows). */
  readonly generations: readonly GenerationRow[];
  /** The deck's saved selections (the settings pane's chips). */
  readonly presets: readonly Preset[];
  /** The stored answers, then the ones given here not stored yet. */
  readonly answers: readonly LoggedAnswer[];
  readonly state: RoundState;
}

/** The card's memory in the round's direction as the live read holds it now (null: never answered in it). */
function memoryNow(data: RoundData, cardId: CardId): Memory | null {
  return data.view.memory.find((m) => m.cardId === cardId)?.memory ?? null;
}

/** What an answer's button says it does: "in a few cards" / "next" for a miss, else the rest it leads to. */
function restWords(rest: number | null, left: number): string {
  if (rest === null) return left > 1 ? "in a few cards" : "next";
  return `rests ${restLabel(rest)}`;
}

/**
 * The memory a cleared card had before the answer that clears it — where a
 * change of that answer starts from (`AnswerBefore`): `unknown` for an answer
 * logged before rounds recorded it (it cannot be changed). A stored answer
 * carries it; one given here and not stored yet has the card's memory as the
 * live read still holds it, or the one of the stored answer it changes.
 */
function memoryBefore(
  data: RoundData,
  seq: number,
): { kind: "known"; memory: Memory | null } | { kind: "unknown" } {
  const stored = data.view.answers.find((a) => a.seq === seq);
  if (stored !== undefined)
    return stored.before === null
      ? { kind: "unknown" }
      : { kind: "known", memory: stored.before.memory };
  const given = data.answers.find((a) => a.seq === seq);
  if (given === undefined)
    throw new Error(`flashcards round: no answer at seq ${seq}`);
  if (given.amends !== null) return memoryBefore(data, given.amends);
  return { kind: "known", memory: memoryNow(data, given.cardId) };
}

/**
 * Which face a card shows and which it asks for: one of the round's
 * direction's (shown × recalled) pairs the card fills both faces of, picked
 * by the card's place in the round, so the same card asks the same way on a
 * reload. A card filling every face picks among all the pairs, in the
 * direction's order.
 */
export function facesOf(
  round: Pick<RoundView["round"], "id" | "show" | "recall" | "items">,
  cardId: CardId,
  filled: ReadonlySet<string>,
): { from: string; to: string } {
  const pairs = facePairs(round, filled);
  if (pairs.length === 0)
    throw new Error(
      `flashcards round ${round.id}: card ${cardId} fills no pair of its direction`,
    );
  const i = Math.max(0, round.items.indexOf(cardId));
  return pairs[(i * 5 + 1) % pairs.length]!;
}

/** The titles of the sections a card sits in, in the deck's tree order. */
function sectionsOf(data: RoundData, cardId: CardId): string[] {
  const placed = new Set(
    data.placements.filter((p) => p.cardId === cardId).map((p) => p.nodeId),
  );
  return data.nodes.filter((n) => placed.has(n.id)).map((n) => n.title);
}

const ANSWER_TITLE: Record<(typeof OFFERED_ANSWERS)[number], string> = {
  wrong: "Didn't know it: it comes back in this round until you get it right",
  shaky: "Got it, but not sure: it comes back sooner than a Good would send it",
  right:
    "Good: it rests before it comes back. Each Good makes the rest longer, more so for an easy card",
};

/**
 * The study screen (the prototype's `.study`, scenes `card`,
 * `card-revealed`, `card-settings`): close, the progress segments and the
 * settings button; one bare card — nothing on it but its face — revealed by
 * a click or Space; then Again (red) / Shaky (yellow) / Good (green), each
 * saying what it will do. Keys: Space / Enter reveal; 1 / ← Again, 2 / ↓
 * Shaky, 3 / → / Space Good; S or `,` the settings; Esc closes the side
 * pane, else leaves. No key is shown.
 */
export function StudyScreen({
  data,
  onAnswer,
}: {
  data: RoundData;
  onAnswer: (turn: LoggedAnswer) => void;
}): ReactElement {
  const { view, state } = data;
  const cardId = state.queue[0];
  if (cardId === undefined)
    throw new Error("the study screen is drawn for a round with a card left");
  const [revealedSeq, setRevealedSeq] = useState<number | null>(null);
  const [side, setSide] = useState<SideContent | null>(null);
  // The past card looked at (a cleared segment clicked), while it is still
  // cleared: changed to wrong, it is back in the round and the look ends.
  const [lookingAt, setLookingAt] = useState<CardId | null>(null);
  const looked = state.cleared.find((c) => c.cardId === lookingAt) ?? null;
  const back = roundPane.useBack();
  // What the buttons' rests are measured from: when the screen opened.
  const [now] = useState(() => new Date());
  const revealed = revealedSeq === state.nextSeq;
  const reveal = () => setRevealedSeq(state.nextSeq);
  /** Undo a reveal clicked by mistake: the card is asked again, its thread put away. */
  const hide = () => {
    setSide((cur) => (cur?.kind === "ask" ? null : cur));
    setRevealedSeq(null);
  };
  const answer = (a: Answer) => {
    if (!revealed) return;
    // The thread is the card's turn: answering puts it away with the card.
    setSide((cur) => (cur?.kind === "ask" ? null : cur));
    onAnswer({ seq: state.nextSeq, cardId, answer: a, amends: null });
  };
  const lookAt = (c: CardId) => {
    // The thread is the current card's: looking back puts it away.
    setSide((cur) => (cur?.kind === "ask" ? null : cur));
    setLookingAt((cur) => (cur === c ? null : c));
  };
  const stopLooking = () => setLookingAt(null);
  /** Change the looked-at card's answer (the same one: just back to the round). */
  const change = (a: Answer) => {
    if (looked === null) return;
    setLookingAt(null);
    if (a === looked.answer) return;
    onAnswer({
      seq: state.nextSeq,
      cardId: looked.cardId,
      answer: a,
      amends: looked.seq,
    });
  };
  const toggleSettings = () =>
    setSide((cur) => (cur?.kind === "settings" ? null : { kind: "settings" }));
  // Only once the answer is shown: before, there is nothing to ask about.
  const toggleAsk = () => {
    if (!revealed) return;
    setSide((cur) => (cur?.kind === "ask" ? null : { kind: "ask" }));
  };
  const leave = () => back?.open(PLAIN_GESTURE);

  useSurfaceShortcuts([
    {
      id: "flashcards.reveal",
      keys: "space",
      label: "Show the answer / Good",
      group: "Flashcards",
      // Space on a control reached by keyboard (Send, a suggestion,
      // Retry, Wrong) is that control's, never also the card's answer.
      when: (e: KeyboardEvent) => !keyActivatesFocusedControl(e),
      handler: () =>
        looked !== null ? stopLooking() : revealed ? answer("right") : reveal(),
    },
    {
      id: "flashcards.reveal-enter",
      keys: "enter",
      label: "Show the answer / back to the round",
      group: "Flashcards",
      when: (e: KeyboardEvent) =>
        (looked !== null || !revealed) && !keyActivatesFocusedControl(e),
      handler: () => (looked !== null ? stopLooking() : reveal()),
    },
    ...(
      [
        ["wrong", "1", "Again"],
        ["wrong", "arrowleft", "Again"],
        ["shaky", "2", "Shaky"],
        ["shaky", "arrowdown", "Shaky"],
        ["right", "3", "Good"],
        ["right", "arrowright", "Good"],
      ] as const
    ).map(([a, keys, label]) => ({
      id: `flashcards.answer-${keys}`,
      keys,
      label,
      group: "Flashcards",
      when: () => revealed || looked !== null,
      handler: () => (looked !== null ? change(a) : answer(a)),
    })),
    {
      id: "flashcards.settings-s",
      keys: "s",
      label: "Settings",
      group: "Flashcards",
      handler: toggleSettings,
    },
    {
      id: "flashcards.settings-comma",
      keys: ",",
      label: "Settings",
      group: "Flashcards",
      handler: toggleSettings,
    },
    {
      id: "flashcards.ask",
      keys: "a",
      label: "Ask about this card",
      group: "Flashcards",
      when: () => revealed && looked === null,
      handler: toggleAsk,
    },
    {
      id: "flashcards.close",
      keys: "escape",
      label: "Close the side pane, else back to the round, else leave it",
      group: "Flashcards",
      handler: () =>
        side !== null
          ? setSide(null)
          : looked !== null
            ? stopLooking()
            : leave(),
    },
  ]);

  const total = [...state.outcomes.keys()].filter(
    (id) => !view.goneCardIds.includes(id),
  ).length;
  const missed = state.missed.has(cardId);
  const memory = memoryNow(data, cardId);
  // Only a card's first answer in the round rates it; after a miss, its
  // rest is the one the miss set.
  const rates = state.outcomes.get(cardId) === "unasked";
  const left = state.queue.length - 1;
  const rest = (a: Answer) => restWords(restAfter(memory, a, rates, now), left);
  const card = data.cards.get(cardId);
  const ask: AskTarget | null =
    revealed && looked === null && card !== undefined
      ? {
          card: {
            id: cardId,
            fields: data.deck.fields,
            payload: card.payload,
          },
          turn: { roundId: view.round.id, seq: state.nextSeq },
          last: lastAnswerOf({ missedThisRound: missed, memory }),
        }
      : null;

  return (
    <div
      className="fc-round"
      data-side={side !== null ? "" : undefined}
      data-asking={side?.kind === "ask" ? "" : undefined}
    >
      <Scroll className="fc-round-main">
        <div className="fc-study">
          <div className="fc-study-bar">
            <button
              type="button"
              className="fc-icon-btn"
              aria-label="Leave"
              disabled={back === null}
              {...(back === null ? {} : linkProps(back))}
            >
              <Icon icon={closeIcon} />
            </button>
            <div
              className="fc-segs"
              role="progressbar"
              aria-label="Cards cleared"
              aria-valuemin={0}
              aria-valuemax={total}
              aria-valuenow={state.cleared.length}
            >
              {Array.from({ length: total }, (_, i) => {
                const c = state.cleared[i];
                if (c === undefined)
                  return (
                    <span key={i} className="fc-seg-pending">
                      <i />
                    </span>
                  );
                // The bar in two halos: the gap, then the ring the looked-at
                // segment wears (transparent on the others, so every past
                // segment holds the same room and none moves when pressed).
                const bar = (
                  <Halo
                    spread={2}
                    className="fc-seg-halo"
                    ringClassName={cn("fc-seg-ring")}
                  >
                    <Halo
                      spread={2}
                      className="fc-seg-halo"
                      ringClassName={cn("outline-transparent")}
                    >
                      <i
                        data-state={
                          c.again
                            ? "again"
                            : c.answer === "shaky"
                              ? "shaky"
                              : "ok"
                        }
                      />
                    </Halo>
                  </Halo>
                );
                // A past card is a button: look back at it, change its answer.
                return memoryBefore(data, c.seq).kind === "unknown" ? (
                  <span
                    key={c.cardId}
                    className="fc-seg"
                    title={`Card ${i + 1} · ${ANSWER_NAMES[c.answer]} — answered before answers could be changed`}
                  >
                    {bar}
                  </span>
                ) : (
                  <button
                    key={c.cardId}
                    type="button"
                    className="fc-seg"
                    aria-label={`Card ${i + 1}: ${ANSWER_NAMES[c.answer]}`}
                    title={`Card ${i + 1} · ${ANSWER_NAMES[c.answer]} — look back, change the answer`}
                    aria-pressed={looked?.cardId === c.cardId}
                    onClick={() => lookAt(c.cardId)}
                  >
                    {bar}
                  </button>
                );
              })}
            </div>
            <button
              type="button"
              className="fc-icon-btn"
              aria-label="Settings"
              aria-pressed={side?.kind === "settings"}
              title="Settings"
              onClick={toggleSettings}
            >
              <Icon icon={settingsIcon} />
            </button>
          </div>
          <div className="fc-stage">
            {looked !== null ? (
              <LookBack
                data={data}
                looked={looked}
                index={state.cleared.indexOf(looked)}
                onChange={change}
                onBack={stopLooking}
                now={now}
              />
            ) : (
              <>
                <CardView
                  key={state.nextSeq}
                  data={data}
                  cardId={cardId}
                  revealed={revealed}
                  onReveal={reveal}
                  onHide={hide}
                  asking={side?.kind === "ask"}
                  onAsk={toggleAsk}
                />
                {revealed ? (
                  <Grid cols={3} gap="smd" className="fc-answers">
                    {OFFERED_ANSWERS.map((a) => (
                      <button
                        key={a}
                        type="button"
                        className="fc-ab"
                        data-answer={a}
                        title={ANSWER_TITLE[a]}
                        onClick={() => answer(a)}
                      >
                        {ANSWER_NAMES[a]}
                        <small>{rest(a)}</small>
                      </button>
                    ))}
                  </Grid>
                ) : (
                  <Grid cols={1} className="fc-answers">
                    <button
                      type="button"
                      className="fc-ab"
                      data-answer="show"
                      onClick={reveal}
                    >
                      Show answer
                    </button>
                  </Grid>
                )}
              </>
            )}
          </div>
        </div>
      </Scroll>
      <SidePane
        content={side}
        data={data}
        ask={ask}
        onClose={() => setSide(null)}
      />
    </div>
  );
}

/**
 * A past card looked back at (the prototype's `card-review` scene): a strip
 * naming it and the answer given, with the way back to the round; the card
 * revealed; and the answers again — the one given marked ("your answer", a
 * press goes back), each other saying what picking it now does: Again sends
 * the card back into the round, Shaky / Good rate it again from the memory it
 * had before (only when that answer rated it; after a miss its rest stays).
 */
function LookBack({
  data,
  looked,
  index,
  onChange,
  onBack,
  now,
}: {
  data: RoundData;
  looked: ClearedCard;
  index: number;
  onChange: (a: Answer) => void;
  onBack: () => void;
  now: Date;
}): ReactElement {
  const before = memoryBefore(data, looked.seq);
  if (before.kind === "unknown")
    throw new Error(
      `flashcards round: card ${looked.cardId} cannot be changed, yet it is looked at`,
    );
  const rates = data.state.ratedBy.get(looked.cardId) === looked.seq;
  const memory = rates ? before.memory : memoryNow(data, looked.cardId);
  const sub = (a: Answer) =>
    a === "wrong"
      ? "back in a few cards"
      : restWords(restAfter(memory, a, rates, now), 2);
  const title: Record<Answer, string> = {
    wrong:
      "Change to Again: it comes back in this round until you get it right",
    shaky: "Change to Shaky: it comes back sooner than a Good would send it",
    right: "Change to Good: it rests before it comes back",
    far: "Change to Not soon",
  };
  return (
    <>
      <div className="fc-lookback">
        <span>
          <b>Card {index + 1}</b> · you answered {ANSWER_NAMES[looked.answer]}
        </span>
        <button type="button" title="Back to the round" onClick={onBack}>
          Back to card {data.state.cleared.length + 1}
          <Icon icon={chevronIcon} />
        </button>
      </div>
      <CardView
        key={`look-${looked.cardId}`}
        data={data}
        cardId={looked.cardId}
        revealed
        onReveal={onBack}
        onHide={null}
        asking={false}
        onAsk={null}
      />
      <Grid cols={3} gap="smd" className="fc-answers">
        {OFFERED_ANSWERS.map((a) => {
          const given = a === looked.answer;
          return (
            <button
              key={a}
              type="button"
              className="fc-ab"
              data-answer={a}
              data-given={given ? "" : undefined}
              aria-pressed={given}
              title={given ? "Your answer: keep it" : title[a]}
              onClick={() => onChange(a)}
            >
              {ANSWER_NAMES[a]}
              <small>
                {given ? (
                  <>
                    <Icon icon={checkIcon} /> your answer
                  </>
                ) : (
                  sub(a)
                )}
              </small>
            </button>
          );
        })}
      </Grid>
    </>
  );
}

/**
 * The card (the prototype's `.card`): its shown face alone; revealed, the
 * recalled face under a dashed rule, then the card's other faces small, then
 * its extras folded (Explain, Details), and
 * along its top where it comes from (`.meta`): deck, sections, direction.
 * A click on a hidden card reveals it.
 */
function CardView({
  data,
  cardId,
  revealed,
  onReveal,
  onHide,
  asking,
  onAsk,
}: {
  data: RoundData;
  cardId: CardId;
  revealed: boolean;
  onReveal: () => void;
  /** Null: the answer stays out (a past card looked back at). */
  onHide: (() => void) | null;
  /** Whether the card's thread is open beside it. */
  asking: boolean;
  /** Null: no thread for this card here (a past card looked back at). */
  onAsk: (() => void) | null;
}): ReactElement {
  const { ref, shown, turned } = useFlip(revealed);
  const { deck, view } = data;
  const card = data.cards.get(cardId);
  if (card === undefined)
    throw new Error(
      `flashcards round ${view.round.id}: card ${cardId} not read`,
    );
  const model: DeckModel = useDeckModel(deck.fields);
  const filled = model.fills(card.payload, card.derived);
  const { from, to } = facesOf(view.round, cardId, filled);
  const faces = model.faces;
  // The card's other faces, small, in the deck's order: those picked On the
  // answer (by default the direction's) that it fills — the same ones on every
  // card, whichever pair it drew.
  const onAnswer = answerFacesOf(deck);
  const others = faces
    .map((f) => f.id)
    .filter((f) => f !== from && f !== to && filled.has(f) && onAnswer.has(f));
  const labelOf = (f: string) => model.field(f).label;
  const sections = sectionsOf(data, cardId);
  const face = (f: string, size: "card" | "answer" | "chip") => (
    <CardFace key={f} model={model} face={f} card={card} size={size} />
  );
  return (
    // The card is the reveal's large target; Space / Enter and the Show
    // answer button are its keyboard and button forms.
    <div
      ref={ref}
      className={cn("fc-card", hoverRevealGroup)}
      data-revealed={revealed ? "" : undefined}
      data-turned={turned ? "" : undefined}
      data-hideable={revealed && onHide !== null ? "" : undefined}
      onClick={revealed ? undefined : onReveal}
    >
      {shown ? (
        // Where the card comes from, once its answer is out: before, the
        // section could give it away.
        <div className="fc-card-meta">
          <span className="fc-card-deck">
            <b aria-hidden />
            {deck.name}
          </span>
          {sections.length > 0 ? (
            <span className="fc-card-section">{sections.join(" · ")}</span>
          ) : null}
          {/* A deck with one way to ask (question → answer) has no direction worth naming. */}
          {faces.length > 2 ? (
            <span className="fc-card-dir">
              {labelOf(from)} → {labelOf(to)}
            </span>
          ) : null}
        </div>
      ) : null}
      {shown && onHide !== null ? (
        // Shown on hover, keyboard focus or touch: a reveal clicked by mistake
        // is taken back.
        <button
          type="button"
          className={cn("fc-icon-btn fc-card-hide", hoverRevealTarget)}
          aria-label="Hide the answer"
          title="Hide the answer"
          onClick={onHide}
        >
          <Icon icon={hideIcon} />
        </button>
      ) : null}
      {face(from, "card")}
      {shown ? (
        <div className="fc-ans">
          {face(to, "answer")}
          {others.length > 0 ? (
            <div className="fc-also">{others.map((f) => face(f, "chip"))}</div>
          ) : null}
          <CardExtras model={model} card={card} />
        </div>
      ) : null}
      {shown && onAsk !== null ? (
        <AskButton
          cardId={cardId}
          turn={{ roundId: view.round.id, seq: data.state.nextSeq }}
          open={asking}
          onToggle={onAsk}
        />
      ) : null}
    </div>
  );
}

const FLIP_HALF_MS = 170;
const perspective = (deg: number) => `perspective(1600px) rotateY(${deg}deg)`;

/**
 * The card turning over: when `revealed` changes, the face on screen turns
 * away to its edge, the other side is drawn (`shown` follows `revealed`
 * there), and it turns in. Revealing turns it one way, hiding the other.
 * Under reduced motion `shown` follows at once. `turned`: the card has turned
 * at least once, so its entrance animation is not replayed.
 */
function useFlip(revealed: boolean): {
  ref: RefObject<HTMLDivElement | null>;
  shown: boolean;
  turned: boolean;
} {
  const ref = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState(revealed);
  const [turned, setTurned] = useState(false);
  const outRef = useRef<Animation | null>(null);
  const reduced = useMediaQuery("(prefers-reduced-motion: reduce)", true);
  // Half one: the face on screen turns to its edge, then the other is drawn.
  useEffect(() => {
    const el = ref.current;
    if (revealed === shown || el === null || reduced) return;
    const sign = revealed ? -1 : 1;
    const out = el.animate(
      [{ transform: perspective(0) }, { transform: perspective(90 * sign) }],
      {
        duration: FLIP_HALF_MS,
        easing: "cubic-bezier(0.5, 0, 0.9, 0.5)",
        fill: "forwards",
      },
    );
    outRef.current = out;
    out.onfinish = () => {
      setTurned(true);
      setShown(revealed);
    };
    return () => {
      out.onfinish = null;
      // Still turning away (revealed changed back): let it go. Finished: it
      // holds the card at its edge until half two takes over.
      if (out.playState !== "finished") {
        out.cancel();
        outRef.current = null;
      }
    };
  }, [revealed, shown, reduced]);
  // Half two: the side now drawn turns in from its edge.
  useEffect(() => {
    const out = outRef.current;
    const el = ref.current;
    if (out === null || el === null) return;
    outRef.current = null;
    const sign = shown ? 1 : -1;
    el.animate(
      [{ transform: perspective(90 * sign) }, { transform: perspective(0) }],
      {
        duration: FLIP_HALF_MS * 1.4,
        easing: "cubic-bezier(0.2, 0.7, 0.3, 1)",
      },
    );
    out.cancel();
  }, [shown]);
  return { ref, shown: reduced ? revealed : shown, turned };
}
