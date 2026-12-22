import type { ReactElement } from "react";
import { useEndpointMutation } from "@plugins/infra/plugins/endpoints/web";
import { useLive } from "@plugins/network/plugins/live/web";
import { foldResource } from "@plugins/network/plugins/live/plugins/live-state/web";
import {
  DataView,
  defineDataView,
  type FieldDef,
} from "@plugins/primitives/plugins/data-view/web";
import { Button } from "@plugins/primitives/plugins/css/plugins/ui-kit/web";
import { Placeholder } from "@plugins/primitives/plugins/css/plugins/placeholder/web";
import { Stack } from "@plugins/primitives/plugins/css/plugins/spacing/web";
import { Text } from "@plugins/primitives/plugins/css/plugins/text/web";
import { Loading } from "@plugins/primitives/plugins/loading/web";
import { RelativeTime } from "@plugins/primitives/plugins/relative-time/web";
import { renderInlineChip } from "@plugins/primitives/plugins/text-editor/plugins/inline-chip/web";
import {
  alwaysFolders,
  removeAlwaysFolder,
  type AlwaysFolderRow,
} from "../../core";

// Marker scraped by codegen (data-views.generated.ts). Must live in web/**.
const FOLDERS = defineDataView("settings.privileged-access.always-folders");

const FIELDS: FieldDef<AlwaysFolderRow>[] = [
  {
    id: "folder",
    label: "Folder",
    type: "text",
    primary: true,
    value: (f) => f.shown,
    cell: (f) => (
      <Stack gap="2xs">
        <Text as="span">{f.shown}</Text>
        {!f.inForce && (
          <Text as="span" variant="caption" tone="muted">
            Not given to agents: it leads somewhere else now, or cannot be
            reached
          </Text>
        )}
      </Stack>
    ),
    width: "minmax(0,1fr)",
  },
  {
    id: "reason",
    label: "Asked for",
    type: "text",
    value: (f) => f.reason,
    width: "minmax(0,1fr)",
  },
  {
    id: "asker",
    label: "By",
    type: "text",
    value: (f) => f.conversationId,
    cell: (f) => renderInlineChip(f.conversationId) ?? f.conversationId,
    width: "12rem",
  },
  {
    id: "at",
    label: "Allowed",
    type: "text",
    value: (f) => f.at,
    cell: (f) => <RelativeTime date={new Date(f.at)} />,
    width: "7rem",
  },
  {
    id: "remove",
    label: "",
    type: "text",
    value: () => "",
    cell: (f) => <Remove folder={f} />,
    width: "6rem",
  },
];

/** Settings → Permissions: the folders every agent may write in, each removable. */
export function AlwaysFoldersSection(): ReactElement {
  const read = useLive(alwaysFolders);
  return (
    <Stack gap="sm">
      <Stack gap="xs">
        <Text as="h2" variant="heading">
          Always allowed folders
        </Text>
        <Text as="p" variant="caption" tone="muted">
          Folders outside their own that every agent may write in, because you
          answered a request with Always allow. A removed folder is asked for
          again; a running agent keeps it until it is next restarted: at its
          next turn, or once its background work has ended.
        </Text>
      </Stack>
      {foldResource(read, {
        unavailable: (message) => <Placeholder>{message}</Placeholder>,
        loading: () => <Loading variant="rows" />,
        error: (err) => <Placeholder tone="error">{err.message}</Placeholder>,
        ready: (rows) => <AlwaysFoldersList rows={rows} />,
      })}
    </Stack>
  );
}

/** The list given its rows. */
export function AlwaysFoldersList({
  rows,
}: {
  rows: readonly AlwaysFolderRow[];
}): ReactElement {
  return (
    <DataView<AlwaysFolderRow>
      rows={rows}
      fields={FIELDS}
      rowKey={(f) => f.path}
      storageKey={FOLDERS}
      views={["table"]}
      defaultView="table"
      emptyState="None: agents ask each time"
    />
  );
}

function Remove({ folder }: { folder: AlwaysFolderRow }): ReactElement | null {
  const remove = useEndpointMutation(removeAlwaysFolder);
  if (remove.kind !== "available") return null;
  return (
    <Button
      variant="ghost"
      aria-label={`Remove ${folder.shown}`}
      onClick={() => remove.mutateAsync({ body: { path: folder.path } })}
    >
      Remove
    </Button>
  );
}
