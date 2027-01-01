import { useMemo } from "react";
import { useConfig } from "@plugins/config_v2/web";
import type { DynamicFlagOption } from "@plugins/fields/plugins/dynamic-flags/plugins/config/web";
import { flagValue } from "@plugins/fields/plugins/dynamic-flags/plugins/config/core";
import {
  mapResource,
  type ResourceResult,
} from "@plugins/network/plugins/live/plugins/live-state/web";
import { useSlotOrder } from "@plugins/primitives/plugins/slot-render/web";
import { notationConfig, type SheetLayout } from "../shared/config";
import { SonataSheet, type SheetAidContribution } from "./slots";

export interface SheetAid extends SheetAidContribution {
  /** Its own switch. */
  readonly on: boolean;
}

/** Every aid in the slot's order, with its switch. */
export function useSheetAids(): ResourceResult<readonly SheetAid[]> {
  const aids = useSlotOrder(SonataSheet.Aid);
  const { aids: flags } = useConfig(notationConfig);
  return useMemo(
    () =>
      mapResource(aids, (list) =>
        list.map((a) => ({ ...a, on: flagValue(flags, a.id, a.defaultOn) })),
      ),
    [aids, flags],
  );
}

/** What an aid is called in `layout`. */
export function aidLabel(
  aid: Pick<SheetAidContribution, "label">,
  layout: SheetLayout,
): string {
  return typeof aid.label === "string" ? aid.label : aid.label[layout];
}

/** The aids as the options of the config's switches. */
export function useSheetAidOptions(): readonly DynamicFlagOption[] {
  const aids = SonataSheet.Aid.useContributions();
  return useMemo(
    () =>
      aids.map((a) => ({
        value: a.id,
        label: aidLabel(a, "scroll"),
        defaultOn: a.defaultOn,
      })),
    [aids],
  );
}
