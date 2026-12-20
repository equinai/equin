import { implementMachine } from "@plugins/infra/plugins/endpoints/machine";
import { readYoutubeList } from "../../core";
import { beginYoutubeListRead } from "../../server";
import { youtubeListJob } from "./read-job";

export const handleReadYoutubeList = implementMachine(
  readYoutubeList,
  async ({ body }) => {
    const begun = await beginYoutubeListRead(body.listId, body.refresh);
    if (begun === "start")
      await youtubeListJob.enqueue({ listId: body.listId });
    return { kind: begun === "fresh" ? "fresh" : "started" };
  },
);
