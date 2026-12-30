import { z } from "zod";
import { nullable } from "@plugins/fields/core";
import { boolField } from "@plugins/fields/plugins/bool/plugins/config/core";
import { durationField } from "@plugins/fields/plugins/duration/plugins/config/core";
import { jsonField } from "@plugins/fields/plugins/json/plugins/config/core";
import {
  enumTextField,
  textField,
} from "@plugins/fields/plugins/text/plugins/config/core";
import {
  rowKind,
  type ClientFieldsOwnerRow,
} from "@plugins/network/plugins/live/core";
import { wholeList } from "@plugins/packages/plugins/list-bound/core";
import { symbol, type IconRef } from "@plugins/ui/plugins/icons/core";

/**
 * The panel's groups, in the order they are drawn: the one line every push
 * stands in, the work agents and people asked for, by kind, and what equin runs
 * by itself. One with no rows is not drawn.
 */
export const ACTIVITY_GROUPS = [
  "push",
  "build",
  "check",
  "test",
  "browser",
  "other",
  "background",
] as const;
export type ActivityGroup = (typeof ACTIVITY_GROUPS)[number];

/** Each group's mark, which the sidebar chip shows for its ops too. */
export const GROUP_ICONS = {
  push: symbol("arrow-upward"),
  build: symbol("deployed-code"),
  check: symbol("check"),
  test: symbol("science"),
  browser: symbol("web-asset"),
  other: symbol("terminal"),
} as const satisfies Record<Exclude<ActivityGroup, "background">, IconRef>;

/** Whether the activity is getting work done or standing in a line. */
export const ACTIVITY_STATES = ["running", "waiting"] as const;
export type ActivityState = (typeof ACTIVITY_STATES)[number];

/**
 * How a stretch of time is drawn, in a bar and beside a step:
 *
 * - `done`: behind it;
 * - `running`: work, of an activity that runs;
 * - `slow`: work far past its usual time;
 * - `waiting`: standing in a line;
 * - `upcoming`: not reached.
 */
export const TIME_TONES = [
  "done",
  "running",
  "slow",
  "waiting",
  "upcoming",
] as const;
export type TimeTone = (typeof TIME_TONES)[number];

/** A stretch of a bar: as long as it took. */
export const BarPieceSchema = z.object({
  tone: z.enum(TIME_TONES),
  ms: z.number(),
});
export type BarPiece = z.infer<typeof BarPieceSchema>;

const BarSchema = z.object({
  pieces: wholeList(BarPieceSchema, {
    reason: "work, a wait and work: three at most",
  }),
  /** Its length: its share, 0–1, of the scale every row is on. */
  share: z.number(),
});

/**
 * One step of an activity: a phase of the op, or the wait and the run of one
 * without phases. A tooltip lists them.
 */
export const StepSchema = z.object({
  id: z.string(),
  label: z.string(),
  tone: z.enum(TIME_TONES),
  when: z.enum(["past", "current", "upcoming"]),
  /** The time spent in it; `null` when there is none to tell. */
  ms: z.number().nullable(),
  /** The op went past it without going through it. */
  skipped: z.boolean(),
  /** What it usually takes, for one not over; `null` when not known. */
  usualMs: z.number().nullable(),
  /** One under way: how far it got, what it runs, or what it waits for. */
  detail: z.string().nullable(),
});
export type Step = z.infer<typeof StepSchema>;

/**
 * One activity as a row of the panel: an in-flight op, or a background job
 * running now. A row kind (a collection with no server): the rows are assembled
 * in the browser from two live reads, the usual durations and a ticking clock.
 */
export const activityRow = rowKind("op-status.activity-row", {
  fields: {
    title: textField({ label: "Activity", primary: true }),
    /** Everything since it was asked for, waits included: the bar's length. */
    total: durationField({ label: "Since asked for" }),
    /** Where one that runs is: "checks 29/41"; `null` when nothing says, or it waits. */
    step: nullable(textField({ label: "Step" })),
    /** The waits behind one that runs; `null` when it had none, or waits now. */
    waited: nullable(durationField({ label: "Waited" })),
    state: enumTextField(ACTIVITY_STATES, {
      label: "State",
      options: {
        running: { label: "Running" },
        waiting: { label: "Waiting" },
      },
    }),
    /** How long it has done what it does now: worked, or waited. */
    elapsed: durationField({ label: "Time" }),
    section: enumTextField(ACTIVITY_GROUPS, {
      label: "Group",
      options: {
        push: { label: "Pushes", icon: GROUP_ICONS.push },
        build: { label: "Builds", icon: GROUP_ICONS.build },
        check: { label: "Checks", icon: GROUP_ICONS.check },
        test: { label: "Tests", icon: GROUP_ICONS.test },
        browser: { label: "Browser runs", icon: GROUP_ICONS.browser },
        other: { label: "Other", icon: GROUP_ICONS.other },
        // No icon: it is headed by a line, not by a mark beside its first row.
        background: { label: "In the background" },
      },
    }),
  },
  carry: {
    fields: {
      id: textField(),
      /** Its time as a bar; `null` for the background, which has none. */
      bar: jsonField({ schema: BarSchema.nullable() }),
      /** The current phase is far past its usual time. */
      slow: boolField(),
      /** The op of the conversation the panel sits in. */
      isSelf: boolField(),
      /** Its tooltip: where it is, and where its time went. */
      steps: jsonField({
        schema: wholeList(StepSchema, {
          reason: "one per phase of the op — a closed table of a few",
        }),
      }),
      /** When it should be over ("About 2 min left"); `null` when not known. */
      estimate: nullable(textField()),
      /** How long the machine slept since it was asked for: in none of the times. */
      asleep: durationField(),
      /** The op the row opens; `null` for a background job, which has none. */
      opId: nullable(textField()),
      conversationId: nullable(textField()),
    },
  },
  id: "id",
});

/** One activity, as every part of the panel reads it. */
export type ActivityRow = ClientFieldsOwnerRow<typeof activityRow>;
