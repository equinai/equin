import type { FieldsRecord } from "@plugins/fields/core";
import { dateField } from "@plugins/fields/plugins/date/plugins/config/core";
import { durationField } from "@plugins/fields/plugins/duration/plugins/config/core";
import { intField } from "@plugins/fields/plugins/int/plugins/config/core";
import {
  enumTextField,
  textField,
} from "@plugins/fields/plugins/text/plugins/config/core";
import { idKindField } from "@plugins/ids/core";
import { entityRef } from "@plugins/infra/plugins/entities/core";
import { pianoSessionIdKind } from "./id-kind";
import { END_REASONS } from "./sidecar";

export const pianoSessionFields = {
  id: idKindField(pianoSessionIdKind),
  startedAt: dateField({ label: "Played" }),
  endedAt: dateField(),
  durationMs: durationField({ label: "Length" }),
  noteCount: intField({ label: "Notes" }),
  pedalChanges: intField({ label: "Pedal changes" }),
  source: textField({ label: "Piano" }),
  endReason: enumTextField(END_REASONS, { label: "Ended by" }),
  pitchLow: intField(),
  pitchHigh: intField(),
  /** The `.mid`, as an absolute path on this computer. */
  path: textField(),
} satisfies FieldsRecord;

export const pianoSessionsEntityRef = entityRef(
  "sonata_piano_sessions",
  pianoSessionFields,
);
