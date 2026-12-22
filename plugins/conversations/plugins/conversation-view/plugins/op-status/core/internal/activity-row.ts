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
 * The panel's three groups, in the order they are drawn: the one line every
 * push stands in, the work agents and people asked for, and what equin runs by
 * itself.
 */
export const ACTIVITY_GROUPS = ["push", "work", "background"] as const;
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

/** One stretch of the activity's time, as the row's tooltip lists it. */
export const TimeSpentSchema = z.object({
  label: z.string(),
  ms: z.number(),
});
export type TimeSpent = z.infer<typeof TimeSpentSchema>;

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
        work: { label: "Builds, checks and tests" },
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
      /** What it is doing or waiting for, in a sentence: the tooltip's first line. */
      reason: textField(),
      spent: jsonField({
        schema: wholeList(TimeSpentSchema, {
          reason: "one per phase the op went through — a closed table of a few",
        }),
      }),
      /** The op the row opens; `null` for a background job, which has none. */
      opId: nullable(textField()),
      conversationId: nullable(textField()),
    },
  },
  id: "id",
});

/** One activity, as every part of the panel reads it. */
export type ActivityRow = ClientFieldsOwnerRow<typeof activityRow>;
