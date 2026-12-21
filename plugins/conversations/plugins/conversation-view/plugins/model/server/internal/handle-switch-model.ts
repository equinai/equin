import { implement } from "@plugins/infra/plugins/endpoints/server";
import {
  assertChoiceLaunchable,
  requireModel,
} from "@plugins/conversations/plugins/model-provider/core";
import { getModelCatalog } from "@plugins/conversations/plugins/model-provider/plugins/catalog/server";
import { setConversationsModel } from "@plugins/tasks/plugins/tasks-core/server";
import { switchConversationsModel } from "../../core";

export const handleSwitchModel = implement(
  switchConversationsModel,
  async ({ body }) => {
    const catalog = getModelCatalog();
    assertChoiceLaunchable(body.model, catalog);
    const model = requireModel(body.model, catalog);
    const moved = await setConversationsModel(body.conversationIds, model);
    return { model, moved };
  },
);
