import { HttpError } from "@plugins/infra/plugins/endpoints/server";
import { checkOembed } from "@plugins/integrations/plugins/youtube/plugins/oembed/server";
import { parseUrl } from "@plugins/packages/plugins/floor-compat/core";
import { songSourceOf } from "../../core";

/**
 * What a pasted link is called, when the person adding it gave no title: a
 * YouTube video's own title (oEmbed), else the link's last path part made
 * readable ("my-song_live" → "my song live"), else its host. A YouTube video
 * oEmbed cannot name (gone, private, YouTube unreachable) is refused with the
 * reason, so the caller can type a title instead.
 */
export async function titleOfLink(url: string): Promise<string> {
  const link = songSourceOf(url);
  if (link === null) throw new HttpError(400, `Not a link: ${url}`);
  if (link.youtubeId !== null) {
    const check = await checkOembed(link.youtubeId);
    if (check.kind === "unreachable") {
      throw new HttpError(
        502,
        `YouTube did not answer for this video's title (${check.reason}): give it a title`,
      );
    }
    if (check.meta?.kind !== "read") {
      throw new HttpError(
        422,
        `YouTube has no title for this video (HTTP ${check.code}): it may be gone or private — give it a title`,
      );
    }
    return check.meta.title;
  }
  const parsed = parseUrl(url);
  if (parsed === null) throw new HttpError(400, `Not a link: ${url}`);
  const last = parsed.pathname.split("/").filter(Boolean).at(-1);
  const words =
    last === undefined
      ? ""
      : decodeURIComponent(last)
          .replace(/\.[a-z0-9]{2,4}$/i, "")
          .replace(/[-_+]+/g, " ")
          .trim();
  return words === "" ? parsed.hostname.replace(/^www\./, "") : words;
}
