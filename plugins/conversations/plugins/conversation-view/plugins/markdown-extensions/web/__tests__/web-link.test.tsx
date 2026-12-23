import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import {
  createPluginRegistry,
  PluginProvider,
} from "@plugins/framework/plugins/web-sdk/core";
import { asPluginId } from "@plugins/framework/plugins/plugin-id/core";
import {
  Markdown,
  MarkdownEnhancerSlot,
} from "@plugins/primitives/plugins/markdown/web";
import { loadLazyComponents } from "@plugins/primitives/plugins/lazy-component/web/testing";
import { FileLinksEnhancer } from "../internal/file-links-enhancer";
import { MarkdownExtensions, type WebLinkProps } from "../slots";

beforeAll(loadLazyComponents);
afterEach(() => cleanup());

/** Stands in for the Browser's side-pane link. */
function PaneLink({ href, children }: WebLinkProps) {
  return (
    <button type="button" data-pane-href={href}>
      {children}
    </button>
  );
}

function Plugins({ children }: { children: ReactNode }) {
  const registry = createPluginRegistry();
  registry.append([
    {
      id: asPluginId("conversations/conversation-view/markdown-extensions"),
      description: "test",
      slots: MarkdownExtensions,
      contributions: [
        MarkdownEnhancerSlot({
          id: "file-links",
          stage: 10,
          Component: FileLinksEnhancer,
        }),
      ],
    },
    {
      id: asPluginId("apps/browser/page-pane"),
      description: "test",
      contributions: [
        MarkdownExtensions.WebLink({ match: "web", component: PaneLink }),
      ],
    },
  ]);
  return (
    <PluginProvider
      registry={registry}
      composition={{ id: "test", home: null }}
      scopeRoots={null}
      catalog={{ lists: [], entries: [], companionProviders: {} }}
    >
      {children}
    </PluginProvider>
  );
}

describe("transcript web links", () => {
  it("another site goes to the WebLink contribution", async () => {
    render(
      <Plugins>
        <Markdown>{"[site](https://example.com/a)"}</Markdown>
      </Plugins>,
    );
    const el = await screen.findByRole("button", { name: "site" });
    expect(el.getAttribute("data-pane-href")).toBe("https://example.com/a");
  });

  it("another equin namespace opens in a new browser tab", async () => {
    const href = "http://att-1796181175-x6hkm4.localhost:8700/agents";
    render(
      <Plugins>
        <Markdown>{`[worktree](${href})`}</Markdown>
      </Plugins>,
    );
    const el = await screen.findByRole("link", { name: "worktree" });
    expect(el.getAttribute("href")).toBe(href);
    expect(el.getAttribute("target")).toBe("_blank");
    expect(screen.queryByRole("button")).toBeNull();
  });
});
