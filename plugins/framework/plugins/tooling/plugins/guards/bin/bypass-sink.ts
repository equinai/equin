import {
  NOTED_MAX_PENDING,
  NOTED_OUTBOX_KIND,
  guardBypassRecord,
} from "@plugins/auth/plugins/privileged-access/plugins/noted/plugins/record/core";
import { readEnv } from "@plugins/infra/plugins/launcher/plugins/env-names/core";
import { fileReportFromProcess } from "@plugins/reports/plugins/outbox/plugins/file/core";
import { conversationIdKind } from "@plugins/tasks/plugins/task-ids/core";
import type { BypassSink } from "../core/runner";

/**
 * The conversation the agent runs as: delivered by an app launch, absent in a
 * human session. A value that is not a conversation id is read as none — the
 * reader would refuse the whole record over it, and the bypass is worth
 * keeping without it.
 */
function conversationId(): string | null {
  const parsed = conversationIdKind.schema.safeParse(
    readEnv("CONVERSATION_ID"),
  );
  return parsed.success ? parsed.data : null;
}

/**
 * The real sink: one Noted record per used bypass, written into the report
 * outbox for main to keep (`privileged-access/noted`). No server is asked, so
 * it works with main down. A write the outbox refuses (it already holds
 * NOTED_MAX_PENDING entries of any kind) or fails comes back as unrecorded,
 * with why: the bypass stands either way.
 *
 * `dir` is for tests; the hook takes the declared outbox.
 */
export function outboxBypassSink(opts: { dir?: string } = {}): BypassSink {
  return {
    async note(bypass) {
      const record = guardBypassRecord({
        ...bypass,
        conversationId: conversationId(),
      });
      const filed = await fileReportFromProcess(
        {
          kind: NOTED_OUTBOX_KIND,
          message: record.subject,
          data: record,
          // A note is about a call, not about code: no commit to stamp, and
          // no git spawn on the hook's path for one.
          commit: null,
        },
        { ...opts, maxPending: NOTED_MAX_PENDING },
      );
      switch (filed.outcome) {
        case "written":
          return { recorded: true };
        case "refused":
          return {
            recorded: false,
            why: `the report outbox already holds ${filed.pending} entries main has not drained`,
          };
        case "failed":
          return {
            recorded: false,
            why:
              filed.error instanceof Error
                ? filed.error.message
                : String(filed.error),
          };
      }
    },
  };
}
