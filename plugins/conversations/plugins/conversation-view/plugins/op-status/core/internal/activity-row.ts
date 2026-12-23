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
  "other",
  "background",
] as const;
export type ActivityGroup = (typeof ACTIVITY_GROUPS)[number];

/** Whether the activity is getting work done or standing in a line. */
export const ACTIVITY_STATES = ["running", "waiting"] as const;
export type ActivityState = (typeof ACTIVITY_STATES)[number];

/**
 * How one segment of the progress mark is drawn:
 *
 * - `done`: behind it;
 * - `running`: under way now (`share` set: that part of it is done);
 * - `slow`: under way, and far past its usual time;
 * - `waiting`: standing in a line — hollow, never a colour;
 * - `upcoming`: not reached.
 */
export const SEGMENT_TONES = [
  "done",
  "running",
  "slow",
  "waiting",
  "upcoming",
] as const;

export const SegmentSchema = z.object({
  tone: z.enum(SEGMENT_TONES),
  /** The done share, 0–1, of a counted run; `null` when nothing is counted. */
  share: z.number().nullable(),
});
export type Segment = z.infer<typeof SegmentSchema>;

/**
 * One step of an activity: a phase of the op, or the wait and the run of one
 * without phases. The folded head draws the own op's under its segments, a
 * row's tooltip lists the row's.
 */
export const StepSchema = z.object({
  id: z.string(),
  label: z.string(),
  segment: SegmentSchema,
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
    state: enumTextField(ACTIVITY_STATES, {
      label: "Progress",
      options: {
        running: { label: "Running" },
        waiting: { label: "Waiting" },
      },
    }),
    status: textField({ label: "Status" }),
    /** Everything since it was asked for, waits included. */
    elapsed: durationField({ label: "Time" }),
    section: enumTextField(ACTIVITY_GROUPS, {
      label: "Group",
      options: {
        push: { label: "Push queue" },
        build: { label: "Builds" },
        check: { label: "Checks" },
        test: { label: "Tests" },
        other: { label: "Other" },
        background: { label: "Background" },
      },
    }),
  },
  carry: {
    fields: {
      id: textField(),
      segments: jsonField({
        schema: wholeList(SegmentSchema, {
          reason: "one per phase of the op — a closed table of a few",
        }),
      }),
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
