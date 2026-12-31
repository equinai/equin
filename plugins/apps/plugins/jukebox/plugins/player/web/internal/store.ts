import { useSyncExternalStore } from "react";
import { usePluginScopeId } from "@plugins/framework/plugins/web-sdk/core";
import type { YouTubePlayerController } from "@plugins/integrations/plugins/youtube/web";

/**
 * This page's part of the Jukebox's playback — what is page-local by nature
 * (the queue itself is shared, read live: `./playback`): the controller of the
 * YouTube player while one is mounted (`JukeboxPlayer`, at the page root, only
 * while the source is current), and the stage the player's iframe lives in.
 *
 * One per plugin scope: the page's Jukebox and one inside a scope of it (the
 * website's live demo) are two apps on two servers, and both players can be
 * mounted at once (the page's idle while its music panel is open).
 *
 * The iframe is rendered into the STAGE, which is never re-created: it is MOVED
 * (`Element.moveBefore`, state-preserving — the video neither reloads nor
 * pauses) between the off-screen PARKING spot and the video card on screen.
 * Sonata's recording player does the same.
 */
export class PagePlayer {
  private mounted: YouTubePlayerController | null = null;
  private readonly listeners = new Set<() => void>();
  private stageBox: HTMLDivElement | null = null;
  private parkingBox: HTMLDivElement | null = null;

  /** The mounted player's controller; null while no player is mounted. */
  readonly controller = (): YouTubePlayerController | null => this.mounted;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  setController(next: YouTubePlayerController | null): void {
    if (next === this.mounted) return;
    this.mounted = next;
    for (const l of this.listeners) l();
  }

  stage(): HTMLDivElement {
    if (this.stageBox === null) {
      this.stageBox = document.createElement("div");
      this.stageBox.style.width = "100%";
      this.stageBox.style.height = "100%";
    }
    return this.stageBox;
  }

  /** Player-sized and fixed off screen — not hidden, so a parked video plays on. */
  parking(): HTMLDivElement {
    if (this.parkingBox === null) {
      const box = document.createElement("div");
      box.setAttribute("aria-hidden", "true");
      box.inert = true;
      Object.assign(box.style, {
        position: "fixed",
        top: "0",
        left: "-200vw",
        width: "320px",
        height: "180px",
        pointerEvents: "none",
      });
      this.parkingBox = box;
    }
    return this.parkingBox;
  }

  /** Move the stage into `parent`, keeping the iframe's state when both are in the document. */
  placeStage(parent: HTMLElement): void {
    const el = this.stage();
    if (el.parentNode === parent) return;
    if (el.isConnected && parent.isConnected && "moveBefore" in parent)
      parent.moveBefore(el, null);
    else parent.appendChild(el);
  }
}

/** Page-global on purpose: a scope's player outlives the app's views (the point of background playback). */
const players = new Map<string | null, PagePlayer>();

function playerOf(scope: string | null): PagePlayer {
  let player = players.get(scope);
  if (player === undefined) {
    player = new PagePlayer();
    players.set(scope, player);
  }
  return player;
}

/** The player of the scope this renders in. */
export function usePagePlayer(): PagePlayer {
  return playerOf(usePluginScopeId());
}

/** The mounted player's controller; null while no player is mounted. */
export function usePlayerController(): YouTubePlayerController | null {
  const player = usePagePlayer();
  return useSyncExternalStore(
    player.subscribe,
    player.controller,
    player.controller,
  );
}

/** Whether this browser moves a playing iframe without reloading it. */
export const canMoveStage: boolean =
  typeof Element !== "undefined" && "moveBefore" in Element.prototype;
