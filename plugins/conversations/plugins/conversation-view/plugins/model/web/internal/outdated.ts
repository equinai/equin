import {
  modelMeta,
  normalizeModel,
  type ConversationModel,
} from "@plugins/conversations/plugins/model-provider/core";

/** The ids of the conversations on another version of `current`'s family. */
export function outdatedIds(
  conversations: readonly { id: string; model: string }[],
  current: ConversationModel,
): string[] {
  const { family } = modelMeta(current);
  return conversations
    .filter((c) => {
      const model = normalizeModel(c.model);
      return model !== current && modelMeta(model).family === family;
    })
    .map((c) => c.id);
}
