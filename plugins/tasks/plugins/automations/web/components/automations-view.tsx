import { useMemo, type ReactElement } from "react";
import type { LinkTarget } from "@plugins/primitives/plugins/link-gesture/core";
import {
  DataView,
  defineDataView,
  type FieldDef,
} from "@plugins/primitives/plugins/data-view/web";
import { foldResource } from "@plugins/network/plugins/live/plugins/live-state/web";
import { Badge } from "@plugins/primitives/plugins/css/plugins/badge/web";
import { Text } from "@plugins/primitives/plugins/css/plugins/text/web";
import { Icon } from "@plugins/ui/plugins/icons/web";
import type { AutomationEntry } from "../../core";
import { useAutomations } from "../internal/use-automations";
import { NextRunWords, useAutomationJob } from "./schedule";

// Marker scraped by codegen (data-views.generated.ts). Must live in web/**.
const AUTOMATIONS_VIEW = defineDataView("tasks.automations");

const AUTOMATION_PLACE = {
  icon: "lead",
  state: "afterTitle",
  schedule: "line2",
  open: "trail",
} as const;

const NO_ROWS: AutomationEntry[] = [];

type AutomationState = "on" | "off";
type OpenState = "open" | "none";

const stateOf = (r: AutomationEntry): AutomationState =>
  r.enabled ? "on" : "off";

const openOf = (r: AutomationEntry): OpenState =>
  r.openTaskId === null ? "none" : "open";

/**
 * Every automation — what files a task and launches its agent with nobody
 * clicking anything — one row each: what
 * it is, when it runs, whether it is on, and what it has under way. The set is declared in code, so
 * the catalog is loaded whole.
 */
export function AutomationsView({
  selectedId,
  linkTo,
}: {
  selectedId: string | undefined;
  /** Where a row goes: a link, so middle- / ⌘-click open it in a browser tab. */
  linkTo: (automationId: string) => LinkTarget;
}): ReactElement {
  const result = useAutomations();
  const rows = foldResource(result, {
    loading: () => NO_ROWS,
    error: () => NO_ROWS,
    // Never reaches the view: DataView renders the message instead.
    unavailable: () => NO_ROWS,
    ready: (d) => d,
  });

  const fields = useMemo<FieldDef<AutomationEntry>[]>(
    () => [
      {
        id: "label",
        label: "Automation",
        type: "text",
        primary: true,
        value: (r) => r.label,
        sortable: true,
      },
      {
        id: "state",
        label: "State",
        type: "enum",
        value: stateOf,
        options: [
          { value: "on", label: "On", variant: "success" },
          { value: "off", label: "Off", variant: "muted" },
        ],
        filterable: true,
        groupable: true,
      },
      {
        id: "open",
        label: "Open task",
        type: "enum",
        value: openOf,
        options: [
          { value: "open", label: "Has a task open" },
          { value: "none", label: "Nothing under way" },
        ],
        filterable: true,
        // Its open task, as the badge.
        cell: (r) => <BusyBadge entry={r} />,
        drawnValue: openOf,
      },
      {
        id: "schedule",
        label: "Runs",
        type: "multiline-text",
        value: (r) => r.trigger.words,
        cell: (r) => <ScheduleWords entry={r} />,
        filterable: false,
      },
      {
        id: "icon",
        label: "Icon",
        type: "text",
        value: (r) => r.id,
        cell: (r) => <Icon icon={r.icon} />,
        filterable: false,
      },
      {
        id: "description",
        label: "What it does",
        type: "text",
        value: (r) => r.description,
        visible: false,
      },
    ],
    [],
  );

  return (
    <DataView<AutomationEntry>
      rows={rows}
      fields={fields}
      rowKey={(r) => r.id}
      views={["list"]}
      storageKey={AUTOMATIONS_VIEW}
      readiness={result}
      selectedRowId={selectedId}
      rowActivation={(r) => linkTo(r.id)}
      searchAccessor={(r) => `${r.label} ${r.description}`}
      searchPlaceholder="Search automations…"
      place={AUTOMATION_PLACE}
      emptyState={<>No automation is installed.</>}
    />
  );
}

/** When it runs, and the next run while it is on and scheduled. */
function ScheduleWords({ entry }: { entry: AutomationEntry }): ReactElement {
  const job = useAutomationJob(entry.trigger);
  return (
    <Text variant="caption" tone="muted" className="truncate">
      {entry.trigger.words}
      {entry.enabled && entry.trigger.current === "schedule" ? (
        <NextRunWords job={job} prefix=" · " />
      ) : null}
    </Text>
  );
}

/** Its open task: the one it filed that is neither done nor dropped. */
function BusyBadge({ entry }: { entry: AutomationEntry }): ReactElement | null {
  return entry.openTaskId === null ? null : (
    <Badge variant="live">Task open</Badge>
  );
}
