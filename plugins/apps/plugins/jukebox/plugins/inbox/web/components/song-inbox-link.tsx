import type { ReactNode } from "react";
import { useOpenPane } from "@plugins/primitives/plugins/pane/web";
import {
  SongLinkButton,
  type SongLinkProps,
} from "@plugins/apps/plugins/jukebox/plugins/player/web";
import { inboxPane } from "./inbox-pane";

/** A song not filed yet lives in the Inbox: the player bar's title opens it. */
export function SongInboxLink({ children }: SongLinkProps): ReactNode {
  const openPane = useOpenPane();
  return (
    <SongLinkButton
      link={openPane.to(inboxPane, {}, { mode: "root" })}
      title="Open Inbox"
    >
      {children}
    </SongLinkButton>
  );
}
