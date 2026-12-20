import type { VariantValue } from "@plugins/fields/plugins/variant/core";
import { withoutNodeIds } from "./filter-node-ids";
import { SCHEMAS_KEY } from "./schema-scope";

/**
 * A view's `view` value as the drafts engine compares it (view-core's
 * `ViewModelOptions.canonical`): the filter trees (`filter`, `fold.keep`)
 * without their node ids. A node's id is minted whenever a rule or group is
 * (re)built, so a filter edited back to what it was carries fresh ids — the
 * same view, which must not stay "unsaved". Each schema's own keys
 * (`DataViewBaseProps.schemaKey`, under `schemas`) are compared the same way.
 */
export function canonicalViewValue(view: VariantValue): unknown {
  const schemas = (view as Record<string, unknown>)[SCHEMAS_KEY];
  const canon = withoutFilterIds(view);
  if (schemas === null || typeof schemas !== "object") return canon;
  return {
    ...canon,
    [SCHEMAS_KEY]: Object.fromEntries(
      Object.entries(schemas).map(([key, entry]) => [
        key,
        entry !== null && typeof entry === "object"
          ? withoutFilterIds(entry as VariantValue)
          : entry,
      ]),
    ),
  };
}

function withoutFilterIds(view: VariantValue): Record<string, unknown> {
  const fold = view.fold as { keep?: unknown } | undefined;
  return {
    ...view,
    filter: withoutNodeIds(view.filter),
    fold:
      fold !== null && typeof fold === "object"
        ? {
            ...fold,
            ...(fold.keep !== undefined
              ? { keep: withoutNodeIds(fold.keep) }
              : {}),
          }
        : fold,
  };
}
