import { defineExternalService } from "@plugins/integrations/plugins/billing/server";
import { NOTION_API } from "../../shared";

/** Notion's public API: the client over the shared spec (`NOTION_API`). */
export const notionService = defineExternalService(NOTION_API);
