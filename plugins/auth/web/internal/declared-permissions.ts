import { useSyncExternalStore } from "react";
import type { AuthPermissionContribution } from "../slots";

/**
 * What one probe says about its requirement: on, off, not known yet (its
 * `useEnabled` still loading), or failed — never guessed, and a failure never
 * reads as loading.
 */
export type RequirementEnabled =
  boolean | { state: "pending" } | { state: "failed"; message: string };

/** One probe's publication: which requirement, and what it said. */
export interface RequirementPublication {
  requirement: AuthPermissionContribution;
  enabled: RequirementEnabled;
}

/**
 * The enabled scope requirements, as a state: `pending` until every gated
 * requirement's probe has answered — never an empty list that later grows —
 * `failed` when one could not be read, naming its feature, else
 * `known`. Not a `ResourceResult`: it folds the answers of many probe
 * components (each requirement's hook runs in its own), so there is no one
 * read to derive it from with `mapResource` / `combineResources`, and no
 * `refetch` to carry.
 */
export type DeclaredPermissions =
  | { state: "pending" }
  | { state: "failed"; reason: string; message: string }
  | { state: "known"; requirements: readonly AuthPermissionContribution[] };

/**
 * Which contributions are on, from the probes' publications. A requirement
 * without `useEnabled` is always on and needs no probe. A gated one is known
 * once some probe of it answered (several scopes may each mount a probe of
 * the same contribution; they read the same global facts, so the latest
 * answer stands for all); failed when its probes only failed. A failure wins
 * over another requirement still pending: it will not resolve by waiting.
 */
export function declaredRequirements(
  contributions: readonly AuthPermissionContribution[],
  publications: readonly RequirementPublication[],
): DeclaredPermissions {
  const requirements: AuthPermissionContribution[] = [];
  let pending = false;
  for (const requirement of contributions) {
    if (!requirement.useEnabled) {
      requirements.push(requirement);
      continue;
    }
    let answer: boolean | null = null;
    let failure: string | null = null;
    for (const p of publications) {
      if (p.requirement !== requirement) continue;
      if (typeof p.enabled === "boolean") answer = p.enabled;
      else if (p.enabled.state === "failed") failure = p.enabled.message;
    }
    if (answer === null) {
      if (failure !== null)
        return {
          state: "failed",
          reason: requirement.permission.feature,
          message: failure,
        };
      pending = true;
      continue;
    }
    if (answer) requirements.push(requirement);
  }
  return pending ? { state: "pending" } : { state: "known", requirements };
}

/**
 * The page's probe publications. Page-global on purpose, like an installed
 * sink: the probes mount once per plugin scope at `Core.Root`, and the readers
 * (the Accounts pane, the health report's row) sit in other subtrees; what is
 * published is read from global facts (config, pushed live values), the same
 * for every surface. The state lives in this factory's closure, so each store
 * owns its own (`createPublicationStore` is called once, below).
 */
export function createPublicationStore() {
  const entries = new Map<symbol, RequirementPublication>();
  let snapshot: readonly RequirementPublication[] = [];
  const listeners = new Set<() => void>();

  function commit(): void {
    snapshot = [...entries.values()];
    for (const notify of listeners) notify();
  }

  const subscribe = (notify: () => void): (() => void) => {
    listeners.add(notify);
    return () => {
      listeners.delete(notify);
    };
  };
  const read = (): readonly RequirementPublication[] => snapshot;

  return {
    /** Publish one probe's answer; answers the disposer that withdraws it. */
    publish(
      requirement: AuthPermissionContribution,
      enabled: RequirementEnabled,
    ): () => void {
      const token = Symbol("permission-probe");
      entries.set(token, { requirement, enabled });
      commit();
      return () => {
        entries.delete(token);
        commit();
      };
    },
    /** Every live publication, re-rendering on change. */
    usePublications(): readonly RequirementPublication[] {
      return useSyncExternalStore(subscribe, read, read);
    },
  };
}

export const requirementPublications = createPublicationStore();
