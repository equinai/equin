import { afterAll, describe, expect, test } from "vitest";
import { renderWithTransport } from "@plugins/primitives/plugins/networking/web/testing";
import {
  tokenExtension,
  type InlineTokenNodeRef,
} from "@plugins/primitives/plugins/text-editor/plugins/token-extension/core";
import {
  registerTokenFamilySource,
  type TokenFamily,
} from "@plugins/primitives/plugins/text-editor/plugins/token-extension/web";
import { MarkdownRenderer } from "../internal/markdown-renderer";

// Families as the registry holds them. The node is a stub: a read surface
// asks a family's node for nothing but `fieldsOf`.
const node = {
  fieldsOf: (m: RegExpExecArray) => ({ text: m[0] }),
} as unknown as InlineTokenNodeRef;

function family(
  id: string,
  pattern: RegExp,
  opts: { spansLines?: boolean; layout?: "inline" | "block" } = {},
): TokenFamily {
  return {
    extension: tokenExtension({
      id,
      pattern,
      node,
      spansLines: opts.spansLines,
    }),
    read: {
      kind: "token",
      layout: opts.layout ?? "inline",
      render: (_m, token) => (
        <b data-chip={id}>{token.length > 20 ? id : token}</b>
      ),
    },
  };
}

const families: TokenFamily[] = [
  family("ctx", /<ctx(?:\s+[\w-]+="[^"]*")*\s*>[\s\S]*?<\/ctx>/),
  family("task", /task-\d+_\w+/),
  family("paste", /<pasted>\n([\s\S]*?)\n<\/pasted>/, {
    spansLines: true,
    layout: "block",
  }),
  {
    extension: tokenExtension({ id: "mark", pattern: /<mk>/, node }),
    read: { kind: "markup", reason: "test" },
  },
];
const unregister = registerTokenFamilySource(
  () => families,
  () => () => {},
);
afterAll(unregister);

function md(
  source: string,
  props: { breaks?: boolean; sourceOffset?: number; untrusted?: boolean } = {},
) {
  return renderWithTransport(
    <MarkdownRenderer {...props}>{source}</MarkdownRenderer>,
  ).container;
}

const CTX = `<ctx url="http://x" path="a > b"><hint>The user pointed.</hint><picked>div — Inbox · 1</picked></ctx>`;

describe("<Markdown> claims registered tokens before parsing", () => {
  test("an HTML-shaped token inside a paragraph is one token", () => {
    const el = md(`Keep track of ${CTX} please.`);
    const chips = el.querySelectorAll("[data-chip]");
    expect(chips).toHaveLength(1);
    expect(chips[0]!.getAttribute("data-chip")).toBe("ctx");
    expect(el.textContent).toBe("Keep track of ctx please.");
  });

  test("an HTML-shaped token on a line of its own is not an HTML block", () => {
    const el = md(`Keep track.\n\n${CTX}\n\nmore`);
    expect(el.querySelectorAll("[data-chip='ctx']")).toHaveLength(1);
    expect(el.textContent).not.toContain("<hint>");
  });

  test("markdown syntax inside a token is not read", () => {
    const el = md("see task-12_my_id and **task-3_b**");
    const chips = [...el.querySelectorAll("[data-chip='task']")];
    expect(chips.map((c) => c.textContent)).toEqual([
      "task-12_my_id",
      "task-3_b",
    ]);
    expect(el.querySelector("em")).toBeNull();
    expect(el.querySelector("strong [data-chip]")).not.toBeNull();
  });

  test("a token in code, a code block or a link stays its characters", () => {
    const el = md("`task-1_a` and [task-2_b](http://x)\n\n```\ntask-3_c\n```");
    expect(el.querySelector("[data-chip]")).toBeNull();
    expect(el.querySelector("code")!.textContent).toBe("task-1_a");
    expect(el.querySelector("a")!.textContent).toBe("task-2_b");
    expect(el.textContent).toContain("task-3_c");
  });

  test("a spanning block token with blank lines is one block, out of the paragraph", () => {
    const el = md(
      "see this: <pasted>\nline one\n\nline three\n</pasted>\nafter",
    );
    const chips = el.querySelectorAll("[data-chip='paste']");
    expect(chips).toHaveLength(1);
    expect(chips[0]!.closest("p")).toBeNull();
    expect(el.querySelectorAll("p")).toHaveLength(2);
  });

  test("a markup family is left to the text around it", () => {
    const el = md("a <mk> b");
    expect(el.querySelector("[data-chip]")).toBeNull();
  });

  test("a stranger's text claims nothing", () => {
    const el = md("see task-1_a", { untrusted: true });
    expect(el.querySelector("[data-chip]")).toBeNull();
    expect(el.textContent).toBe("see task-1_a");
  });

  test("a token copies as its characters", () => {
    const el = md("see task-1_a");
    const host = el.querySelector("[data-chip]")!.parentElement!.parentElement!;
    expect(host.outerHTML).toContain("task-1_a");
  });

  test("a block token's text selects and copies as text, not as one unit", () => {
    const el = md("see <pasted>\nx\n</pasted> and task-1_a");
    expect(
      el.querySelector("[data-chip='paste']")!.closest("[data-copy-text]"),
    ).toBeNull();
    expect(
      el.querySelector("[data-chip='task']")!.closest("[data-copy-text]"),
    ).not.toBeNull();
  });
});

describe("breaks", () => {
  test("keeps the lines a person typed", () => {
    expect(md("one\ntwo").querySelectorAll("br")).toHaveLength(0);
    expect(
      md("one\ntwo", { breaks: true }).querySelectorAll("br"),
    ).toHaveLength(1);
  });

  test("keeps the lines of an HTML block a person typed", () => {
    const source =
      "I expect:\n\n<DataView>\n  <Bundle> # custom\n    <thread />\n  </Bundle>\n</DataView>\n\nok?";
    const el = md(source, { breaks: true });
    expect(el.querySelectorAll("br")).toHaveLength(4);
    expect(el.querySelectorAll("p")).toHaveLength(3);
    expect(el.textContent).toContain("<DataView>");
    expect(el.textContent).toContain("<thread />");
    // Without `breaks` (an agent's reply), markdown's own reading stands.
    expect(md(source).querySelectorAll("br")).toHaveLength(0);
  });

  test("inline HTML in a paragraph keeps its lines", () => {
    const el = md("see:\n<Bundle>\nhere", { breaks: true });
    expect(el.querySelectorAll("br")).toHaveLength(2);
  });
});

describe("sourceOffset", () => {
  test("stamps each prose run with its offset in the source", () => {
    const source = "hello **world** see task-1_a end";
    const el = md(source, { sourceOffset: 10 });
    const runs = [...el.querySelectorAll("span[data-vstart]")].filter(
      (s) => !s.querySelector("[data-chip]"),
    );
    for (const run of runs) {
      const at = Number(run.getAttribute("data-vstart")) - 10;
      expect(source.slice(at, at + run.textContent!.length)).toBe(
        run.textContent,
      );
    }
    expect(runs.length).toBeGreaterThanOrEqual(3);
  });
});

describe("review cases", () => {
  test.each([
    ["a quote's later line", "> quoted\n> see task-12_a x"],
    ["a list item's continuation", "- a\n  see task-12_a x"],
    ["a line after trailing spaces", "line one \n   two task-12_a x"],
  ])("offsets are found in the source: %s", (_label, source) => {
    const el = md(source, { sourceOffset: 0, breaks: true });
    for (const run of el.querySelectorAll("[data-vstart]")) {
      const at = Number(run.getAttribute("data-vstart"));
      const text = run.getAttribute("data-copy-text") ?? run.textContent!;
      expect(source.slice(at, at + text.length)).toBe(text);
    }
    expect(
      el.querySelector("[data-family='task'][data-vstart]"),
    ).not.toBeNull();
  });

  test("an entity's run carries no offset rather than a wrong one", () => {
    const source = "a &amp; b task-12_a c";
    const el = md(source, { sourceOffset: 0 });
    for (const run of el.querySelectorAll("span[data-vstart]")) {
      const at = Number(run.getAttribute("data-vstart"));
      const text = run.getAttribute("data-copy-text") ?? run.textContent!;
      expect(source.slice(at, at + text.length)).toBe(text);
    }
  });

  test("a token right after a bare URL is not swallowed by its autolink", () => {
    const el = md("see https://example.com/task-12_a now");
    expect(el.querySelectorAll("[data-chip='task']")).toHaveLength(1);
    expect(el.querySelector("a")!.getAttribute("href")).toBe(
      "https://example.com/",
    );
  });

  test("a block token inside emphasis or a heading is lifted out of it", () => {
    for (const source of [
      "*see <pasted>\nx\n</pasted> now*",
      "# head <pasted>\nx\n</pasted> tail",
    ]) {
      const el = md(source);
      const block = el.querySelector("[data-chip='paste']")!;
      expect(block.closest("p, h1, em")).toBeNull();
    }
  });

  test("a reference label holding a token still resolves", () => {
    const el = md("[ref task-12_a]\n\n[ref task-12_a]: http://x");
    expect(el.querySelector("a")?.getAttribute("href")).toBe("http://x");
  });
});
