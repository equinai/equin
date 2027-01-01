export interface Definition {
  /** The defining plugin's folder, repo-relative. */
  plugin: string;
  name: string;
  /** `path:line`, for the message. */
  at: string;
}

/** The plugin folder a runtime file belongs to; null for a script or a test, whose permission no page could show. */
export function definingPlugin(path: string): string | null {
  if (/\.test\.tsx?$|\/__tests__\//.test(path)) return null;
  return (
    /^(plugins\/.+?)\/(?:core|shared|web|server|central|machine)\//.exec(
      path,
    )?.[1] ?? null
  );
}

/** The exported name a definition line gives its permission; null when it gives none. */
export function definedPermission(line: string): string | null {
  return (
    /^export const (\w+) = defineOAuthPermission\(/.exec(line.trim())?.[1] ??
    null
  );
}

/** The definitions `barrel` (the plugin's `web/index.ts`, null when it has none) does not contribute. */
export function uncontributed(
  definitions: readonly Definition[],
  barrel: string | null,
): Definition[] {
  const contributed = new Set(
    [
      ...(barrel ?? "").matchAll(
        /\bAuth\.Permission\(\{\s*permission:\s*(\w+)/g,
      ),
    ].map((m) => m[1]),
  );
  return definitions.filter((d) => !contributed.has(d.name));
}
