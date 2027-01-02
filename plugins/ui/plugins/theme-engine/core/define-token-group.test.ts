import { describe, expect, it } from "bun:test";

import { tokenVarName } from "@plugins/ui/plugins/theme-engine/plugins/token-var-name/core";
import { both, defineTokenGroup, type TokenVarOf } from "./define-token-group";

const group = defineTokenGroup("policy", {
  icon: {
    default: "always",
    values: ["always", "never"] as const,
  },
  gapX: { default: "4px" },
});

describe("defineTokenGroup — enumerated tokens", () => {
  it("types an enumerated token's fragment value as its declared union", () => {
    const ok = group.fragment(both({ icon: "never", gapX: "1rem" }));
    expect(ok.light.icon).toBe("never");
    // @ts-expect-error — "sometimes" is not one of the token's declared values.
    group.fragment(both({ icon: "sometimes" }));
  });

  it("keeps the declared values on the schema, for the customizer and checks", () => {
    expect(group.schema.icon.values).toEqual(["always", "never"]);
    expect("values" in group.schema.gapX).toBe(false);
  });
});

describe("TokenVarOf", () => {
  it("spells each key's var exactly as tokenVarName does", () => {
    const gap: TokenVarOf<typeof group> = "--gap-x";
    expect(tokenVarName("gapX")).toBe(gap);
    // @ts-expect-error — the group declares no `--gap-y`.
    const missing: TokenVarOf<typeof group> = "--gap-y";
    expect(missing as string).toBe("--gap-y");
  });
});

describe("defineTokenGroup — a literal colour declares its dark value", () => {
  it("refuses a literal colour with neither a darkDefault nor a contrastFloor", () => {
    expect(() =>
      // @ts-expect-error — a literal colour must say what it is in dark.
      defineTokenGroup("no-dark", { ink: { default: "oklch(0.5 0.1 240)" } }),
    ).toThrow(/literal colour oklch\(0.5 0.1 240\) in both schemes/);
    // A spelling the type does not read (a named colour) is caught at runtime.
    expect(() =>
      defineTokenGroup("no-dark-named", { ink: { default: "white" } }),
    ).toThrow(/in both schemes/);
  });

  it("accepts a darkDefault, a contrastFloor, a var() and transparent", () => {
    const g = defineTokenGroup("dark-ok", {
      a: { default: "#123456", darkDefault: "#abcdef" },
      b: {
        default: "oklch(0.5 0.1 240)",
        contrastFloor: { role: "mark" },
      },
      c: { default: "var(--primary)" },
      d: { default: "transparent" },
      e: { default: "color-mix(in oklab, var(--x) 10%, transparent)" },
      f: { default: "4px" },
    });
    expect(Object.keys(g.vars)).toHaveLength(6);
  });
});
