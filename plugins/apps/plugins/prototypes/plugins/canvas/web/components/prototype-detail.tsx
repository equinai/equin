import type { ReactElement, ReactNode } from "react";
import {
  matchResource,
  ResourceErrorInline,
} from "@plugins/network/plugins/live/plugins/live-state/web";
import { useLive } from "@plugins/network/plugins/live/web";
import { Loading } from "@plugins/primitives/plugins/loading/web";
import { PaneChrome } from "@plugins/primitives/plugins/pane/web";
import { yieldClass } from "@plugins/primitives/plugins/css/plugins/yield/web";
import { Pin } from "@plugins/primitives/plugins/css/plugins/pin/web";
import { Surface } from "@plugins/primitives/plugins/css/plugins/surface/web";
import { Badge } from "@plugins/primitives/plugins/css/plugins/badge/web";
import { Text } from "@plugins/primitives/plugins/css/plugins/text/web";
import { Markdown } from "@plugins/primitives/plugins/markdown/web";
import {
  Inset,
  Stack,
} from "@plugins/primitives/plugins/css/plugins/spacing/web";
import {
  prototypeMeta,
  type PrototypeMeta,
} from "@plugins/apps/plugins/prototypes/plugins/files/core";
import { restorePrototype } from "@plugins/apps/plugins/prototypes/plugins/state/core";
import { usePrototypeState } from "@plugins/apps/plugins/prototypes/plugins/state/web";
import { useEndpointMutation } from "@plugins/infra/plugins/endpoints/web";
import {
  Button,
  cn,
  ControlSizeProvider,
} from "@plugins/primitives/plugins/css/plugins/ui-kit/web";
import { RelativeTime } from "@plugins/primitives/plugins/relative-time/web";
import { prototypeDetailPane } from "../panes";
import { PrototypeDetailProvider, usePrototypeDetail } from "../context";
import { Canvas } from "./canvas";
import { symbol } from "@plugins/ui/plugins/icons/core";
import { Icon } from "@plugins/ui/plugins/icons/web";

const warningIcon = symbol("warning");
const deleteIcon = symbol("delete");

/**
 * The detail pane: the prototype's canvas of frames, running edge to edge under
 * its header — drawn as a floating card over the canvas's top-left corner
 * (`PaneChrome header="card"`). The header's controls (copy id, pin, Done)
 * are NOT rendered here — they are contributions to
 * `prototypeDetailPane.Actions`, so any plugin can add to the header. The state
 * they share lives in {@link PrototypeDetailProvider}, which wraps `PaneChrome`
 * so the header renders inside it. The canvas is remembered for this pane
 * instance, so a reload reopens it as it was. The URL's `;variant=` key, when
 * present, is the variant frame A shows (a link to one variant), and its
 * `;scene=` key the scene frame A opens on.
 */
export function PrototypeDetail(): ReactElement {
  const { name, variant, scene } = prototypeDetailPane.useParams();
  const instance = prototypeDetailPane.useRouteEntry()?.uuid;
  const setParams = prototypeDetailPane.useSetParams();
  return (
    <PrototypeDetailProvider
      name={name}
      remember={instance}
      url={{
        variant,
        scene,
        // A pick or a scene is not a navigation: the entry is rewritten, not
        // pushed.
        onChange: (next) =>
          setParams(
            {
              name,
              ...(next.variant === undefined ? {} : { variant: next.variant }),
              ...(next.scene === undefined ? {} : { scene: next.scene }),
            },
            { replace: true },
          ),
      }}
    >
      <PaneChrome pane={prototypeDetailPane} header="card">
        <PrototypeCanvas />
      </PaneChrome>
    </PrototypeDetailProvider>
  );
}

/**
 * The pane's header name, as a trail: `Prototypes / <title>` — the app in the
 * faint ink, a fainter `/`, then the prototype's own `<title>` at the title's
 * weight, the one part that ellipsizes. The app and the `/` step aside on a
 * narrow window (the title keeps the room). Never `name`, a minted id that says
 * nothing to a person: loading while its meta loads, and the id,
 * monospaced, only when there is no such folder (the one case it is the only
 * true thing left to say).
 */
