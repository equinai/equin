import { MCP_SERVER_NAME } from "@plugins/infra/plugins/mcp/core";
import { Runtime, submitTurn } from "@plugins/conversations/server";
import { refreshSections } from "@plugins/conversations/plugins/system-prompt/plugins/composer/server";
import type { SystemPromptSection } from "@plugins/conversations/plugins/system-prompt/server";
import { noticeText } from "./notice";

/** What a change notice carries: what changed, and the sections it touches. */
export interface SectionNotice {
  /** What changed, said as information only — never a request to act. */
  lead: string;
  /** The system-prompt sections the change touches. */
  pick: (section: SystemPromptSection) => boolean;
  /**
   * Send only the picked sections whose current version the agent does not
   * already follow (composer's `held`) — a prompt edit, a listing change.
   * `false` restates every picked one (a mandate change: the agent is told
   * its whole mandate again).
   */
  onlyChanged: boolean;
  /**
   * Whether the change also moves the agent's equin MCP tools (a mandate
   * change): the server is reconnected first, and the notice is sent even
   * when no picked section has anything to say — the tools changed.
   */
  reconnectMcp: boolean;
}

/**
 * Tells one live agent that the sections `notice.pick` selects changed under
 * it: its system prompt is fixed for the life of its process, so they are
 * rendered again and sent as an event turn, typed now the way a user message
 * is (a working agent reads it at its next step). An agent this backend does
 * not run (another namespace's, hibernated, or none) gets nothing — its next
 * spawn renders them anyway; nor does one none of the picked sections speaks
 * to, now or at its spawn.
 */
export async function sendSectionNotice(
  conversation: { id: string; runtime: string },
  notice: SectionNotice,
): Promise<void> {
  const { id } = conversation;
  const runtime = Runtime.get(conversation.runtime);
  if (notice.reconnectMcp) {
    const outcome = await runtime.reconnectMcp(id, MCP_SERVER_NAME);
    if (outcome === "not-running") return;
  } else if (!(await runtime.isRunning(id))) return;
  await typeSections(id, notice);
}

/**
 * Types the sections `notice.pick` selects into the conversation as an event
 * turn, without asking whether its agent runs: for an agent coming up (a
 * spawn) the turn is held and typed once it is up. Records each section as
 * held at the version sent once the turn is in.
 */
export async function typeSections(
  id: string,
  notice: Pick<SectionNotice, "lead" | "pick" | "onlyChanged"> & {
    reconnectMcp?: boolean;
  },
): Promise<void> {
  const delivery = await refreshSections(id, notice.pick, {
    onlyChanged: notice.onlyChanged,
  });
  if (delivery.sections.length === 0 && notice.reconnectMcp !== true) return;
  const text = noticeText(notice.lead, delivery.sections);
  const out = await submitTurn(id, {
    from: "app",
    kind: "event",
    text,
    typedText: text,
  });
  if (out.kind === "not-found")
    throw new Error(`section notice: conversation ${id} not found`);
  // Stopped (it closed as its turn ended): nobody to tell — a resume's spawn
  // renders the sections anew. Nothing was handed over.
  if (out.kind === "stopped") return;
  await delivery.markDelivered();
}

/** Types `text` into a live agent this backend runs, as an event turn; one it
 * does not run (another namespace's, hibernated, none) gets nothing. */
export async function sendNote(
  conversation: { id: string; runtime: string },
  text: string,
): Promise<void> {
  const { id } = conversation;
  if (!(await Runtime.get(conversation.runtime).isRunning(id))) return;
  const out = await submitTurn(id, {
    from: "app",
    kind: "event",
    text,
    typedText: text,
  });
  if (out.kind === "not-found")
    throw new Error(`note: conversation ${id} not found`);
  // Stopped since `isRunning`: as for an agent not running, it gets nothing.
  if (out.kind === "stopped") return;
}
