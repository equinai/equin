import type { ComponentType, ReactNode, RefObject } from "react";
import {
  SidebarTrigger,
  useSidebar,
  type SidebarToggleIcons,
} from "@plugins/primitives/plugins/css/plugins/ui-kit/web";
import type { RenderSlot } from "@plugins/primitives/plugins/slot-render/web";
import { Line } from "@plugins/primitives/plugins/css/plugins/line/web";
import { Fill } from "@plugins/primitives/plugins/css/plugins/fill/web";
import { focusElement } from "@plugins/primitives/plugins/dom/plugins/scroll-reveal/web";
import { AppShellBrand } from "./app-shell-brand";
import "./top-strip.css";

/**
 * One piece of the app's top strip: the app's own search (a `TopSearch`,
 * app-shell `top-search`), drawn centred over the content.
 */
export interface AppShellSearchItem {
  component: ComponentType;
}

/**
 * The strip itself (`AppShellLayout searchSlot`): the search centred on the
 * content, the sidebar toggle in the start gutter while the sidebar is not
 * shown as its full panel (closed, the icon rail, a phone's drawer) — while it
 * is, the toggle is in the sidebar's brand row ({@link SidebarBrandRow}).
 * With no sidebar, the brand's icon form leads instead. It reserves the
 * floating action bar's room on both sides, so the search stays centred; a
 * narrow strip gives that up for the search's width (top-strip.css).
 */
export function TopStrip({
  searchSlot,
  hasSidebar,
  hasBrand,
  sidebarToggleIcons,
  toggleRef,
}: {
  searchSlot: RenderSlot<AppShellSearchItem>;
  hasSidebar: boolean;
  hasBrand: boolean;
  sidebarToggleIcons: SidebarToggleIcons | undefined;
  /** Names the strip's sidebar toggle, for {@link SidebarBrandRow}. */
  toggleRef: RefObject<HTMLButtonElement | null>;
}): ReactNode {
  return (
    <div
      className="top-strip px-floating-bar-room anchor-floating-bar-band"
      data-part="app-shell.top-strip"
    >
      <div className="top-strip-row">
        <div className="top-strip-lead">
          {hasSidebar ? (
            <StripToggle icons={sidebarToggleIcons} toggleRef={toggleRef} />
          ) : (
            hasBrand && <AppShellBrand form="icon" />
          )}
        </div>
        <div className="top-strip-body">
          <searchSlot.Render>{(item) => <item.component />}</searchSlot.Render>
        </div>
      </div>
    </div>
  );
}

/** Whether the sidebar is drawn as its full panel, open, beside the content
 *  (not the rail nor its peek, not a phone's drawer). */
function useSidebarPanelShown(): boolean {
  const { isMobile, form, open } = useSidebar();
  return !isMobile && form === "panel" && open;
}

function StripToggle({
  icons,
  toggleRef,
}: {
  icons: SidebarToggleIcons | undefined;
  toggleRef: RefObject<HTMLButtonElement | null>;
}): ReactNode {
  return useSidebarPanelShown() ? null : (
    <SidebarTrigger ref={toggleRef} icons={icons} />
  );
}

/**
 * The sidebar's brand row under a top strip: the brand, and the sidebar
 * toggle at the row's end while the full sidebar is shown: the open panel (the
 * strip has no header row of a pane to carry it), and the icon rail's peek,
 * which stands over the strip's own toggle.
 */
export function SidebarBrandRow({
  brand,
  sidebarToggleIcons,
  stripToggleRef,
}: {
  brand: ReactNode;
  sidebarToggleIcons: SidebarToggleIcons | undefined;
  /** The strip's own toggle ({@link TopStrip}). */
  stripToggleRef: RefObject<HTMLButtonElement | null>;
}): ReactNode {
  const { rail } = useSidebar();
  const panelShown = useSidebarPanelShown();
  // At rest the rail draws the brand as its one cell; a phone's drawer has no
  // toggle. The row is the same tree in every form, so a peek opening never
  // remounts the brand (which would drop the focus that opened it).
  return (
    <Line className="gap-xs">
      <Fill>{brand}</Fill>
      {(panelShown || rail.open) && (
        <SidebarTrigger
          icons={sidebarToggleIcons}
          // Closing the peek takes this toggle with it: focus goes to the
          // strip's, which the peek covered. (Beside the open panel the strip
          // draws none yet.)
          onClick={() =>
            focusElement(stripToggleRef.current, { reveal: false })
          }
        />
      )}
    </Line>
  );
}
