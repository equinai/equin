import { useLive } from "@plugins/network/plugins/live/web";
import { prototypeMeta } from "@plugins/apps/plugins/prototypes/plugins/files/core";

/**
 * A prototype pane's tab/document title: the prototype's own `<title>`, or
 * undefined while it loads or there is no such folder (the pane's
 * fallback is then the id).
 */
export function usePrototypeTitle({
  name,
}: {
  name: string;
}): string | undefined {
  const result = useLive(prototypeMeta, { name });
  switch (result.status) {
    case "loading":
    case "error":
      return undefined;
    case "ready":
      break;
  }
  return result.data.kind === "found" ? result.data.value.title : undefined;
}
