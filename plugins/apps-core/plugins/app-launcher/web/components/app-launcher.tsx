import { useMemo } from "react";
import { afterOpen } from "@plugins/primitives/plugins/link-gesture/core";
import { activationProps } from "@plugins/primitives/plugins/link-gesture/web";
import {
  routePrefixForMode,
  useListedApps,
  useHomeApp,
  useActiveApp,
  type ActiveApp,
  useApps,
} from "@plugins/apps-core/web";
import { Logo } from "@plugins/ui/plugins/logo/web";
import {
  foldResource,
  mapResource,
  type ResourceResult,
} from "@plugins/network/plugins/live/plugins/live-state/web";
import { useActivateApp, useTabs } from "@plugins/apps-core/plugins/tabs/web";
import { AppLauncherSlots } from "../slots";
import { AppIconView } from "@plugins/apps-core/plugins/app-icon/web";
import {
  appRow,
  appRowOverrides,
  type AppRow,
} from "../internal/installed-app";
import { appLauncherAnchor, appLauncherHint, installedApp } from "../../core";
import { useHintAnchor, useHintMoment } from "@plugins/hints/web";
import { HoverPopover } from "@plugins/primitives/plugins/overlay/plugins/hover-popover/web";
import {
  Button,
  cn,
  railCellProps,
} from "@plugins/primitives/plugins/css/plugins/ui-kit/web";
import { Stack } from "@plugins/primitives/plugins/css/plugins/spacing/web";
import { Line } from "@plugins/primitives/plugins/css/plugins/line/web";
import { Fill } from "@plugins/primitives/plugins/css/plugins/fill/web";
import { Center } from "@plugins/primitives/plugins/css/plugins/center/web";
import {
  DataView,
  defineDataView,
} from "@plugins/primitives/plugins/data-view/web";
import type {
  HostedToolbar,
  HostedToolbarParts,
} from "@plugins/primitives/plugins/data-view/core";
import {
  PopupTheme,
  Theme,
} from "@plugins/primitives/plugins/css/plugins/theme-boundary/web";
import { appThemeScope } from "@plugins/primitives/plugins/css/plugins/ui-kit/core";
import { chromeThemeScope } from "@plugins/apps-core/plugins/chrome-theme/web";
import type { AppShellBrandForm } from "@plugins/primitives/plugins/app-shell/web";
import { ChromeDismiss } from "@plugins/primitives/plugins/action-presentation/plugins/chrome-region/web";
import {
  CHROME_HOST_ATTR,
  CHROME_PART_ATTR,
} from "@plugins/primitives/plugins/action-presentation/plugins/chrome-region/core";
import { useAppManualOrder } from "../internal/app-order";

const LAUNCHER_VIEW = defineDataView("apps-core.launcher");

/**
 * The popover is the DataView's frame: no toolbar band — the head line first
 * (`AppLauncherSlots.Head`: the way back to where the user came from, "Back
 * to Desktop"; not drawn while none of its actions renders), then the grid,
 * then the foot line (`AppLauncherSlots.Foot`: "All apps") and — revealed on
 * hover — the options trigger (search: type to narrow the grid). Both lines
 * are chrome regions, so a phone draws the same actions (the Apps sheet's
 * head, the ⋯ menu).
 */
function LauncherFrame({ body, options }: HostedToolbarParts) {
  return (
    <Stack gap="xs">
      {/* Drawn only while one of its actions renders a control. */}
      <div className="hidden has-[button,a]:block">
        <Line className="border-b pb-xs" {...{ [CHROME_HOST_ATTR]: "" }}>
          <AppLauncherSlots.Head.Render />
        </Line>
      </div>
      {body}
      <Line className="border-t pt-xs" {...{ [CHROME_HOST_ATTR]: "" }}>
        <AppLauncherSlots.Foot.Render />
        <Fill />
        {/* The grid's own search, not an action of the frame (the phone's
            Apps grid is the same view). */}
        <span {...{ [CHROME_PART_ATTR]: "grid search" }}>{options}</span>
      </Line>
    </Stack>
  );
}

const LAUNCHER_TOOLBAR: HostedToolbar = {
  kind: "hosted",
  frame: LauncherFrame,
};

