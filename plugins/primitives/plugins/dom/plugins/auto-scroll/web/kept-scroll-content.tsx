import {
  createContext,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import {
  useKeepScope,
  useKeptSlot,
} from "@plugins/primitives/plugins/kept-state/web";
import { hash53 } from "@plugins/packages/plugins/string-hash/core";
import {
  scrollOffset,
  useScrollAcrossReload,
  type KeptInstances,
  type KeptScrollOwner,
  type KeptSuccession,
} from "./use-scroll-across-reload";

/**
 * What the scrollers under it show, within the place they render in. The
 * place is kept-state's (`KeepScope`: the tab, then the pane instance); this
 * says the rest — a pane's address and views, an app's sidebar — which the
 * place does not: a pane rewritten in place keeps its place and shows
 * something else. `content: undefined` keeps nothing.
 */
const KeptScrollContentContext = createContext<
  | {
      place: string | null;
      content: string | undefined;
      succession: KeptSuccession;
    }
  | undefined
>(undefined);

/**
 * Names what the scrollers under it show: each one that names itself
 * ({@link useKeptScroll}, `<Scroll keep="…">`) keeps its offset as view state
 * of the enclosing `KeepScope` (kept-state), under `content` + its name — so
 * each content of one place has its own offsets, and all of them go when the
 * place closes (`forgetKeepScope`). The pane primitive names each pane
 * instance's content (its pane, address and views), so a body that scrolls in
 * a box of its own — a file preview, a code listing — is kept like the pane's
 * own scroller. A scroller with none above it keeps nothing: a call site
 * shared by two contents of one place could not tell their offsets apart.
 */
export function KeptScrollContent({
  content,
  children,
}: {
  content: string | undefined;
  children: ReactNode;
}) {
  const place = useKeepScope();
  // Which scroller last carried each call-site key while this content was
  // mounted (`KeptSuccession`): it lives and dies with it, so one returned
  // to starts with none. The same content named again inside itself (the
  // pane box, then its `PaneScroll`) is the same: one record.
  const parent = useContext(KeptScrollContentContext);
  const [own] = useState<KeptSuccession>(() => new Map());
  const succession =
    parent !== undefined && parent.place === place && parent.content === content
      ? parent.succession
      : own;
  const value = useMemo(
    () => ({ place, content, succession }),
    [place, content, succession],
  );
  return (
    <KeptScrollContentContext.Provider value={value}>
      {children}
    </KeptScrollContentContext.Provider>
  );
}

/**
 * Keeps the offset of `owner`'s scroller across a reload and a return
 * to its place ({@link useScrollAcrossReload}), as view state of the ambient
 * `KeepScope` under the enclosing {@link KeptScrollContent} and `name` — what
 * this scroller is among that content's scrollers, so two kept scrollers of
 * one pane (the pane's, and the file preview's inside it) never share an
 * entry. Outside a `KeepScope` or a named content, or with no name, nothing
 * is kept.
 * `instances: "many"` for a name several scrollers of one content carry by
 * design (a call site's): kept while one scroller carries it, nothing once a
 * second does, instead of the second throwing.
 */
export function useKeptScroll(
  owner: KeptScrollOwner | null,
  name: string | undefined,
  instances: KeptInstances = "one",
): void {
  const shown = useContext(KeptScrollContentContext);
  const place = useKeepScope();
  const content = shown?.content;
  const kept = place !== null && content !== undefined && name !== undefined;
  // The content is hashed in the entry's key: an address can be long, and
  // every entry counts against the view pool's budget.
  const slot = useKeptSlot(
    scrollOffset,
    kept ? `${hash53(content).toString(36)}.${name}` : null,
  );
  useScrollAcrossReload(
    owner,
    // Which live scrollers share an entry, readable in the DOM mark.
    kept ? `${place}|${content}#${name}` : undefined,
    slot,
    instances,
    shown?.succession,
  );
}
