import { useMemo } from "react";
import { useConfig } from "@plugins/config_v2/web";
import { flagValue } from "@plugins/fields/plugins/dynamic-flags/plugins/config/core";
import type { DynamicFlagOption } from "@plugins/fields/plugins/dynamic-flags/plugins/config/web";
import {
  mapResource,
  type ResourceResult,
} from "@plugins/network/plugins/live/plugins/live-state/web";
import { useSlotOrder } from "@plugins/primitives/plugins/slot-render/web";
import { rollMarksConfig } from "../shared/config";
import { SonataRoll, type RollMarkContribution } from "./slots";

export interface RollMark extends RollMarkContribution {
  /** Its own switch, whatever the master switch says. */
  readonly on: boolean;
}

/** Every mark in the slot's order, with its switch. */
export function useRollMarks(): ResourceResult<readonly RollMark[]> {
  const marks = useSlotOrder(SonataRoll.Mark);
  const { marks: flags } = useConfig(rollMarksConfig);
  return useMemo(
    () =>
      mapResource(marks, (list) =>
        list.map((m) => ({ ...m, on: flagValue(flags, m.id, m.defaultOn) })),
      ),
    [marks, flags],
  );
}

const NONE: readonly RollMark[] = [];

/** The marks in force: none while the master switch is off or they load. */
export function useMarksInForce(): readonly RollMark[] {
  const marks = useRollMarks();
  const { marksOn } = useConfig(rollMarksConfig);
  return useMemo(
    () =>
      marksOn && marks.status === "ready"
        ? marks.data.filter((m) => m.on)
        : NONE,
    [marks, marksOn],
  );
}

/** The marks as the options of the config's switches. */
export function useRollMarkOptions(): readonly DynamicFlagOption[] {
  const marks = SonataRoll.Mark.useContributions();
  return useMemo(
    () =>
      marks.map((m) => ({
        value: m.id,
        label: m.label,
        defaultOn: m.defaultOn,
      })),
    [marks],
  );
}