const NO_APPS: readonly AppRow[] = [];

/**
 * Every listed app but the gallery, in the rail's authored order
 * (`useListedApps`).
 */
function useLaunchableApps(
  galleryId: string | undefined,
): ResourceResult<ActiveApp[]> {
  const listed = useListedApps();
  return useMemo(
    () => mapResource(listed, (apps) => apps.filter((a) => a.id !== galleryId)),
    [listed, galleryId],
  );
}

/**
 * The launcher button's face: the current app's own mark — its drawn logo when
 * it registers one (`mark`), else its rail glyph — so every app keeps its
 * identity at the top-left. Outside any app, the equin mark.
 */
/**
 * Which tip the launcher asks for, from the mode of the tab set it is drawn in:
 *
 * - inside a surface-mode app (the desktop — its windows draw app shells too):
 *   none. That app launches and switches by its own chrome, and teaches it.
 * - just after leaving a mode that declares an `AppLauncherSlots.ReturnTip`
 *   (a desktop window gone full screen): that tip — how to go back.
 * - otherwise "Switch apps" (silenced by any return tip already shown, through
 *   the return tip's `supersedes`).
 *
 * A component of its own, mounted only for the launcher that carries the tip:
 * it reads `useTabs()`, which an app shell always has.
 */
export function LauncherTip() {
  const { mode, previousMode } = useTabs();
  const apps = useApps();
  const returnTips = AppLauncherSlots.ReturnTip.useContributions();
  const insideSurfaceApp = routePrefixForMode(mode, apps) !== undefined;
  const returnTip =
    previousMode !== mode
      ? returnTips.find((t) => t.mode === previousMode)?.hint
      : undefined;
  if (returnTip && returnTip.anchor !== appLauncherAnchor)
    throw new Error(
      `AppLauncherSlots.ReturnTip "${returnTip.id}": its anchor must be appLauncherAnchor — the launcher is what it points at`,
    );
  useHintMoment(
    insideSurfaceApp ? undefined : (returnTip ?? appLauncherHint),
    true,
  );
  return null;
}

/**
 * The launcher's glyph: the current app's own mark, else its icon (the equin
 * logo when no app is focused). A mark is the app's logo, painted with its
 * theme's tokens, so it is drawn inside its own app's theme boundary — the
 * launcher may sit in another (the floating launcher and its button wear the
 * chrome), and the logo must read the same wherever it is drawn. `contents`:
 * the boundary scopes the tokens without adding a box around the mark.
 *
 * `ink` is the text colour class of the box the mark stands on, when that box
 * sets one: the boundary restates its scope's own foreground, so an ink set
 * outside it never reaches the mark.
 */
function LauncherMark({
  app,
  className,
  ink,
}: {
  app: ActiveApp | undefined;
  className: string;
  ink?: string;
}) {
  if (!app) return <Logo className={className} />;
  if (app.mark)
    return (
      <Theme
        name={appThemeScope(app.id)}
        surface="none"
        as="span"
        className={cn("contents", ink)}
      >
        <app.mark className={className} />
      </Theme>
    );
  return <AppIconView icon={app.icon} className={className} />;
}

/** The mark's spring on hover / open / press. */
const MARK_MOTION =
  "transition-transform duration-200 ease-[cubic-bezier(.34,1.56,.64,1)] motion-safe:group-hover/button:scale-110 motion-safe:group-aria-expanded/button:scale-110 motion-safe:group-active/button:scale-95";

/**
 * The launcher: the current app's mark as an icon button. A click goes to the
 * deployed composition's home app (`useHomeApp` — declared by the composition's
 * manifest, never named here; on main, the app gallery) — and hovering it (or ArrowDown) reveals every other installed app as
 * the compact icons DataView (the tile Home draws), the current one marked as
 * the selected row. Picking a tile switches app exactly as the rail does
 * (`useActivateApp`).
 *
 * The button is drawn in the app it sits in, but the grid it opens is the
 * chrome (`PopupTheme`): switching apps belongs to the frame, so the grid looks
 * the same from every app — and the same as the action bar's popovers.
 *
 * `tip`: this launcher is the one an app's brand draws, so it carries the
 * launcher's tip — asked for while it is mounted (the host shows it once),
 * which one read from its tab set's mode ({@link LauncherTip}). The floating
 * launcher passes `false`: it is transparent until the pointer nears its
 * corner, so a tip there would point at nothing.
 */
