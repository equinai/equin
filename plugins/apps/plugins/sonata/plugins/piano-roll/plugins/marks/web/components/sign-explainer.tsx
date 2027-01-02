import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { SignExplanation } from "@plugins/apps/plugins/sonata/plugins/primitives/plugins/sign-glossary/core";
import { ExplanationTip } from "@plugins/apps/plugins/sonata/plugins/primitives/plugins/sign-glossary/web";
import { useCursorApi } from "@plugins/apps/plugins/sonata/plugins/session/web";
import { Placed } from "@plugins/primitives/plugins/css/plugins/coords/web";
import { Surface } from "@plugins/primitives/plugins/css/plugins/surface/web";
import { isFingerPointer } from "@plugins/primitives/plugins/dom/plugins/input-mode/web";
import { useLatestRef } from "@plugins/primitives/plugins/latest-ref/web";
import { signAt } from "../internal/sign-at";
import { useMarksInForce } from "../use-roll-marks";
import { useRollMarksHere } from "./roll-marks";
import "./roll-marks.css";

interface Said {
  readonly says: SignExplanation;
  /** The pointer, in px of the lane. */
  readonly x: number;
  readonly y: number;
}

/**
 * The name of the sign at the pointer, and what to do. The signs take no pointer
 * events, so the lane is dragged and clicked as if they were not there: where
 * the pointer is over it is looked up among the signs drawn.
 *
 * `lane` is the element listened to; `moving` says it is being dragged or still
 * coasting, when nothing is explained. The pointer is followed all the same, to
 * explain what is under it once the lane is still. There is no hover on touch.
 */
export function SignExplainer(props: {
  lane: HTMLElement | null;
  moving: boolean;
}) {
  const explains = useMarksInForce().some((m) => m.explains);
  return explains && props.lane !== null ? (
    <Explainer lane={props.lane} moving={props.moving} />
  ) : null;
}

function Explainer({ lane, moving }: { lane: HTMLElement; moving: boolean }) {
  const roll = useRollMarksHere();
  const marks = useLatestRef(roll);
  const cursor = useCursorApi();
  const [said, setSaid] = useState<Said | null>(null);

  const ask = useRef<() => void>(null);

  useEffect(() => {
    /** The pointer over the lane, and the standing sign it is on, if any. */
    let at: {
      x: number;
      y: number;
      client: readonly [number, number];
      on: HTMLElement | null;
    } | null = null;
    const standingAt = (client: readonly [number, number]) =>
      marks.current?.standing.at(...client) ?? null;
    const askNow = () => {
      const roll = marks.current;
      if (at === null || roll === null) return setSaid(null);
      const { x, y, on } = at;
      const { beatToY, timeline, viewport } = roll.projection;
      // The content is moved so that the playhead's beat is at the lane's foot.
      const playhead = beatToY!(timeline!.axisBeat(cursor.getPosition()));
      const says =
        (on && roll.standing.says(on)) ??
        signAt(roll.drawn, x, y - viewport.height + playhead)?.says ??
        null;
      setSaid((was) =>
        says === null
          ? null
          : was?.says === says && was.x === x && was.y === y
            ? was
            : { says, x, y },
      );
    };
    ask.current = () => {
      if (at !== null) at.on = standingAt(at.client);
      askNow();
    };
    const leave = () => {
      at = null;
      askNow();
    };
    const move = (e: PointerEvent) => {
      if (
        isFingerPointer(e.pointerType) ||
        e.buttons !== 0 ||
        onControl(e.target)
      )
        return leave();
      const box = lane.getBoundingClientRect();
      // A drag may be let go outside the lane, which still hears it.
      if (
        e.clientX < box.left ||
        e.clientX > box.right ||
        e.clientY < box.top ||
        e.clientY > box.bottom
      )
        return leave();
      // The lane may be drawn scaled (the mini player).
      const scale = lane.offsetWidth / box.width;
      const client = [e.clientX, e.clientY] as const;
      at = {
        x: (e.clientX - box.left) * scale,
        y: (e.clientY - box.top) * scale,
        client,
        on: standingAt(client),
      };
      askNow();
    };
    lane.addEventListener("pointermove", move);
    // Let go after a drag: the pointer is over what the lane brought there.
    lane.addEventListener("pointerup", move);
    lane.addEventListener("pointerdown", leave);
    lane.addEventListener("pointerleave", leave);
    // The signs move under a still pointer while the song plays.
    const stop = cursor.subscribe(askNow);
    return () => {
      lane.removeEventListener("pointermove", move);
      lane.removeEventListener("pointerup", move);
      lane.removeEventListener("pointerdown", leave);
      lane.removeEventListener("pointerleave", leave);
      stop();
      ask.current = null;
    };
  }, [lane, cursor, marks]);

  // And when they are laid anew (a zoom), or a standing one becomes another (a
  // change of key).
  useEffect(() => ask.current?.(), [roll]);
  const standing = roll?.standing;
  useEffect(() => standing?.subscribe(() => ask.current?.()), [standing]);

  return said === null || moving ? null : <Tip said={said} lane={lane} />;
}

/** Whether a control of the lane (a lyric line, a loop's edge) is pointed at. */
function onControl(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    target.closest('button, a, input, [role="slider"]') !== null
  );
}

/** Px between the tip and the pointer, over it and under it; and the lane's edge. */
const OVER = 16;
const UNDER = 22;
const EDGE = 8;

function Tip({
  said: { says, x, y },
  lane,
}: {
  said: Said;
  lane: HTMLElement;
}) {
  const ref = useRef<HTMLElement>(null);
  // Over the pointer and inside the lane: its size is known once it is drawn.
  useLayoutEffect(() => {
    const el = ref.current!;
    const { offsetWidth: w, offsetHeight: h } = el;
    const left = Math.max(
      EDGE,
      Math.min(x - w / 2, lane.offsetWidth - w - EDGE),
    );
    const top = y - h - OVER < EDGE ? y + UNDER : y - h - OVER;
    el.style.translate = `${left}px ${top}px`;
  }, [says, x, y, lane]);
  return (
    <Placed
      ref={ref}
      x={{ start: 0 }}
      y={{ start: 0 }}
      layer="float"
      decorative
    >
      <Surface level="overlay" className="sonata-roll-tip">
        <ExplanationTip of={says} />
      </Surface>
    </Placed>
  );
}
