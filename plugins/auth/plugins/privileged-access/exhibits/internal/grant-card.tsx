import type { ReactNode } from "react";
import { SectionCard } from "@plugins/primitives/plugins/section-card/web";
import { Stack } from "@plugins/primitives/plugins/css/plugins/spacing/web";
import { Text } from "@plugins/primitives/plugins/css/plugins/text/web";
import type { PrivilegedGrantRow } from "../../core";
import { GrantCardView } from "../../web/components/grant-card";
import type { Ceremony } from "../../web/internal/grant-answer";
import {
  ALWAYS,
  APPROVED,
  APPROVED_OPEN,
  BOX,
  MAIN_OPEN,
  permissionOf,
  RUN_ASKED,
  RUN_DONE,
  RUN_OPEN,
  STOP_ASKED,
} from "./fixtures";

const noop = async () => {};

function Case({
  name,
  grant,
  ceremony,
  writes = null,
}: {
  name: string;
  grant: PrivilegedGrantRow;
  ceremony: Ceremony["kind"];
  writes?: ReactNode;
}) {
  return (
    <SectionCard title={name} defaultOpen>
      <GrantCardView
        grant={grant}
        permission={permissionOf(grant)}
        answer={{
          kind: "ready",
          ceremony,
          approve: noop,
          always: grant.permission === APPROVED.permission ? noop : null,
          deny: noop,
        }}
        onClose={noop}
        writes={writes}
      />
    </SectionCard>
  );
}

/** One request's card at both levels: waiting (a click, Touch ID, the first passkey) and open. */
export default function GrantCardExhibit() {
  return (
    <Stack gap="lg">
      <Case
        name="Approved: a click, once or for good"
        grant={APPROVED}
        ceremony="click"
      />
      <Case name="Signed: Touch ID" grant={BOX} ceremony="touch-id" />
      <Case
        name="Signed, before the first passkey"
        grant={BOX}
        ceremony="first-passkey"
      />
      <Case name="Always allowed" grant={ALWAYS} ceremony="click" />
      <Case name="Approved, open" grant={APPROVED_OPEN} ceremony="click" />
      <Case
        name="Signed, open, each write counted"
        grant={MAIN_OPEN}
        ceremony="touch-id"
        writes={
          <Text as="p" variant="caption" className="font-mono">
            POST /api/backup/run (tool)
          </Text>
        }
      />
      <Case name="One command" grant={RUN_ASKED} ceremony="touch-id" />
      <Case name="One command, running" grant={RUN_OPEN} ceremony="touch-id" />
      <Case name="One command, done" grant={RUN_DONE} ceremony="touch-id" />
      <Case name="Processes to stop" grant={STOP_ASKED} ceremony="click" />
    </Stack>
  );
}
