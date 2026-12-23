import type { ReactElement } from "react";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@plugins/primitives/plugins/css/plugins/ui-kit/web";
import { paintClass } from "@plugins/primitives/plugins/css/plugins/badge/core";
import { rowOrStale } from "@plugins/network/plugins/live/web";
import { useEndpointMutation } from "@plugins/infra/plugins/endpoints/web";
import { useToast } from "@plugins/shell/plugins/notifications/web";
import { conversationPane } from "@plugins/conversations/plugins/conversation-view/web";
import { HeaderChip } from "@plugins/conversations/plugins/conversation-view/plugins/header/web";
import {
  useActiveConversations,
  useConversationById,
} from "@plugins/conversations/web";
import {
  choiceLabel,
  modelMeta,
  normalizeModel,
  resolveModel,
  type ConversationModel,
  type ModelChoice,
  type ModelTier,
} from "@plugins/conversations/plugins/model-provider/core";
import {
  ModelChoiceLabel,
  useModelCatalog,
  useVisibleModels,
} from "@plugins/conversations/plugins/model-provider/web";
import { switchConversationsModel } from "../../core";
import { outdatedIds } from "../internal/outdated";

type SwitchModel = (
  conversationIds: readonly string[],
  model: ModelChoice,
) => void;

/** Switch conversations to a model and say when it applies; a failure toasts by itself. */
function useSwitchModel(): SwitchModel {
  const toast = useToast();
  const { mutate } = useEndpointMutation(switchConversationsModel);
  return (conversationIds, model) =>
    mutate(
      { body: { conversationIds: [...conversationIds], model } },
      {
        onSuccess: (done) => {
          const { label } = modelMeta(done.model);
          toast({
            type: "model-switch",
            category: "conversations",
            title:
              conversationIds.length === 1
                ? `Switched to ${label}`
                : `Switched ${done.moved} conversations to ${label}`,
            description:
              "It applies from the next message. An agent still working finishes on its current model.",
            variant: "success",
          });
        },
      },
    );
}

/**
 * The conversation's model as a header chip; its menu switches it. A switch
 * applies from the next message, so nothing running is interrupted.
 */
export function ModelChip(): ReactElement | null {
  const { convId } = conversationPane.useParams();
  const conversation = rowOrStale(useConversationById(convId));
  if (!conversation) return null;
  return (
    <ModelMenu
      conversationId={convId}
      model={normalizeModel(conversation.model)}
    />
  );
}

function ModelMenu({
  conversationId,
  model,
}: {
  conversationId: string;
  model: ConversationModel;
}): ReactElement {
  const choices = useVisibleModels();
  const catalog = useModelCatalog();
  const switchTo = useSwitchModel();
  const upgrade = useFamilyUpgrade(model);
  const { label } = modelMeta(model);
  const runs = (choice: ModelChoice): boolean => {
    if (catalog.status !== "ready") return false;
    const resolved = resolveModel(choice, catalog.data);
    return resolved.ok && resolved.model === model;
  };
  return (
    <DropdownMenu>
      {/* The neutral header chip: the palette's `chip` fill (default `muted`,
          the badge fill it always had) and `subtle` text (default muted). */}
      <DropdownMenuTrigger
        render={
          <HeaderChip
            as="button"
            aria-label={`Model: ${label}`}
            colorClass={paintClass(
              "bg-chip text-subtle-foreground border-border",
            )}
          >
            {label}
          </HeaderChip>
        }
      />
      <DropdownMenuContent align="end">
        {choices.map((choice) => (
          <DropdownMenuCheckboxItem
            key={choice}
            checked={runs(choice)}
            disabled={runs(choice)}
            // Checkbox, not radio: a family and its pinned version can both be
            // what runs. Picking one is still the whole job, so it closes.
            closeOnClick
            onCheckedChange={() => switchTo([conversationId], choice)}
          >
            <ModelChoiceLabel choice={choice} />
          </DropdownMenuCheckboxItem>
        ))}
        {upgrade && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onClick={() => switchTo(upgrade.ids, upgrade.family)}
            >
              {upgrade.label}
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Every open conversation of one family that is not on its current version. */
interface FamilyUpgrade {
  family: ModelTier;
  ids: string[];
  /** "Upgrade 51 open Opus conversations to 5.6". */
  label: string;
}

/** The upgrade `model`'s family has to offer: null with none, or while a read has not answered. */
function useFamilyUpgrade(model: ConversationModel): FamilyUpgrade | null {
  const catalog = useModelCatalog();
  const open = useActiveConversations();
  if (catalog.status !== "ready" || open.status !== "ready") return null;
  const { family } = modelMeta(model);
  const current = catalog.data.current[family];
  const ids = outdatedIds(open.data, current);
  if (ids.length === 0) return null;
  const noun = ids.length === 1 ? "conversation" : "conversations";
  return {
    family,
    ids,
    label: `Upgrade ${ids.length} open ${choiceLabel(family)} ${noun} to ${modelMeta(current).version}`,
  };
}
