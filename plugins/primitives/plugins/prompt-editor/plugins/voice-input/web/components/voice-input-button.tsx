import { useState } from "react";
import { useConfigResult, useSetConfig } from "@plugins/config_v2/web";
import { foldResource } from "@plugins/network/plugins/live/plugins/live-state/web";
import {
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSection,
} from "@plugins/primitives/plugins/css/plugins/ui-kit/web";
import { lazyComponent } from "@plugins/primitives/plugins/lazy-component/web";
import {
  CursorAnchoredMenu,
  type CursorAnchor,
} from "@plugins/primitives/plugins/overlay/plugins/cursor-menu/web";
import type { VoiceInputProps } from "./voice-input-props";
import { VOICE_INPUT_ENGINES, voiceInputConfig } from "../../core";
import { BrowserVoiceButton } from "./browser-voice-button";

// The on-device engine's code (the microphone worklet, the session socket)
// is its own chunk: a page that never opted in never loads it.
const LocalVoiceButton = lazyComponent(() => import("./local-voice-button"), {
  fallback: null,
});

/**
 * The mic: the engine the Voice input engine setting picks. A right click
 * opens a menu switching that setting — the same one Settings → Config shows.
 */
export function VoiceInputButton(props: VoiceInputProps) {
  const config = useConfigResult(voiceInputConfig);
  const setConfig = useSetConfig(voiceInputConfig);
  const [menu, setMenu] = useState<CursorAnchor | null>(null);
  const engine = foldResource(config, {
    loading: () => null,
    error: () => null,
    ready: (values) => values.engine,
  });
  if (engine === null) return null;
  return (
    // `contents`: no box of its own, so the mic stays a direct item of the
    // action row; it only catches the right click.
    <span
      className="contents"
      onContextMenu={(e) => {
        e.preventDefault();
        setMenu({ x: e.clientX, y: e.clientY });
      }}
    >
      {engine === "local" ? (
        <LocalVoiceButton {...props} />
      ) : (
        <BrowserVoiceButton {...props} />
      )}
      <CursorAnchoredMenu anchor={menu} onClose={() => setMenu(null)}>
        <DropdownMenuSection label="Voice input engine">
          <DropdownMenuRadioGroup
            value={engine}
            onValueChange={(value: string) => setConfig("engine", value)}
          >
            {VOICE_INPUT_ENGINES.map((option) => (
              <DropdownMenuRadioItem key={option.value} value={option.value}>
                {option.label}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuSection>
      </CursorAnchoredMenu>
    </span>
  );
}
