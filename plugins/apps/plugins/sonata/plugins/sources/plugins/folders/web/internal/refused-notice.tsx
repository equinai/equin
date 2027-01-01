import { useEndpointMutation } from "@plugins/infra/plugins/endpoints/web";
import { useLive } from "@plugins/network/plugins/live/web";
import { ResourceErrorInline } from "@plugins/network/plugins/live/plugins/live-state/web";
import { Text } from "@plugins/primitives/plugins/css/plugins/text/web";
import { Button } from "@plugins/primitives/plugins/css/plugins/ui-kit/web";
import { symbol } from "@plugins/ui/plugins/icons/core";
import { dismissRefusedSongFile, refusedSongFiles } from "../../shared/refused";
import { NoticeCard, NoticeRow, NoticeText } from "./folder-notice";
import { FolderPath } from "./folder-path";

const warningIcon = symbol("warning");

/**
 * The library's notice about files of the watched folders no song could be
 * made of (`Library.Notice`): which file, where, and why. A row leaves by
 * itself once the file is fixed or deleted, or when the user dismisses it.
 * Nothing while there is none, or before it is known.
 */
export function RefusedFilesNotice() {
  const refused = useLive(refusedSongFiles);
  if (refused.status === "loading") return null;
  if (refused.status === "error")
    return <ResourceErrorInline error={refused.error} variant="inline" />;
  if (refused.data.length === 0) return null;
  return (
    <NoticeCard>
      {refused.data.map((file) => (
        <RefusedFileRow key={file.path} path={file.path} reason={file.reason} />
      ))}
      {refused.canGrow || refused.growing ? (
        <Button
          variant="ghost"
          loading={refused.growing}
          onClick={refused.loadMore}
        >
          Show more
        </Button>
      ) : null}
    </NoticeCard>
  );
}

function RefusedFileRow({ path, reason }: { path: string; reason: string }) {
  const dismiss = useEndpointMutation(dismissRefusedSongFile);
  const cut = path.lastIndexOf("/");
  return (
    <NoticeRow icon={warningIcon}>
      <NoticeText>
        <Text variant="heading">
          Sonata couldn't import <b>{path.slice(cut + 1)}</b>
        </Text>
        <FolderPath path={path.slice(0, cut) || "/"} />
        <Text variant="label" tone="muted" className="font-normal text-pretty">
          {reason.charAt(0).toUpperCase() + reason.slice(1)}
        </Text>
      </NoticeText>
      <Button
        shape="pill"
        variant="ghost"
        onClick={() => dismiss.mutateAsync({ body: { path } })}
        tooltip="Hide this until the file changes"
      >
        Dismiss
      </Button>
    </NoticeRow>
  );
}
