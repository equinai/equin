import { z } from "zod";
import { defineEndpoint } from "@plugins/infra/plugins/endpoints/core";
import { cappedList } from "@plugins/packages/plugins/list-bound/core";
import {
  ConversationModelSchema,
  ModelChoiceSchema,
} from "@plugins/conversations/plugins/model-provider/core";

/** The most conversations one switch may name (every open one: ~60 on main). */
export const SWITCH_MODEL_MAX = 1000;

/**
 * Switch conversations — one, or every open one of a family — to `model`: a
 * family ("opus": its version current now) or a pinned version. Their agents
 * run on it from the next message (a busy one from the first after it rests).
 * Answers the version switched to and how many moved; a retired or unknown
 * version is a 400 naming what to pick instead.
 */
export const switchConversationsModel = defineEndpoint({
  route: "POST /api/conversations/switch-model",
  body: z.object({
    conversationIds: cappedList(z.string(), { max: SWITCH_MODEL_MAX }),
    model: ModelChoiceSchema,
  }),
  response: z.object({ model: ConversationModelSchema, moved: z.number() }),
});
