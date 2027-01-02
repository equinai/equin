import type { SignExplanation } from "@plugins/apps/plugins/sonata/plugins/primitives/plugins/sign-glossary/core";
import { HOVER_REACH } from "./sign-at";

/** The elements that are signs by themselves, off the scrolling content. */
export interface StandingSigns {
  /** Say what `el` is, until the answer is called. */
  add(el: HTMLElement, says: SignExplanation): () => void;
  /** What it says now, `null` once it is gone. */
  says(el: HTMLElement): SignExplanation | null;
  /** The one at a point of the screen, or a few px from it. */
  at(x: number, y: number): HTMLElement | null;
  subscribe(changed: () => void): () => void;
}

export function createStandingSigns(): StandingSigns {
  const signs = new Map<HTMLElement, SignExplanation>();
  const listeners = new Set<() => void>();
  const tell = () => {
    for (const l of listeners) l();
  };
  return {
    add(el, says) {
      signs.set(el, says);
      tell();
      return () => {
        if (signs.get(el) !== says) return;
        signs.delete(el);
        tell();
      };
    },
    says: (el) => signs.get(el) ?? null,
    at(x, y) {
      for (const el of signs.keys()) {
        const box = el.getBoundingClientRect();
        if (
          x >= box.left - HOVER_REACH &&
          x <= box.right + HOVER_REACH &&
          y >= box.top - HOVER_REACH &&
          y <= box.bottom + HOVER_REACH
        )
          return el;
      }
      return null;
    },
    subscribe(changed) {
      listeners.add(changed);
      return () => void listeners.delete(changed);
    },
  };
}
