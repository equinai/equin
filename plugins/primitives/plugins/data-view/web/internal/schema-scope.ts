import type { VariantValue } from "@plugins/fields/plugins/variant/core";
import { withoutNodeIds } from "./filter-node-ids";

/**
 * The keys of a view's config row that name the surface's FIELDS — its sort,
 * filter, grouping, fold and Properties list. Under a `schemaKey`
 * (`DataViewBaseProps.schemaKey`: the surface's fields depend on the record it
 * is opened on) a write to one of them is kept for that key alone, under
 * {@link SCHEMAS_KEY}; every other key of the row (type, name, the view
 * type's options) stays shared.
 */
export const SCHEMA_BOUND_KEYS = [
  "sort",
  "filter",
  "groupBy",
  "fold",
  "properties",
] as const;

type SchemaBoundKey = (typeof SCHEMA_BOUND_KEYS)[number];

/**
 * The row key holding each schema's overrides:
 * `{ [schemaKey]: { sort?, filter?, groupBy?, fold?, properties? } }`. An
 * override is ONE key the schema changed from the row's own: a value, or
 * `null` — cleared on this schema while the row has one. A key the schema
 * never changed (or changed back) is absent, so the row's own value — the
 * view's authored default — keeps reaching it.
 */
export const SCHEMAS_KEY = "schemas";

type Raw = Record<string, unknown>;

function isObject(v: unknown): v is Raw {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function schemasOf(view: VariantValue | undefined): Raw {
  const raw = (view as Raw | undefined)?.[SCHEMAS_KEY];
  return isObject(raw) ? raw : {};
}

function overridesOf(view: VariantValue | undefined, schemaKey: string): Raw {
  const own = schemasOf(view)[schemaKey];
  return isObject(own) ? own : {};
}

const projections = new Map<string, WeakMap<object, VariantValue>>();

/**
 * The view as the surface opened on `schemaKey` reads it: the row with that
 * schema's overrides applied (a `null` one removes the key). No key, or a
 * schema with no override → the row itself.
 *
 * Identity-stable: one projection per (row object, key), so a getter
 * memoised on what this returns recomputes only when the row changes.
 */
export function viewForSchema(
  view: VariantValue | undefined,
  schemaKey: string | undefined,
): VariantValue | undefined {
  if (schemaKey === undefined || view === undefined) return view;
  const overrides = overridesOf(view, schemaKey);
  const keys = SCHEMA_BOUND_KEYS.filter((k) => k in overrides);
  if (keys.length === 0) return view;
  let cache = projections.get(schemaKey);
  if (cache === undefined) {
    cache = new WeakMap();
    projections.set(schemaKey, cache);
  }
  const hit = cache.get(view);
  if (hit !== undefined) return hit;
  const next: Raw = { ...(view as Raw) };
  for (const key of keys) {
    if (overrides[key] === null) delete next[key];
    else next[key] = overrides[key];
  }
  const projected = next as unknown as VariantValue;
  cache.set(view, projected);
  return projected;
}

/** A field-bound value in one spelling: object keys sorted, filter-node ids
 *  dropped (`canonicalViewValue`'s rule), absent and `null` alike. */
function boundJson(key: SchemaBoundKey, value: unknown): string {
  let v: unknown = value ?? null;
  if (key === "filter") v = withoutNodeIds(v);
  if (key === "fold" && isObject(v) && v.keep !== undefined) {
    v = { ...v, keep: withoutNodeIds(v.keep) };
  }
  return JSON.stringify(v, (_k, x: unknown) =>
    isObject(x)
      ? Object.fromEntries(
          Object.keys(x)
            .sort()
            .map((k) => [k, x[k]]),
        )
      : x,
  );
}

/**
 * The write of `patch` (field-bound keys only; `undefined` = cleared) for the
 * surface opened on `schemaKey`, as a function of the LATEST row (view-core's
 * `ViewWrite`), so two writes in one tick compose. Each key becomes an
 * override of that schema — dropped when it equals the row's own value, so a
 * schema edited back to the view's default holds nothing (and a drafted view
 * edited back is clean again). Every other schema's overrides and every
 * other key of the row stay.
 */
export function schemaWrite(
  schemaKey: string,
  patch: Readonly<Raw>,
): (prev: VariantValue) => VariantValue {
  for (const key of Object.keys(patch)) {
    if (!(SCHEMA_BOUND_KEYS as readonly string[]).includes(key)) {
      throw new Error(
        `schemaWrite: "${key}" is not a field-bound view key (${SCHEMA_BOUND_KEYS.join(", ")})`,
      );
    }
  }
  return (prev) => {
    const own = prev as Raw;
    const overrides: Raw = { ...overridesOf(prev, schemaKey) };
    for (const key of SCHEMA_BOUND_KEYS) {
      if (!(key in patch)) continue;
      const value = patch[key];
      if (boundJson(key, value) === boundJson(key, own[key])) {
        delete overrides[key];
      } else {
        overrides[key] = value === undefined ? null : value;
      }
    }
    const schemas: Raw = { ...schemasOf(prev) };
    if (Object.keys(overrides).length > 0) schemas[schemaKey] = overrides;
    else delete schemas[schemaKey];
    return {
      ...own,
      [SCHEMAS_KEY]: Object.keys(schemas).length > 0 ? schemas : undefined,
    } as unknown as VariantValue;
  };
}
