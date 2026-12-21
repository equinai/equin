import type { ReactElement } from "react";
import { useEndpointMutation } from "@plugins/infra/plugins/endpoints/web";
import { useLive } from "@plugins/network/plugins/live/web";
import { foldResource } from "@plugins/network/plugins/live/plugins/live-state/web";
import {
  DataView,
  defineDataView,
  type FieldDef,
} from "@plugins/primitives/plugins/data-view/web";
import { Placeholder } from "@plugins/primitives/plugins/css/plugins/placeholder/web";
import { Switch } from "@plugins/primitives/plugins/css/plugins/switch/web";
import { Text } from "@plugins/primitives/plugins/css/plugins/text/web";
import { Loading } from "@plugins/primitives/plugins/loading/web";
import {
  privilegedPermissions,
  setPermissionLevel,
  type PermissionInfo,
} from "../../core";

// Marker scraped by codegen (data-views.generated.ts). Must live in web/**.
const PERMISSIONS = defineDataView("settings.privileged-access.permissions");

/** What approving one takes, before the user's raise. */
const LEVEL_LABEL: Record<PermissionInfo["declared"], string> = {
  noted: "Nothing: noted",
  approved: "A click",
  signed: "Touch ID",
  "by-scope": "A click or Touch ID",
};

const FIELDS: FieldDef<PermissionInfo>[] = [
  {
    id: "summary",
    label: "Permission",
    type: "text",
    primary: true,
    value: (p) => p.summary,
    width: "minmax(0,1fr)",
  },
  {
    id: "id",
    label: "Id",
    type: "text",
    value: (p) => p.id,
    cell: (p) => (
      <Text as="span" variant="caption" className="font-mono">
        {p.id}
      </Text>
    ),
    width: "10rem",
  },
  {
    id: "level",
    label: "Approving takes",
    type: "text",
    value: (p) =>
      p.raised === null ? LEVEL_LABEL[p.declared] : LEVEL_LABEL[p.raised],
    width: "10rem",
  },
  {
    id: "raised",
    label: "Always Touch ID",
    // Text, not bool: a table draws a bool field inside the title's cell.
    type: "text",
    value: (p) => (p.raised !== null ? "On" : p.raisable ? "Off" : ""),
    // A raise that still holds can be taken back, even where none can be made.
    cell: (p) =>
      p.raisable || p.raised !== null ? <RaiseSwitch permission={p} /> : null,
    width: "8rem",
  },
];

/**
 * Every permission this build declares, and what approving it takes: its own
 * level, or Touch ID once the user raised it. The switch is only on one that
 * can be raised: not one that always takes Touch ID, nor one nobody is asked.
 */
export function PermissionsView(): ReactElement {
  return foldResource(useLive(privilegedPermissions), {
    loading: () => <Loading variant="rows" />,
    error: (err) => <Placeholder tone="error">{err.message}</Placeholder>,
    ready: (rows) => <PermissionsList rows={rows} />,
  });
}

export function PermissionsList({
  rows,
}: {
  rows: readonly PermissionInfo[];
}): ReactElement {
  return (
    <DataView<PermissionInfo>
      rows={rows}
      fields={FIELDS}
      rowKey={(p) => p.id}
      storageKey={PERMISSIONS}
      views={["table"]}
      defaultView="table"
      emptyState="No plugin declares a permission"
    />
  );
}

function RaiseSwitch({
  permission: p,
}: {
  permission: PermissionInfo;
}): ReactElement {
  const set = useEndpointMutation(setPermissionLevel);
  return (
    <Switch
      checked={p.raised !== null}
      onCheckedChange={(next) => {
        void set.mutateAsync({
          params: { permission: p.id },
          body: { level: next ? "signed" : null },
        });
      }}
      aria-label={`Always ask for Touch ID: ${p.summary}`}
    />
  );
}
