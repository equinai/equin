import { z } from "zod";
import { sql, type SQL } from "drizzle-orm";
import { HookpadModeSchema } from "@plugins/integrations/plugins/hooktheory/core";
import { defineSourceSet } from "@plugins/packages/plugins/source-digest/core";
import { ChordTokenSchema, type LoopShapeId } from "../../core";
import { _chordLoopWindows } from "./tables";

// The whole index folded to its distinct chord sets: the query and its row,
// in a small module of its own because its code is part of the stamp of what
// is built from it and kept (`tokenSetsCode`; the curriculum's chord catalog).

/** The code that says what a token set is: stamp anything stored that was built from `countTokenSets` with it. */
export const tokenSetsCode = defineSourceSet(
  "the song index's token sets: the query and its row",
);
tokenSetsCode.include(import.meta);

const w = _chordLoopWindows;

export const TokenSetCountRowSchema = z.object({
  mode: HookpadModeSchema,
  tokens: z.array(ChordTokenSchema),
  windows: z.number().int().min(1),
});

/** The query behind `countTokenSets`, built apart so a database test can run it. */
export function tokenSetsQuery(args: { shape: LoopShapeId }): SQL {
  return sql`
    SELECT ${w.keyMode} AS mode, ${w.chordTokens} AS tokens, count(*)::int AS windows
    FROM ${w}
    WHERE ${w.shape} = ${args.shape}
    GROUP BY 1, 2
  `;
}
