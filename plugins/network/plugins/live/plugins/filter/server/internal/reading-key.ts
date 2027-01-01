import { sql, type SQL } from "drizzle-orm";
import {
  READING_ASTRAL_SIGNS,
  READING_DROPPED_MARKS,
  READING_FOLD_COLLATION,
  READING_RESPELLED,
  READING_SIGNS,
  type FilterDomainId,
} from "@plugins/network/plugins/live/plugins/filter/core";
import { renderOpSql } from "./render";

const quoted = (s: string) => `'${s.replaceAll("'", "''")}'`;

const READ_AS = (() => {
  const [low, high] = READING_ASTRAL_SIGNS;
  return {
    fold: sql.raw(`COLLATE "${READING_FOLD_COLLATION}"`),
    marks: sql.raw(quoted(`[${READING_DROPPED_MARKS}]`)),
    signs: sql.raw(
      quoted(
        `[${READING_SIGNS}\\U${low.padStart(8, "0")}-\\U${high.padStart(8, "0")}]`,
      ),
    ),
  };
})();

/**
 * The reading-order key of a text expression, in SQL — what `readingKey`
 * (`core/internal/reading-order.ts`, where the steps and their rationale
 * live) answers in memory. ASCII text is only lowercased.
 * Immutable (every function in it is), so an expression index can hold it.
 */
export function readingKeySql(target: SQL): SQL {
  const { fold, marks, signs } = READ_AS;
  const plain = sql`lower(${target} ${fold})`;
  const bare = sql`lower(regexp_replace(normalize(${target}, NFD), ${marks}, '', 'g') ${fold})`;
  const spelled = READING_RESPELLED.reduce(
    (text, [from, to]) =>
      sql`replace(${text}, ${sql.raw(quoted(from))}, ${sql.raw(quoted(to))})`,
    bare,
  );
  // ASCII ⇔ one byte per character in UTF-8: cheaper than a regex test.
  return sql`(CASE WHEN octet_length(${target}) = length(${target}) THEN ${plain} ELSE regexp_replace(${spelled}, ${signs}, '/', 'g') END)`;
}

/**
 * What a TEXT value sorts by among a grouping's values: its reading-order key,
 * NULL for an empty one (`isEmpty`: NULL, or blank), which `NULLS LAST` keeps
 * at the end in both directions.
 */
export function groupValueKeySql(target: SQL): SQL {
  return sql`CASE WHEN ${renderOpSql("isEmpty", "text", target, undefined)} THEN NULL ELSE ${readingKeySql(target)} END`;
}

/**
 * The ORDER BY of a hand-written grouping over `target` (grouped by, and
 * selected FIRST; a total it asks for, selected THIRD, after the count): the
 * live grouping query's `order`, equal numbers by value, NULL last — what
 * `compareGroups` answers in memory. The key is computed once per group, of
 * its `min` (every row of a group holds the same value): `target` may hold
 * bound parameters, which Postgres would not match to the GROUP BY's own copy.
 */
export function groupOrderSql(
  target: SQL,
  domain: FilterDomainId,
  [measure, direction]: readonly ["count" | "sum" | "value", "asc" | "desc"],
): SQL {
  const dir = sql.raw(direction === "desc" ? "DESC" : "ASC");
  const valueDir = measure === "value" ? dir : sql.raw("ASC");
  const byValue =
    domain === "text"
      ? sql`${groupValueKeySql(sql`min(${target})`)} ${valueDir} NULLS LAST, 1 ${valueDir} NULLS LAST`
      : sql`1 ${valueDir} NULLS LAST`;
  if (measure === "value") return byValue;
  return sql`${measure === "sum" ? sql`3` : sql`count(*)`} ${dir}, ${byValue}`;
}