export function AppLauncher({
  form,
  tip,
}: {
  form: AppShellBrandForm;
  tip: boolean;
}) {
  const anchorRef = useHintAnchor(tip ? appLauncherAnchor : undefined);
  const home = useHomeApp();
  const gallery = home.kind === "app" ? home.app : undefined;
  const launchable = useLaunchableApps(gallery?.id);
  // The DataView renders the loading and failed states (`readiness`); only a
  // known listing's rows reach the view.
  const rows = useMemo(
    () =>
      foldResource(launchable, {
        loading: () => NO_APPS,
        error: () => NO_APPS,
        ready: (apps) => apps.map(appRow),
      }),
    [launchable],
  );
  const active = useActiveApp();
  const activeId = active?.id;
  const activate = useActivateApp();
  const appOrder = useAppManualOrder();
  // No home app registered: nothing to launch, and nowhere to go.
  if (!gallery) return null;
  // The home app's activation, as its tile's would be — on the desktop it
  // opens full screen like any other pick (`useActivateApp`).
  const galleryLink = activationProps(activate(gallery));

  return (
    <PopupTheme name={chromeThemeScope}>
      {tip && <LauncherTip />}
      <HoverPopover
        label="Apps"
        side="bottom"
        align="start"
        width="picker"
        trigger={
          <Button
            variant="ghost"
            aspect="icon"
            aria-label="All apps"
            ref={anchorRef}
            {...galleryLink}
            // In an app sidebar's icon rail the launcher is the brand's
            // glyph: a rail cell.
            {...railCellProps}
            // In the sidebar header the button is the brand TILE: its size
            // and corners are sidebar-metrics' `sidebarBrandTileSize` /
            // `Radius` (defaults: this `md` icon button's own), so a theme
            // sets a mock's 28px tile; its fill and ink are the tile span's
            // below.
            className={cn(
              "aria-expanded:bg-hover-fill",
              form === "header" &&
                "sidebar-brand-tile rounded-sidebar-brand-tile",
            )}
            // The icon form's mark (density `chromeBrandMarkSize`) is larger
            // than the `sm` icon a pane header's lead hang assumes: marked so,
            // the hang widens this box by as much there (ui-kit's
            // `px-chrome-pane`), so its glyph — not its box — stands on the
            // pane edge. Nowhere else does the mark change the box.
            data-lead-mark={form === "icon" ? "" : undefined}
          >
            {form === "header" ? (
              // The tile's paint: sidebar-palette `sidebarBrandTile` (fill,
              // default none) and `sidebarBrandTileForeground` (the mark's
              // ink, default `currentColor` — the button's own, so its hover
              // ink still shows). It fills the button, so the button's hover
              // fill shows only where the tile has none.
              <Center
                as="span"
                className="size-full rounded-sidebar-brand-tile bg-sidebar-brand-tile text-sidebar-brand-tile-foreground"
              >
                <LauncherMark
                  app={active}
                  className={cn("size-sidebar-brand-mark", MARK_MOTION)}
                  ink="text-sidebar-brand-tile-foreground"
                />
              </Center>
            ) : (
              <LauncherMark
                app={active}
                className={cn("size-chrome-brand-mark", MARK_MOTION)}
              />
            )}
          </Button>
        }
        content={({ close }) => (
          // The head and foot lines' actions close the popover once they ran.
          <ChromeDismiss value={close}>
            <DataView<AppRow>
              rows={rows}
              readiness={launchable}
              rowKey={(a) => a.id}
              manualOrder={appOrder}
              collection={installedApp}
              overrides={appRowOverrides}
              views={["icons"]}
              defaultView="icons"
              density="compact"
              toolbar={LAUNCHER_TOOLBAR}
              searchPlaceholder="Search apps"
              storageKey={LAUNCHER_VIEW}
              selectedRowId={activeId}
              rowActivation={(row) => afterOpen(activate(row.entry), close)}
              emptyState="No app matches."
            />
          </ChromeDismiss>
        )}
      />
    </PopupTheme>
  );
}
