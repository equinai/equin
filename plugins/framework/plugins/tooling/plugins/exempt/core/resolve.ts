import { z } from "zod";
import type { ExemptionCoverage, ResolvedExemption } from "./types";

/**
 * Why a manifest path is refused, or null when it is a canonical path inside
 * its plugin. Canonical — not normalized — on purpose: `./x`, `x/`, `a//b`
 * each name a file another spelling also names, and two spellings of one
 * exemption cannot be told apart as duplicates.
 */
export function manifestPathError(path: string): string | null {
  if (path === ".") return null;
  if (path === "") return 'is empty (use "." for the whole plugin)';
  if (path.startsWith("/"))
    return "is absolute — paths are relative to the declaring plugin";
  if (path.includes("\\")) return "uses \\ — separate segments with /";
  if (/[*?[\]{}!]/.test(path)) {
    return "is a glob — name a file, or a directory for its whole subtree";
  }
  if (path.endsWith("/")) return "ends with / — name the directory without it";
  for (const seg of path.split("/")) {
    if (seg === "..") {
      return "escapes the plugin with .. — a plugin can only exempt its own files";
    }
    if (seg === "." || seg === "") {
      return "is not canonical (a ./ or empty segment)";
    }
  }
  return null;
}

const pathSchema = z.string().superRefine((p, ctx) => {
  const err = manifestPathError(p);
  if (err !== null)
    ctx.addIssue({
      code: "custom",
      message: `path "${p}" ${err}`,
    });
});

const base = {
  rule: z.string().min(1),
  paths: z.array(pathSchema).min(1),
  reason: z.string().trim().min(1, "reason is required"),
};

const triedSchema = z.union([
  z
    .object({
      part: z.string().min(1),
      lacks: z
        .string()
        .trim()
        .min(1, "say what the tried part lacks for this shape"),
    })
    .strict(),
  z
    .object({
      part: z.string().min(1),
      fits: z
        .string()
        .regex(
          /^task-\S+$/,
          "a part that fits names the task moving the file onto it (task-…)",
        ),
    })
    .strict(),
]);

const exemptionSchema = z.discriminatedUnion("kind", [
  z.object({ ...base, kind: z.literal("sanctioned") }).strict(),
  z
    .object({
      ...base,
      kind: z.literal("debt"),
      task: z
        .string()
        .trim()
        .min(1, "a debt exemption names the task that removes it"),
    })
    .strict(),
  z
    .object({
      ...base,
      // A local part is a component in a file of its own: a directory entry
      // would exempt everything beside it under the part's name.
      paths: z
        .array(
          pathSchema.refine((p) => /\.[a-z0-9]+$/i.test(p), {
            message:
              "a local part names its file (a path with an extension), never a directory",
          }),
        )
        .min(1),
      kind: z.literal("local-part"),
      part: z.string().trim().min(1, "a local part names its shape"),
      // No flaw: the manifest's type already refuses an empty list and an
      // entry with both or neither of lacks / fits; a manifest is also loaded
      // by a process that never ran tsc on it (lint, checks), so the loader
      // states the same shape rather than trusting it.
      tried: z
        .array(triedSchema)
        .min(
          1,
          "a local part names the shared parts it tried (`tried`), at least one",
        )
        .superRefine((tried, ctx) => {
          const seen = new Set<string>();
          for (const t of tried) {
            if (seen.has(t.part))
              ctx.addIssue({
                code: "custom",
                message: `tried names ${t.part} twice`,
              });
            seen.add(t.part);
          }
        }),
    })
    .strict(),
]);

const manifestSchema = z.array(exemptionSchema);

/** The repo-relative path a plugin-relative manifest path names. */
export function resolveTarget(plugin: string, path: string): string {
  return path === "." ? `plugins/${plugin}` : `plugins/${plugin}/${path}`;
}

/** Repo-relative path of `plugin`'s manifest. */
export function manifestPathOf(plugin: string): string {
  return `plugins/${plugin}/exempt/index.ts`;
}

/**
 * Validate one manifest's default export and resolve every path against its
 * plugin. Throws naming the manifest and each problem: a manifest the system
 * cannot read is not a manifest that exempts nothing.
 */
export function resolveManifest(
  plugin: string,
  value: unknown,
): ResolvedExemption[] {
  const manifest = manifestPathOf(plugin);
  const parsed = manifestSchema.safeParse(value);
  if (!parsed.success) {
    const problems = parsed.error.issues.map(
      (i) => `[${i.path.join(".")}] ${i.message}`,
    );
    throw new Error(
      `${manifest}: invalid exemption manifest:\n  ${problems.join("\n  ")}`,
    );
  }
  return parsed.data.flatMap((e) =>
    e.paths.map((path): ResolvedExemption => {
      const common = {
        rule: e.rule,
        plugin,
        manifest,
        path,
        target: resolveTarget(plugin, path),
        reason: e.reason,
      };
      switch (e.kind) {
        case "debt":
          return { ...common, kind: "debt", task: e.task };
        case "local-part":
          return {
            ...common,
            kind: "local-part",
            part: e.part,
            tried: e.tried,
          };
        case "sanctioned":
          return { ...common, kind: "sanctioned" };
      }
    }),
  );
}

// Deliberately loose (non-strict, no refinements): see readManifestCoverage.
const coverageSchema = z.array(
  z.object({
    rule: z.string(),
    kind: z.string(),
    paths: z.array(z.string()),
  }),
);

/**
 * What a manifest written under ANY schema version covers: each entry's rule,
 * kind and paths, and nothing else it declares. For reading a manifest as it
 * stood at another commit (a ratchet's base side): only these three fields
 * say what is exempt, and every later tightening of the schema (a field made
 * required, a refinement added) is about what an entry must say, not what it
 * covers — so it is never applied to a commit that predates it. Extra fields
 * are ignored; a value missing the three still throws, since then the
 * coverage itself is unreadable.
 */
export function readManifestCoverage(
  plugin: string,
  value: unknown,
): ExemptionCoverage[] {
  const manifest = manifestPathOf(plugin);
  const parsed = coverageSchema.safeParse(value);
  if (!parsed.success) {
    const problems = parsed.error.issues.map(
      (i) => `[${i.path.join(".")}] ${i.message}`,
    );
    throw new Error(
      `${manifest}: unreadable exemption coverage:\n  ${problems.join("\n  ")}`,
    );
  }
  return parsed.data.flatMap((e) =>
    e.paths.map((path): ExemptionCoverage => ({
      rule: e.rule,
      kind: e.kind,
      plugin,
      manifest,
      path,
      target: resolveTarget(plugin, path),
    })),
  );
}

/** Whether exemption target `target` covers the repo-relative `path`. */
export function covers(target: string, path: string): boolean {
  return path === target || path.startsWith(`${target}/`);
}
