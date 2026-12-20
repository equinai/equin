import { useState, type ReactElement } from "react";
import {
  DECK_HISTORY_SOURCE,
  DeckSnapshotSchema,
  type CardId,
  type DeckId,
  type DeckSnapshot,
  type NodeId,
} from "@plugins/apps/plugins/flashcards/plugins/decks/core";
import type { NodeRow } from "@plugins/apps/plugins/flashcards/plugins/selector/web";
import { VersionHistoryDialog } from "@plugins/history/plugins/dialog/web";
import { historyVersion } from "@plugins/history/plugins/engine/core";
import { useLive } from "@plugins/network/plugins/live/web";
import { ResourceErrorInline } from "@plugins/network/plugins/live/plugins/live-state/web";
import { Stack } from "@plugins/primitives/plugins/css/plugins/spacing/web";
import { Text } from "@plugins/primitives/plugins/css/plugins/text/web";
import { Button } from "@plugins/primitives/plugins/css/plugins/ui-kit/web";
import { Loading } from "@plugins/primitives/plugins/loading/web";
import { symbol } from "@plugins/ui/plugins/icons/core";
import { Icon } from "@plugins/ui/plugins/icons/web";

const historyIcon = symbol("history");

/**
 * The deck's history (the plan's "an agent's edit can be seen and restored"):
 * a labelled button on the open deck card opening the shared version-history dialog
 * over the deck's versions — one per write of an agent or of "10 more" —
 * each previewed as its sections and card counts beside the deck's now.
 * Restore writes that version back (the decks plugin's history source):
 * cards keep their ids, so their memory.
 */
export function DeckHistoryButton({
  deckId,
  nodes,
  placements,
}: {
  deckId: DeckId;
  nodes: readonly NodeRow[];
  placements: readonly { cardId: CardId; nodeId: NodeId }[];
}): ReactElement {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        variant="ghost"
        tooltip="Every change made to this deck, each one restorable"
        onClick={() => setOpen(true)}
      >
        <Icon icon={historyIcon} />
        History
      </Button>
      {open ? (
        <VersionHistoryDialog
          open={open}
          onOpenChange={setOpen}
          sourceId={DECK_HISTORY_SOURCE}
          entityId={deckId}
          renderPreview={(version) => (
            <DeckVersionPreview
              deckId={deckId}
              versionId={version.id}
              nodes={nodes}
              placements={placements}
            />
          )}
        />
      ) : null}
    </>
  );
}

function DeckVersionPreview({
  deckId,
  versionId,
  nodes,
  placements,
}: {
  deckId: DeckId;
  versionId: string;
  nodes: readonly NodeRow[];
  placements: readonly { cardId: CardId; nodeId: NodeId }[];
}): ReactElement {
  const version = useLive(historyVersion, {
    sourceId: DECK_HISTORY_SOURCE,
    entityId: deckId,
    versionId,
  });
  if (version.status === "loading") return <Loading variant="rows" count={6} />;
  if (version.status === "error")
    return (
      <ResourceErrorInline
        variant="block"
        subject="this version"
        error={version.error}
        refetch={version.refetch}
      />
    );
  const snap = DeckSnapshotSchema.parse(version.data.snapshot);
  return <SnapshotView snap={snap} nodes={nodes} placements={placements} />;
}

/** A version's sections, each with its card count then and now, and the cards it had that the deck has not and the reverse. */
function SnapshotView({
  snap,
  nodes,
  placements,
}: {
  snap: DeckSnapshot;
  nodes: readonly NodeRow[];
  placements: readonly { cardId: CardId; nodeId: NodeId }[];
}): ReactElement {
  const countIn = (list: readonly { nodeId: NodeId }[]) => {
    const m = new Map<NodeId, number>();
    for (const p of list) m.set(p.nodeId, (m.get(p.nodeId) ?? 0) + 1);
    return m;
  };
  const then = countIn(snap.placements);
  const now = countIn(placements);
  const nowIds = new Set(placements.map((p) => p.cardId));
  const thenIds = new Set(snap.cards.map((c) => c.id));
  const gone = [...nowIds].filter((id) => !thenIds.has(id)).length;
  const back = [...thenIds].filter((id) => !nowIds.has(id)).length;
  const existing = new Set(nodes.map((n) => n.id));
  const children = new Map<NodeId | null, DeckSnapshot["nodes"]>();
  for (const n of snap.nodes) {
    const list = children.get(n.parentId) ?? [];
    list.push(n);
    children.set(n.parentId, list);
  }
  // Each section named by its path ("Lessons › 1. Basic Sentences"), in deck order.
  const rows: { id: NodeId; title: string }[] = [];
  const walk = (parent: NodeId | null, path: string) => {
    for (const n of [...(children.get(parent) ?? [])].sort((a, b) =>
      a.rank < b.rank ? -1 : a.rank > b.rank ? 1 : 0,
    )) {
      const title = path === "" ? n.title : `${path} › ${n.title}`;
      rows.push({ id: n.id, title });
      walk(n.id, title);
    }
  };
  walk(null, "");
  return (
    <Stack gap="sm">
      <Text as="h2" variant="title">
        {snap.name}
      </Text>
      <Text tone="muted">
        {snap.cards.length} cards in {snap.nodes.length} sections.{" "}
        {restoreWords(back, gone)}
      </Text>
      <Stack gap="2xs">
        {rows.map((r) => {
          const a = then.get(r.id) ?? 0;
          const b = existing.has(r.id) ? (now.get(r.id) ?? 0) : null;
          return (
            <Text key={r.id}>
              {r.title}{" "}
              <Text as="span" tone="muted">
                {a === 0 && b === 0
                  ? ""
                  : b === null
                    ? `${a} · section gone now`
                    : a === b
                      ? `${a}`
                      : `${a} (now ${b})`}
              </Text>
            </Text>
          );
        })}
      </Stack>
    </Stack>
  );
}

/** What a restore does to the deck's cards, naming only what changes. */
function restoreWords(back: number, gone: number): string {
  const cards = (n: number) => `${n} card${n === 1 ? "" : "s"}`;
  if (back === 0 && gone === 0)
    return "Restoring it changes no card in or out.";
  if (gone === 0) return `Restoring it brings back ${cards(back)}.`;
  if (back === 0) return `Restoring it removes ${cards(gone)}.`;
  return `Restoring it brings back ${cards(back)} and removes ${cards(gone)}.`;
}
