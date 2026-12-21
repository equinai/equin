import { useState } from "react";
import { conversationRoute } from "@plugins/conversations/core";
import { agentManagerApp } from "@plugins/apps/plugins/agent-manager/plugins/shell/core";
import { useAppLinkProps } from "@plugins/apps-core/plugins/tabs/web";
import {
  ControlPanel,
  ControlPanelPopover,
} from "@plugins/primitives/plugins/css/plugins/control-panel/web";
import { Fill } from "@plugins/primitives/plugins/css/plugins/fill/web";
import { Row } from "@plugins/primitives/plugins/css/plugins/row/web";
import { Stack } from "@plugins/primitives/plugins/css/plugins/spacing/web";
import { Text } from "@plugins/primitives/plugins/css/plugins/text/web";
import { IconButton } from "@plugins/primitives/plugins/icon-button/web";
import { symbol } from "@plugins/ui/plugins/icons/core";
import {
  useAwayVoices,
  type AwayVoice,
} from "../internal/voice-sessions-store";

const waveIcon = symbol("graphic-eq");
const stopIcon = symbol("stop");

/**
 * The global action bar's away voice: shown only while a conversation the
 * user left is still finishing its reply aloud. Its popover names the
 * conversation (Open goes back to it) and stops the voice.
 */
export function VoiceAwayButton() {
  const away = useAwayVoices();
  const [open, setOpen] = useState(false);
  if (away.length === 0) return null;
  const titles = away.map(titleOf).join(", ");
  return (
    <ControlPanelPopover
      open={open}
      onOpenChange={setOpen}
      align="end"
      side="bottom"
      label="Voice still speaking"
      trigger={
        <IconButton
          icon={waveIcon}
          label={`Reading aloud: ${titles}`}
          variant={open ? "secondary" : "ghost"}
          className="text-primary-text"
        />
      }
    >
      <ControlPanel aria-label="Voice still speaking">
        <ControlPanel.Section label="Finishing the reply aloud">
          {away.map((voice) => (
            <AwayRow
              key={voice.conversation.id}
              voice={voice}
              onLeave={() => setOpen(false)}
            />
          ))}
        </ControlPanel.Section>
      </ControlPanel>
    </ControlPanelPopover>
  );
}

function AwayRow({
  voice,
  onLeave,
}: {
  voice: AwayVoice;
  onLeave: () => void;
}) {
  const appLinkProps = useAppLinkProps();
  const link = appLinkProps(
    conversationRoute.link(agentManagerApp, {
      convId: voice.conversation.id,
    }),
  );
  return (
    <Stack direction="row" gap="xs" align="center">
      <Fill>
        <Row
          {...link}
          onClick={(e) => {
            link.onClick(e);
            onLeave();
          }}
          title="Open the conversation"
        >
          <Text variant="label" className="line-clamp-2">
            {titleOf(voice)}
          </Text>
        </Row>
      </Fill>
      <IconButton
        icon={stopIcon}
        label="Stop the voice"
        tooltip="Stop the voice"
        onClick={() => voice.silence()}
      />
    </Stack>
  );
}

function titleOf(voice: AwayVoice): string {
  return voice.conversation.title?.trim() || voice.conversation.id;
}
