import type { PluginDefinition } from "@plugins/framework/plugins/web-sdk/core";

export { useDraft } from "./use-draft";
export { useKept } from "./use-kept";
export { useKeptSlot } from "./use-kept-slot";
export type { KeptSlot } from "./use-kept-slot";
export { defineKept } from "./define-kept";
export type {
  KeptView,
  KeptViewSpec,
  KeptWork,
  KeptWorkSpec,
} from "./define-kept";
export {
  forgetKeepScope,
  KeepScope,
  KeepScopeAt,
  onKeepScopeUnmount,
  useKeepScope,
  usePlaceClosed,
} from "./keep-scope";
export type { KeepScopeUnmount } from "./keep-scope";
export { stateMarkOf, useTransient } from "./state-marks";
export type { StateMark } from "./state-marks";
export { submitKept } from "./submit-kept";
export type { SubmitShows } from "./submit-kept";
export {
  clearDraft,
  DEFAULT_DRAFT_TTL,
  flushKept,
  legacyDraftKeys,
  onDraftWritten,
  readDraft,
  writeDraft,
} from "./draft-storage";
export type { DraftOptions, DraftWrite } from "./draft-storage";

export default {
  description:
    'Kept state: what a reload, a tab switch or an upgrade must give back. defineKept declares a piece of it in one of two tiers — work (what the user made and the server does not have yet: its own local store, refused when full, one entry per subject) or view (where the user was looking: one pooled session store, keyed by the ambient KeepScope — the pane instance, else the tab — and dropped when that place closes, forgetKeepScope; usePlaceClosed(fn) runs fn as the place of its caller closes, for what it holds outside the page) — and useKept reads it as a useState drop-in. useDraft is the same over a store the caller declared (defineStore). Writes are batched to the end of the frame and flushed on pagehide (flushKept). submitKept clears work only once its send is taken, so a reload between the click and the ack keeps it. useKeptSlot is the render-free twin of view state for callers writing at input frequency (a scroll offset: read / write / clear of one entry under the ambient KeepScope, no render per write), readDraft/writeDraft the same over a declared store; onDraftWritten(scope, listener) observes every write and clear in one composition scope; legacyDraftKeys carries drafts written before web-storage into a store. core/ holds the required `keep` prop of every text-input primitive (TextKeep: a kept binding, a part projected from one — keptPart / keptField / keptItem, so plain state has no spelling as kept — or transient("<why>")), and lint/ bans raw text fields (kept-state/no-raw-text-input).',
  contributions: [],
} satisfies PluginDefinition;
