import {
  StrictMode,
  createContext,
  useContext,
  useEffect,
  type ReactNode,
} from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import {
  PluginProvider,
  PluginScope,
} from "@plugins/framework/plugins/web-sdk/core";
import {
  ColorSchemeRegion,
  PopupTheme,
  Theme,
  useColorScheme,
  useEnclosingAppThemeScope,
  usePublishColorScheme,
} from "@plugins/primitives/plugins/css/plugins/theme-boundary/web";
import { usePortalForwardedAttrs } from "@plugins/primitives/plugins/css/plugins/ui-kit/web";
import {
  appThemeScope,
  qualifyThemeScope,
  subThemeScope,
  type ColorScheme,
} from "@plugins/primitives/plugins/css/plugins/ui-kit/core";
import {
  PageRenderOrigin,
  RenderOrigin,
  useRenderOrigin,
  type RenderOriginHandle,
} from "../internal/render-origin";

afterEach(cleanup);

/** Stands for any context the raised content reads (a transport, a navigator). */
const World = createContext("page");

function ShowWorld({ label }: { label: string }) {
  return <p>{`${label} in ${useContext(World)}`}</p>;
}

/** Captures the origin its caller sees, as a raising hook would. */
function Capture({ into }: { into: (o: RenderOriginHandle) => void }) {
  into(useRenderOrigin());
  return null;
}

function inPlugins(children: ReactNode) {
  return <PluginProvider plugins={[]}>{children}</PluginProvider>;
}

const demo = { id: "demo-composition", home: null, plugins: [] };

describe("render origin", () => {
  it("renders raised content under the origin's contexts, not the host's", async () => {
    let origin: RenderOriginHandle | null = null;
    render(
      inPlugins(
        <World.Provider value="demo">
          <RenderOrigin>
            <Capture into={(o) => (origin = o)} />
          </RenderOrigin>
        </World.Provider>,
      ),
    );
    act(() => {
      origin!.raise(<ShowWorld label="toast" />);
    });
    expect(screen.getByText("toast in demo")).toBeTruthy();
  });

  it("settles `mounted` once the node committed, and `update` / `remove` act on it", async () => {
    let origin: RenderOriginHandle | null = null;
    render(
      inPlugins(
        <RenderOrigin>
          <Capture into={(o) => (origin = o)} />
        </RenderOrigin>,
      ),
    );
    let raised: ReturnType<RenderOriginHandle["raise"]> | null = null;
    act(() => {
      raised = origin!.raise(<p>first</p>);
    });
    await expect(raised!.mounted).resolves.toBeUndefined();
    act(() => raised!.update(<p>second</p>));
    expect(screen.getByText("second")).toBeTruthy();
    act(() => raised!.remove());
    expect(screen.queryByText("second")).toBeNull();
  });

  it("outside every scope, falls back to the page's origin", () => {
    let origin: RenderOriginHandle | null = null;
    render(
      inPlugins(
        <World.Provider value="page root">
          <PageRenderOrigin />
          <World.Provider value="caller">
            <Capture into={(o) => (origin = o)} />
          </World.Provider>
        </World.Provider>,
      ),
    );
    let raised: ReturnType<RenderOriginHandle["raise"]> | null = null;
    act(() => {
      raised = origin!.raise(<ShowWorld label="dialog" />);
    });
    expect(screen.getByText("dialog in page root")).toBeTruthy();
    act(() => raised!.remove());
  });

  it("inside a PluginScope, refuses an origin from outside the scope", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(() =>
      render(
        inPlugins(
          <RenderOrigin>
            <PluginScope frame={null} composition={demo}>
              <Capture into={() => {}} />
            </PluginScope>
          </RenderOrigin>,
        ),
      ),
    ).toThrow(/PluginScope "demo-composition".*no <RenderOrigin>/);
    vi.restoreAllMocks();
  });

  it("inside a PluginScope, uses the scope's own origin", () => {
    let origin: RenderOriginHandle | null = null;
    render(
      inPlugins(
        <PluginScope frame={null} composition={demo}>
          <World.Provider value="demo">
            <RenderOrigin>
              <Capture into={(o) => (origin = o)} />
            </RenderOrigin>
          </World.Provider>
        </PluginScope>,
      ),
    );
    act(() => {
      origin!.raise(<ShowWorld label="toast" />);
    });
    expect(screen.getByText("toast in demo")).toBeTruthy();
  });

  it("when the origin unmounts, its raised content goes and `onGone` runs", async () => {
    let origin: RenderOriginHandle | null = null;
    const view = render(
      inPlugins(
        <RenderOrigin>
          <Capture into={(o) => (origin = o)} />
        </RenderOrigin>,
      ),
    );
    const onGone = vi.fn();
    act(() => {
      origin!.raise(<p>raised</p>, { onGone });
    });
    view.rerender(inPlugins(null));
    // The end is decided a microtask later (StrictMode's destroy → create).
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.queryByText("raised")).toBeNull();
    expect(onGone).toHaveBeenCalledTimes(1);
  });

  it("under StrictMode, keeps what a child raised from its own mount effect", async () => {
    const onGone = vi.fn();
    function RaiseOnMount() {
      const origin = useRenderOrigin();
      useEffect(() => {
        const raised = origin.raise(<p>raised on mount</p>, { onGone });
        return () => raised.remove();
      }, [origin]);
      return null;
    }
    render(
      <StrictMode>
        {inPlugins(
          <RenderOrigin>
            <RaiseOnMount />
          </RenderOrigin>,
        )}
      </StrictMode>,
    );
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getByText("raised on mount")).toBeTruthy();
    expect(onGone).not.toHaveBeenCalled();
  });
});

