import type { PluginDefinition } from "@plugins/framework/plugins/web-sdk/core";
import { symbol } from "@plugins/ui/plugins/icons/core";
import { JsonlViewerTool } from "@plugins/conversations/plugins/conversation-view/plugins/jsonl-viewer/plugins/tool-call/web";
import { EditTaskInputSchema, EditTaskView } from "./components/edit-task-view";
import { DropTaskInputSchema, DropTaskView } from "./components/drop-task-view";
import { TaskTreeInputSchema, TaskTreeView } from "./components/task-tree-view";
import { BacklogInputSchema, BacklogView } from "./components/backlog-view";
import {
  ListAgentsInputSchema,
  ListAgentsView,
} from "./components/list-agents-view";
import {
  MessageAgentInputSchema,
  MessageAgentView,
} from "./components/message-agent-view";
import {
  ListDecisionsInputSchema,
  ListDecisionsView,
  OpenDecisionInputSchema,
  ReadDecisionInputSchema,
  ReadDecisionView,
  OpenDecisionView,
  UpdateDecisionInputSchema,
  UpdateDecisionView,
} from "./components/decision-views";
import { TurnForInputSchema, TurnForView } from "./components/turn-for-view";
import {
  AdoptTaskInputSchema,
  AdoptTaskView,
  RouteTaskInputSchema,
  RouteTaskView,
} from "./components/session-task-views";
import {
  BecomeSupervisorInputSchema,
  BecomeSupervisorView,
} from "./components/become-supervisor-view";
import {
  CloseTaskInputSchema,
  CloseTaskView,
} from "./components/close-task-view";
import {
  SubmitOutcomeReportInputSchema,
  SubmitOutcomeReportView,
} from "./components/outcome-report-view";
import {
  ReadEventMessageInputSchema,
  ReadEventMessageView,
} from "./components/event-message-view";

export default {
  description:
    "Renders the task-orchestration MCP tool calls an agent manages its task tree with: edit_task (the task's chip and the edit in words — renamed, track, prerequisites added or removed, armed or disarmed, handed to a background supervisor; inside, one line per field the call set, from an exhaustive per-field table, so no edit is ever hidden; the schema is strict, so a field this view does not know falls back to the generic card with the raw input), drop_task (the dropped task's chip), task_tree (the tree as the agent read it — status icon, title, track and start words, indented, each row opening the task), list_agents (each agent's standing dot, task title and standing, each row opening its conversation), backlog (a background supervisor's waiting tasks as it read them — status icon, title, held or blocked and the track when not main, each row opening the task; the counts by standing in the row), message_agent (the recipient's chip, the message's first line, then the message and how it was delivered), close_task (the task's chip and its result: closed, nothing to close or refused), open_decision (the decision's chip, its label and question in the row; inside, its state pill, question, options with the recommended one marked, and its body), update_decision (the decision's chip and what the update did — closed, noted, replied…; inside, the new state, outcome, reply, note and any rewritten text), list_decisions (the count and hidden closed ones in the row; inside, one line per decision: its state pill, its chip opening it, where it stands and what the user last sent), read_decision (the decision's chip and state pill, where it stands; inside, the question, lineage, outcome, options, body and thread), turn_for (one line: handed back to the supervisor, or waiting on the user and what for; not recorded when `user` named nothing), become_supervisor (a Supervisor pill and the agent's reason, switched or refused; inside, the reason in full), adopt_task (the task's chip and how it was adopted — after which tasks, armed with which model or not armed) route_task (the task's chip → the background supervisor it went to), read_event_message (the event message's chip, its event and line counts; inside, its lines by stream as markdown; an unknown or no longer kept id in the error tone) and the retired submit_outcome_report (old transcripts: the report's headline and where the work stood — pushed, waiting for its push, nothing to push; inside, the report as markdown and its question). A refusal turns the card to its error tone and shows the tool's reason.",
  contributions: [
    JsonlViewerTool.Renderer({
      match: /edit_task$/,
      icon: symbol("edit"),
      input: EditTaskInputSchema,
      component: EditTaskView,
    }),
    JsonlViewerTool.Renderer({
      match: /drop_task$/,
      icon: symbol("delete"),
      input: DropTaskInputSchema,
      component: DropTaskView,
    }),
    JsonlViewerTool.Renderer({
      match: /task_tree$/,
      icon: symbol("account-tree"),
      input: TaskTreeInputSchema,
      component: TaskTreeView,
    }),
    JsonlViewerTool.Renderer({
      match: /__backlog$/,
      icon: symbol("inbox"),
      input: BacklogInputSchema,
      component: BacklogView,
    }),
    JsonlViewerTool.Renderer({
      match: /list_agents$/,
      icon: symbol("groups"),
      input: ListAgentsInputSchema,
      component: ListAgentsView,
    }),
    JsonlViewerTool.Renderer({
      match: /message_agent$/,
      icon: symbol("send"),
      input: MessageAgentInputSchema,
      component: MessageAgentView,
    }),
    JsonlViewerTool.Renderer({
      match: /close_task$/,
      icon: symbol("check-circle"),
      input: CloseTaskInputSchema,
      component: CloseTaskView,
    }),
    JsonlViewerTool.Renderer({
      match: /open_decision$/,
      icon: symbol("help"),
      input: OpenDecisionInputSchema,
      component: OpenDecisionView,
    }),
    JsonlViewerTool.Renderer({
      match: /update_decision$/,
      icon: symbol("edit"),
      input: UpdateDecisionInputSchema,
      component: UpdateDecisionView,
    }),
    JsonlViewerTool.Renderer({
      match: /list_decisions$/,
      icon: symbol("list"),
      input: ListDecisionsInputSchema,
      component: ListDecisionsView,
    }),
    JsonlViewerTool.Renderer({
      match: /read_decision$/,
      icon: symbol("help"),
      input: ReadDecisionInputSchema,
      component: ReadDecisionView,
    }),
    JsonlViewerTool.Renderer({
      match: /__turn_for$/,
      icon: symbol("reply"),
      input: TurnForInputSchema,
      component: TurnForView,
    }),
    JsonlViewerTool.Renderer({
      match: /__become_supervisor$/,
      icon: symbol("account-tree"),
      input: BecomeSupervisorInputSchema,
      component: BecomeSupervisorView,
    }),
    JsonlViewerTool.Renderer({
      match: /__adopt_task$/,
      icon: symbol("subdirectory-arrow-right"),
      input: AdoptTaskInputSchema,
      component: AdoptTaskView,
    }),
    JsonlViewerTool.Renderer({
      match: /__route_task$/,
      icon: symbol("send"),
      input: RouteTaskInputSchema,
      component: RouteTaskView,
    }),
    JsonlViewerTool.Renderer({
      match: /__read_event_message$/,
      icon: symbol("mail"),
      input: ReadEventMessageInputSchema,
      component: ReadEventMessageView,
    }),
    JsonlViewerTool.Renderer({
      match: /__submit_outcome_report$/,
      icon: symbol("article"),
      input: SubmitOutcomeReportInputSchema,
      component: SubmitOutcomeReportView,
    }),
  ],
} satisfies PluginDefinition;
