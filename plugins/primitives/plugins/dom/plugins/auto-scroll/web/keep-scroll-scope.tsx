import {
  createContext,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import {
  useScrollAcrossReload,
  type KeptInstances,
  type KeptSuccession,
} from "./use-scroll-across-reload";

/**
 * The place the scrollers under it belong to, stable across a reload — a pane
 * instance (its tab, the instance uuid, pane, address and views). `undefined` keeps nothing.
 */
const KeepScrollScopeContext = createContext<
  { scope: string | undefined; succession: KeptSuccession } | undefined
>(undefined);

/**
 * Opens a keep scope: every scroller under it that names itself
 * ({@link useKeptScroll}, `<Scroll keep="…">`) keeps its offset across a reload
 * under `scope` + its name. The pane primitive opens one per pane instance
 * (`PaneScroll`), so a body that scrolls in a box of its own — a file preview,
 * a code listing — is kept like the pane's own scroller, not only that one.
 */
export function KeepScrollScope({
  scope,
  children,
}: {
  scope: string | undefined;
  children: ReactNode;
}) {
  // Which scroller last carried each call-site key while this place was
  // mounted (`KeptSuccession`): it lives and dies with the place, so a place
  // returned to starts with none. A scope opened again inside itself (the
  // pane box, then its `PaneScroll`) is the same place: one record.
  const parent = useContext(KeepScrollScopeContext);
  const [own] = useState<KeptSuccession>(() => new Map());
  const succession =
    parent !== undefined && parent.scope === scope ? parent.succession : own;
  const value = useMemo(() => ({ scope, succession }), [scope, succession]);
  return (
    <KeepScrollScopeContext.Provider value={value}>
      {children}
    </KeepScrollScopeContext.Provider>
  );
}

/**
 * A callback ref keeping its scroller's offset across a reload
 * ({@link useScrollAcrossReload}), keyed by the enclosing {@link KeepScrollScope}
 * and `name` — what this scroller is among the scope's scrollers, so two kept
 * scrollers of one place (the pane's, and the file preview's inside it) never
 * share an entry. Outside a scope, or with no name, nothing is kept.
 * `instances: "many"` for a name several scrollers of one scope carry by
 * design (a call site's): kept while one scroller carries it, nothing once a
 * second does, instead of the second throwing.
 */
export function useKeptScroll(
  name: string | undefined,
  instances: KeptInstances = "one",
): (el: HTMLElement | null) => void {
  const place = useContext(KeepScrollScopeContext);
  const scope = place?.scope;
  return useScrollAcrossReload(
    scope === undefined || name === undefined ? undefined : `${scope}#${name}`,
    instances,
    place?.succession,
  );
}