describe("the theme of raised content", () => {
  const app = appThemeScope("mail");

  function Publish({ scheme }: { scheme: ColorScheme }) {
    usePublishColorScheme(app, scheme);
    return null;
  }

  /** What a popup of the raised content is stamped with, and what JS reads. */
  function Worn() {
    const attrs = usePortalForwardedAttrs();
    const js = useColorScheme();
    const settings = useEnclosingAppThemeScope();
    return (
      <p data-testid="worn">
        {[
          attrs["data-theme-scope"] ?? "none",
          attrs["data-color-scheme"] ?? "none",
          js,
          settings ?? "none",
        ].join(" ")}
      </p>
    );
  }

  /** Raises from inside `wrap`, into an origin outside it (the page's). */
  function raiseFrom(wrap: (caller: ReactNode) => ReactNode) {
    let origin: RenderOriginHandle | null = null;
    const tree = (scheme: ColorScheme) =>
      inPlugins(
        <>
          <Publish scheme={scheme} />
          <PageRenderOrigin />
          {wrap(<Capture into={(o) => (origin = o)} />)}
        </>,
      );
    const view = render(tree("dark"));
    const first = origin!;
    let raised: ReturnType<RenderOriginHandle["raise"]>;
    act(() => {
      raised = first.raise(<Worn />);
    });
    return {
      worn: () => screen.getByTestId("worn").textContent,
      update: () => act(() => raised.update(<Worn />)),
      setScheme: (scheme: ColorScheme) => view.rerender(tree(scheme)),
      isStable: () => origin === first,
      done: () => act(() => raised.remove()),
    };
  }

  it("is the caller's, scheme included, and follows a scheme change live", () => {
    const r = raiseFrom((c) => (
      <Theme name={app} surface="none">
        {c}
      </Theme>
    ));
    expect(r.worn()).toBe("app:mail dark dark app:mail");
    r.update();
    expect(r.worn()).toBe("app:mail dark dark app:mail");
    r.setScheme("light");
    expect(r.worn()).toBe("app:mail light light app:mail");
    expect(r.isStable()).toBe(true);
    r.done();
  });

  it("leaves a sub-theme for the theme around it, as a popup does", () => {
    const r = raiseFrom((c) => (
      <Theme name={app} surface="none">
        <Theme
          name={subThemeScope({ kind: "sub-theme", id: "hero" })}
          surface="none"
        >
          {c}
        </Theme>
      </Theme>
    ));
    expect(r.worn()).toBe("app:mail dark dark app:mail");
    r.done();
  });

  it("keeps a scheme a region forces on the caller", () => {
    const r = raiseFrom((c) => (
      <Theme name={app} surface="none">
        <ColorSchemeRegion scheme="light">{c}</ColorSchemeRegion>
      </Theme>
    ));
    expect(r.worn()).toBe("app:mail light light app:mail");
    r.done();
  });

  it("keeps a forced scheme that was the app's own when raised", () => {
    const r = raiseFrom((c) => (
      <Theme name={app} surface="none">
        <ColorSchemeRegion scheme="dark">{c}</ColorSchemeRegion>
      </Theme>
    ));
    expect(r.worn()).toBe("app:mail dark dark app:mail");
    r.setScheme("light");
    expect(r.worn()).toBe("app:mail dark dark app:mail");
    r.done();
  });

  it("drops a forced scheme at a theme with a scheme of its own", () => {
    const inTheme = raiseFrom((c) => (
      <ColorSchemeRegion scheme="light">
        <Theme name={app} surface="none">
          {c}
        </Theme>
      </ColorSchemeRegion>
    ));
    expect(inTheme.worn()).toBe("app:mail dark dark app:mail");
    inTheme.done();
    cleanup();

    const inPopupTheme = raiseFrom((c) => (
      <ColorSchemeRegion scheme="light">
        <PopupTheme name={app}>{c}</PopupTheme>
      </ColorSchemeRegion>
    ));
    expect(inPopupTheme.worn()).toBe("app:mail dark dark app:mail");
    inPopupTheme.done();
  });

  it("is a popup theme's when the caller sits in one, as a popup's", () => {
    const r = raiseFrom((c) => (
      <Theme name={appThemeScope("pages")} surface="none">
        <PopupTheme name={app}>{c}</PopupTheme>
      </Theme>
    ));
    expect(r.worn()).toBe("app:mail dark dark app:pages");
    r.done();
  });

  it("is stamped as the plugin scope's own inside a PluginScope", () => {
    let origin: RenderOriginHandle | null = null;
    render(
      inPlugins(
        <PluginScope frame={null} composition={demo}>
          <RenderOrigin>
            <Theme name={app} surface="none">
              <Capture into={(o) => (origin = o)} />
            </Theme>
          </RenderOrigin>
        </PluginScope>,
      ),
    );
    act(() => {
      origin!.raise(<Worn />);
    });
    const [scope, , , settings] = screen
      .getByTestId("worn")
      .textContent.split(" ");
    expect(scope).toBe(qualifyThemeScope("demo-composition", app));
    expect(settings).toBe(app);
  });

  it("is the page's outside every theme boundary", () => {
    const r = raiseFrom((c) => c);
    expect(r.worn()).toBe("none none light none");
    r.done();
  });
});