export function PrototypeTitle(): ReactNode {
  const { name } = prototypeDetailPane.useParams();
  const result = useLive(prototypeMeta, { name });
  const unknown = <span className="font-mono">{name}</span>;
  return (
    <Stack
      direction="row"
      gap="sm"
      align="center"
      className={cn(yieldClass("x"), "px-xs")}
    >
      <span className="font-normal text-faint-foreground max-[1150px]:hidden">
        Prototypes
      </span>
      <span
        aria-hidden
        className="font-normal text-faint-foreground/55 max-[1150px]:hidden"
      >
        /
      </span>
      <Text>
        {matchResource(result, {
          loading: () => <Loading variant="text" />,
          error: () => unknown,
          ready: (answer) =>
            answer.kind === "found" ? answer.value.title : unknown,
        })}
      </Text>
    </Stack>
  );
}

/**
 * The pane body. Each meta carries its `rev`, the live frames' cache-bust.
 */
function PrototypeCanvas(): ReactNode {
  const { name } = usePrototypeDetail();
  return matchResource(useLive(prototypeMeta, { name }), {
    loading: () => <Loading variant="block" />,
    ready: (answer) => {
      if (answer.kind === "no-such-prototype") {
        return (
          <Text as="div" variant="body" tone="muted" className="p-lg">
            Prototype not found.
          </Text>
        );
      }
      const meta = answer.value;
      return (
        // positioning host for the problem card floated over the canvas's corner
        <div className="relative h-full">
          <Canvas meta={meta} />
          <Pin to="bottom-left" offset="md">
            <Stack direction="col" gap="sm" align="start">
              <DeletedBanner name={meta.name} />
              <ProblemBanner meta={meta} />
            </Stack>
          </Pin>
        </div>
      );
    },
  });
}

/**
 * "Deleted 3 days ago · Restore", over the canvas's bottom-left corner, while
 * the prototype is deleted. A deleted prototype is still a prototype — its
 * folder, versions and picks untouched — so its canvas opens as ever (from
 * the Trash, a link, Back) and says so here. Nothing while its state is
 * unknown: no claim either way. A failed read says so inline, so a broken
 * state read is never silently taken as "not deleted".
 */
function DeletedBanner({ name }: { name: string }): ReactNode {
  const state = usePrototypeState(name);
  const mutation = useEndpointMutation(restorePrototype);
  return matchResource(state, {
    loading: () => null,
    error: (error) => (
      <Surface level="float">
        <Inset pad="sm">
          <ResourceErrorInline
            variant="inline"
            subject="whether it was deleted"
            error={error}
            refetch={state.refetch}
          />
        </Inset>
      </Surface>
    ),
    ready: ({ deletedAt }) => {
      if (deletedAt === null) return null;
      return (
        <Surface level="float">
          <Inset pad="sm">
            <Stack direction="row" gap="sm" align="center">
              <Badge variant="failed" icon={<Icon icon={deleteIcon} />}>
                Deleted <RelativeTime date={deletedAt} />
              </Badge>
              <ControlSizeProvider size="sm">
                <Button
                  variant="outline"
                  onClick={() => mutation.mutate({ params: { name } })}
                >
                  Restore
                </Button>
              </ControlSizeProvider>
            </Stack>
          </Inset>
        </Surface>
      );
    },
  });
}

/**
 * What is wrong with this prototype's folder, floated over the canvas's
 * bottom-left corner (the header card holds the top), under the deleted
 * notice when there is one. Prototypes are user
 * content, not code, so the self-contained contract is enforced when the
 * folder is read and reported here — in front of the person who just wrote it.
 * Each line goes through the inline-text walkers, so a prototype id a problem
 * names (another prototype's folder) reads as that prototype's chip — its
 * title, opening it.
 */
function ProblemBanner({ meta }: { meta: PrototypeMeta }): ReactElement | null {
  if (meta.problems.length === 0) return null;
  return (
    <Surface level="float">
        <Inset pad="sm">
          <Stack direction="col" gap="2xs">
          <Badge variant="attention" icon={<Icon icon={warningIcon} />}>
              {meta.problems.length === 1
                ? "1 problem with this folder"
                : `${String(meta.problems.length)} problems with this folder`}
            </Badge>
            {meta.problems.map((p) => (
              <Text
                key={`${p.path}:${p.detail}`}
                as="div"
                variant="caption"
                tone="muted"
              >
              <Markdown inline>
                {p.path === "" ? p.detail : `${p.path} — ${p.detail}`}
              </Markdown>
              </Text>
            ))}
          </Stack>
        </Inset>
    </Surface>
  );
}
