import {
  Fragment,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
} from "react";
import {
  Button,
  cn,
  ControlSizeProvider,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
  Popover,
  PopoverContent,
  PopoverTrigger,
  SURFACE_LEVELS,
  Textarea,
  WithTooltip,
} from "@plugins/primitives/plugins/css/plugins/ui-kit/web";
import { Text } from "@plugins/primitives/plugins/css/plugins/text/web";
import { Theme } from "@plugins/primitives/plugins/css/plugins/theme-boundary/web";
import { subThemeScope } from "@plugins/primitives/plugins/css/plugins/ui-kit/core";
import { studioComposerTheme } from "../internal/composer-theme";
import { Line } from "@plugins/primitives/plugins/css/plugins/line/web";
import { Fill } from "@plugins/primitives/plugins/css/plugins/fill/web";
import { IconButton } from "@plugins/primitives/plugins/icon-button/web";
import { Cluster } from "@plugins/primitives/plugins/css/plugins/cluster/web";
import { Stack } from "@plugins/primitives/plugins/css/plugins/spacing/web";
import { UploadDropzone } from "@plugins/infra/plugins/attachments/plugins/upload-dropzone/web";
import { submitKept } from "@plugins/primitives/plugins/kept-state/web";
import { symbol } from "@plugins/ui/plugins/icons/core";
import { Icon } from "@plugins/ui/plugins/icons/web";
import { useClockParam, useLive } from "@plugins/network/plugins/live/web";
import { foldResource } from "@plugins/network/plugins/live/plugins/live-state/web";
import {
  EndpointError,
  getEndpointErrorMessage,
  useFetchEndpoint,
  type FetchEndpoint,
} from "@plugins/infra/plugins/endpoints/web";
import { PLAIN_GESTURE } from "@plugins/primitives/plugins/link-gesture/core";
import { useOpenPane } from "@plugins/primitives/plugins/pane/web";
import {
  MAX_IMAGE_REFERENCES,
  createImageRequestEndpoint,
  imageGenSpend,
  IMAGE_GEN_SPEND_MONTH,
  type ImageReference,
} from "@plugins/media/plugins/image-gen/plugins/images/core";
import {
  ASPECT_RATIOS,
  closestAspectRatio,
  estimateCostUsd,
  requestMisfits,
  type CostEstimate,
  type GenerationSettings,
  type ImageModel,
  type ImageModelId,
  type AspectRatio,
} from "@plugins/media/plugins/image-gen/plugins/providers/core";
import {
  canvasPane,
  formatUsd,
  pairKey,
  pairLabel,
  SmallPicture,
  type ModelAccess,
  type ModelPair,
} from "@plugins/apps/plugins/image-studio/plugins/canvas/web";
import {
  attachmentReference,
  toImageReference,
  usePromptDraft,
  type DraftReference,
} from "../internal/prompt-draft";
import {
  fitPairs,
  maxCountOf,
  pairSettings,
  type SharedSettings,
} from "../internal/selection";
import { ModelMenu } from "./model-menu";
import { AspectGlyph } from "./aspect-glyph";
import "./prompt-bar.css";

const countIcon = symbol("filter-none");
const sendIcon = symbol("arrow-upward");
const referenceIcon = symbol("add-photo-alternate");
const removeIcon = symbol("close");

/** One pair of the send, its model resolved and its settings fitted. */
interface SendVariant {
  pair: ModelPair;
  model: ImageModel;
  settings: GenerationSettings;
  estimate: CostEstimate;
}

/**
 * The floating prompt bar (D5: generates directly, no agent turn): the
 * prompt (Enter sends, Shift+Enter a new line), pills for Size and ×n, the
 * model menu (one list grouped by billing account; a send is a set of
 * (model, quality) pairs — several are a comparison, one request each, ×n
 * images each), the estimate (by account, with the month's spend, for
 * several pairs). A send opens its canvas. On a host that cannot generate
 * (`access.generation`, the website's demo) it is drawn whole with the
 * catalog's models, its field and send disabled and the field saying why —
 * the conversation composer's unavailable send.
 */
export function PromptBar({ access }: { access: ModelAccess }): ReactNode {
  const {
    prompt: promptBinding,
    pick: pickBinding,
    references: referencesBinding,
    addReference,
    inputRef,
  } = usePromptDraft();
  const [references, setReferences, , referencesHandle] = referencesBinding;
  const [prompt, , , promptHandle] = promptBinding;
  const [pick, setPick] = pickBinding;
  const fetchEndpoint = useFetchEndpoint();
  const openPane = useOpenPane();
  const [refused, setRefused] = useState<string | null>(null);
  // One send at a time: a generation is paid, and Enter (unlike the send
  // button, which pends) can fire again before the first answer lands.
  const sending = useRef(false);
  const [pending, setPending] = useState(false);
  const pairs = fitPairs(pick.pairs, access.offered, access.defaultModel);
  if (pairs.length === 0) return null;
  const modelOf = (pair: ModelPair): ImageModel => {
    const model = access.offered.find((m) => m.id === pair.modelId);
    if (model === undefined)
      throw new Error(
        `unreachable: fitPairs kept ${pair.modelId}, not offered`,
      );
    return model;
  };
  const models = [
    ...new Map(pairs.map((p) => [p.modelId, modelOf(p)])).values(),
  ];
  // One count for every pair: the most each picked model can make; one
  // aspect ratio, the picked one or — a model switched to one that lacks it —
  // the closest every picked model offers.
  const commonRatios = ASPECT_RATIOS.filter((r) =>
    models.every((m) => m.sizes[r] !== undefined),
  );
  const shared: SharedSettings = {
    size: closestAspectRatio(commonRatios, pick.size),
    count: Math.min(pick.count, maxCountOf(models)),
    transparent: pick.transparent,
  };
  const variants = pairs.map((pair): SendVariant => {
    const model = modelOf(pair);
    const settings = pairSettings(model, pair, shared);
    return {
      pair,
      model,
      settings,
      estimate: estimateCostUsd(model, settings),
    };
  });
  const count = shared.count;
  // What a model refuses about this send (references: too many, or none
  // taken after a model change) — once per model. Settings are fitted, so in
  // practice only the reference count can misfit.
  const misfits = models.flatMap((model) => {
    const variant = variants.find((v) => v.model.id === model.id);
    if (variant === undefined) return [];
    return requestMisfits(model, {
      settings: variant.settings,
      referenceCount: references.length,
    }).map((reason) =>
      models.length > 1 ? `${model.label}: ${reason}` : reason,
    );
  });
  const setShared = (patch: Partial<SharedSettings>) =>
    setPick({ ...pick, ...shared, pairs, ...patch });

  // Nothing is typed or sent where generating is unavailable (the field
  // says why); the pills and the model menu still show what is offered.
  const unavailable = access.generation.available
    ? null
    : access.generation.message;
  // What the Generate button checks, so Enter cannot send what it would not.
  const blocked =
    unavailable !== null ||
    prompt.trim() === "" ||
    variants.some((v) => !v.estimate.ok) ||
    misfits.length > 0;
  const submit = async () => {
    if (blocked) return;
    await oneAtATime(sending, setPending, send);
  };
  const send = async () => {
    setRefused(null);
    // The prompt and its references are cleared only once the send is
    // taken: a refusal (over budget, a misfit) leaves them to be fixed, a
    // reload in between keeps them.
    const sent = await submitKept(promptHandle, (text) =>
      submitKept(referencesHandle, (refs) =>
        postRequest(fetchEndpoint, setRefused, {
          prompt: text.trim(),
          variants: variants.map((v) => ({
            model: v.model.id,
            settings: v.settings,
          })),
          ...(refs.length === 0
            ? {}
            : { references: refs.map(toImageReference) }),
        }),
      ),
    );
    if (!sent.ok) return;
    // A comparison opens on its first variant, nothing picked yet.
    openPane
      .to(canvasPane, { requestId: sent.requestId }, { mode: "root" })
      .open(PLAIN_GESTURE);
  };

  const multi = pairs.length > 1;
  return (
    <div className="studio-dock">
      {/* The composer is floating chrome (the `float` surface) in the
          mockup's glass, which its sub-theme sets (studioComposerTheme). */}
      <Theme
        name={subThemeScope(studioComposerTheme)}
        surface="none"
        className={cn(SURFACE_LEVELS.float, "studio-composer")}
      >
        {references.length === 0 ? null : (
          <References
            references={references}
            onRemove={(id) =>
              setReferences((list) => list.filter((r) => r.id !== id))
            }
            misfit={misfits[0] ?? null}
          />
        )}
        <Textarea
          ref={inputRef}
          keep={promptBinding}
          rows={1}
          placeholder={unavailable ?? "Describe a new image…"}
          aria-label="Describe a new image"
          disabled={unavailable !== null}
          className="studio-composer-input"
          onKeyDown={(e) => {
            if (
              e.key === "Enter" &&
              !e.shiftKey &&
              !e.nativeEvent.isComposing
            ) {
              e.preventDefault();
              void submit();
            }
          }}
        />
        {/* The controls wear the mockup's compact pills
            (studioComposerTheme): the `sm` control, 28px; Generate keeps the
            32px `md` disc. */}
        <ControlSizeProvider size="sm">
          <Line className="studio-composer-controls">
            <ReferencePill
              room={
                Math.min(
                  MAX_IMAGE_REFERENCES,
                  ...models.map((m) => m.maxReferences),
                ) - references.length
              }
              takesNone={models.some((m) => m.maxReferences === 0)}
              unavailable={unavailable}
              onUploaded={addReference}
            />
            <Pill
              glyph={<AspectGlyph ratio={shared.size} />}
              title="Format"
              value={shared.size}
              current={shared.size}
              onPick={(size) => setShared({ size: size as AspectRatio })}
              options={STUDIO_FORMATS.map((r) => ratioOption(models, r))}
              more={ASPECT_RATIOS.filter(
                (r) => !STUDIO_FORMATS.includes(r),
              ).map((r) => ratioOption(models, r))}
            />
            <Pill
              glyph={<Icon icon={countIcon} />}
              title={multi ? "Images per model" : "Images"}
              // The same width for one model or several ("each" is said in
              // the title and the options): the model chip sits after this
              // pill and its menu hangs off the chip, so a pick in that menu
              // must not relabel anything before it.
              value={`×${count}`}
              current={String(count)}
              onPick={(n) => setShared({ count: Number(n) })}
              options={Array.from({ length: maxCountOf(models) }, (_, i) => ({
                id: String(i + 1),
                label: `${i + 1} image${i === 0 ? "" : "s"}${multi ? " each" : ""}`,
              }))}
            />
            <ModelMenu
              access={access}
              pairs={pairs}
              size={shared.size}
              onChange={(next) => setPick({ ...pick, ...shared, pairs: next })}
            />
            <Fill />
            <Cost variants={variants} access={access} count={count} />
            <ControlSizeProvider size="md">
              <IconButton
                icon={sendIcon}
                label="Generate"
                variant="default"
                className="studio-go"
                disabled={blocked || pending}
                onClick={submit}
              />
            </ControlSizeProvider>
          </Line>
        </ControlSizeProvider>
        {refused === null ? null : (
          <Text
            variant="caption"
            tone="destructive"
            className="studio-composer-refusal"
          >
            {refused}
          </Text>
        )}
      </Theme>
    </div>
  );
}

/**
 * Post a send: taken (its first request's id), or refused (the reason shown,
 * nothing cleared). Outside the component: the React Compiler cannot compile
 * a try/catch holding value blocks.
 */
async function postRequest(
  fetchEndpoint: FetchEndpoint,
  setRefused: (reason: string) => void,
  body: {
    prompt: string;
    variants: { model: ImageModelId; settings: GenerationSettings }[];
    references?: ImageReference[];
  },
): Promise<{ ok: true; requestId: string } | { ok: false }> {
  try {
    const sent = await fetchEndpoint(createImageRequestEndpoint, {}, { body });
    // The bar sends only where generating is available, so this is a host
    // that lost the computer since: said, never thrown.
    if (sent.kind === "unavailable") {
      setRefused(sent.message);
      return { ok: false };
    }
    const [first] = sent.value.requests;
    if (first === undefined)
      throw new Error("the image endpoint answered a send with no request");
    return { ok: true, requestId: first.requestId };
  } catch (err) {
    if (!(err instanceof EndpointError)) throw err;
    setRefused(getEndpointErrorMessage(err));
    return { ok: false };
  }
}

/**
 * Run `work` unless one is already running (`busy`), flagging it pending
 * meanwhile. Module-level so the try/finally stays out of the component (the
 * React Compiler does not lower one).
 */
async function oneAtATime<T>(
  busy: { current: boolean },
  setPending: (pending: boolean) => void,
  work: () => Promise<T>,
): Promise<T | undefined> {
  if (busy.current) return undefined;
  busy.current = true;
  setPending(true);
  try {
    return await work();
  } finally {
    busy.current = false;
    setPending(false);
  }
}

/** The images the next request starts from, each removable. */
function References({
  references,
  onRemove,
  misfit,
}: {
  references: readonly DraftReference[];
  onRemove: (id: string) => void;
  misfit: string | null;
}): ReactNode {
  return (
    <Stack gap="2xs" className="studio-composer-references">
      <Cluster gap="xs" role="list" aria-label="Reference images">
        {references.map((r, i) => (
          <Line key={r.id} role="listitem" className="gap-2xs">
            <SmallPicture reference={toImageReference(r)} />
            <IconButton
              icon={removeIcon}
              label={`Remove reference ${i + 1}${r.kind === "attachment" ? ` (${r.name})` : ""}`}
              onClick={() => onRemove(r.id)}
            />
          </Line>
        ))}
      </Cluster>
      {misfit === null ? null : (
        <Text variant="caption" tone="destructive">
          Not with this model: {misfit}.
        </Text>
      )}
    </Stack>
  );
}

/**
 * Add a reference image: upload one (pick, drop or paste in the popover).
 * A picture already made is added from its tile (Use as reference).
 */
function ReferencePill({
  room,
  takesNone,
  unavailable,
  onUploaded,
}: {
  room: number;
  takesNone: boolean;
  /** Why nothing can be sent from this host (an upload would be for nothing), or `null`. */
  unavailable: string | null;
  onUploaded: (reference: DraftReference) => void;
}): ReactNode {
  const [open, setOpen] = useState(false);
  const label =
    unavailable ??
    (takesNone
      ? "This model takes no reference images"
      : room <= 0
        ? "No room for another reference image"
        : "Add a reference image");
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button
            variant="ghost"
            aria-label={label}
            tooltip={label}
            tooltipSide="top"
            disabled={unavailable !== null || takesNone || room <= 0}
            className="text-muted-foreground"
          />
        }
      >
        <Icon icon={referenceIcon} />
      </PopoverTrigger>
      <PopoverContent side="top" align="start">
        <Stack gap="xs">
          <UploadDropzone
            accept="image/*"
            label="Add a reference image"
            icon={referenceIcon}
            multiple={room > 1}
            maxFiles={room}
            focus={{ owner: "self" }}
            // Each file of a batch as it lands; the popover stays open so
            // the batch's progress and any refusal stay shown.
            onUploaded={(res) =>
              onUploaded(attachmentReference(res.id, res.filename))
            }
          />
          <Text variant="caption" tone="muted">
            Or use a picture of the gallery: Use as reference on its tile.
          </Text>
        </Stack>
      </PopoverContent>
    </Popover>
  );
}

/** The month's spend against the budget, in words (`null` while it loads). */
function useSpendWords(): string | null {
  const spend = useLive(imageGenSpend, {
    month: useClockParam(IMAGE_GEN_SPEND_MONTH),
  });
  return foldResource(spend, {
    loading: () => null,
    error: (error) => `This month's spend could not be read: ${error.message}`,
    ready: (s) =>
      `${formatUsd(s.spentUsd)} of ${formatUsd(s.budgetUsd)} spent this month`,
  });
}

/**
 * The formats the Format menu lists first: Nano Banana's own picker's five,
 * the ones people reach for. Every other ratio of ASPECT_RATIOS sits under
 * its More submenu.
 */
const STUDIO_FORMATS: readonly AspectRatio[] = [
  "1:1",
  "9:16",
  "3:4",
  "4:3",
  "16:9",
];

/**
 * An aspect ratio as the Format menu lists it: its shape and name, with its
 * pixels when every picked model makes the same — or disabled, naming a
 * picked model that does not offer it.
 */
function ratioOption(
  models: readonly ImageModel[],
  ratio: AspectRatio,
): PillOption {
  const option = {
    id: ratio,
    label: ratio,
    glyph: <AspectGlyph ratio={ratio} />,
  };
  const lacking = models.find((m) => m.sizes[ratio] === undefined);
  if (lacking !== undefined) {
    return { ...option, hint: `not on ${lacking.label}`, disabled: true };
  }
  const all = new Set(
    models.map((m) => `${m.sizes[ratio]?.width}×${m.sizes[ratio]?.height}`),
  );
  return { ...option, hint: all.size === 1 ? [...all][0] : undefined };
}

/**
 * The estimate: one figure. One pair: the month's spend in its tooltip.
 * Several: it opens a breakdown by the account that bills each pair, with
 * the month's spend.
 */
function Cost({
  variants,
  access,
  count,
}: {
  variants: readonly SendVariant[];
  access: ModelAccess;
  count: number;
}): ReactNode {
  const spendWords = useSpendWords();
  const failed = variants.flatMap((v) =>
    v.estimate.ok ? [] : v.estimate.reasons,
  );
  const usdOf = (v: SendVariant) => (v.estimate.ok ? v.estimate.usd : 0);
  const total = variants.reduce((sum, v) => sum + usdOf(v), 0);
  const figure = failed.length > 0 ? "—" : formatUsd(total);
  if (failed.length > 0) {
    return <CostFigure tip={failed.join("; ")}>{figure}</CostFigure>;
  }
  // One pair: the figure alone, faint (the mockup's `.cost`), the month's
  // spend in its tooltip. Only a comparison opens a breakdown.
  if (variants.length === 1) {
    return (
      <CostFigure tip={spendWords ?? "Estimated cost"}>{figure}</CostFigure>
    );
  }
  const groups = access.providers.flatMap((p) => {
    const mine = variants.filter((v) => v.model.provider === p.entry.id);
    return mine.length === 0 ? [] : [{ provider: p, variants: mine }];
  });
  // Several pairs: a button opening the breakdown by account (the mockup's
  // `.costbtn.multi`) — the `xs` control the cost is drawn in (26px), muted.
  // No chevron: the ghost button's hover and pointer say it opens, and its
  // name says what.
  return (
    <Popover>
      <PopoverTrigger
        render={
          <CostButton
            aria-label={`Estimated cost ${figure}: show the breakdown by account`}
          />
        }
      >
        {figure}
      </PopoverTrigger>
      <PopoverContent side="top" align="end">
        <div className="studio-costcard">
          {groups.map(({ provider, variants: mine }) => (
            <Fragment key={provider.entry.id}>
              <Line className="studio-costcard-account">
                <Fill>
                  <Text
                    variant="label"
                    tone="strong"
                    className="font-label-strong"
                  >
                    {provider.entry.label}
                  </Text>
                </Fill>
                <Text variant="caption" className="font-mono">
                  {formatUsd(mine.reduce((sum, v) => sum + usdOf(v), 0))}
                </Text>
              </Line>
              {mine.map((v) => (
                <Line key={pairKey(v.pair)} className="studio-costcard-line">
                  <Fill>
                    <Text variant="caption" tone="muted">
                      {pairLabel(v.model.label, v.pair.quality)} × {count}
                    </Text>
                  </Fill>
                  <Text variant="caption" tone="muted" className="font-mono">
                    {formatUsd(usdOf(v))}
                  </Text>
                </Line>
              ))}
            </Fragment>
          ))}
          <Line className="studio-costcard-total">
            <Fill>
              <Text variant="caption">{variants.length * count} images</Text>
            </Fill>
            <Text variant="caption" className="font-mono">
              {formatUsd(total)}
            </Text>
          </Line>
          {spendWords === null ? null : (
            <Text variant="caption" tone="faint">
              {spendWords}
            </Text>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}

interface PillOption {
  id: string;
  label: ReactNode;
  /** Drawn before the label, as an icon. */
  glyph?: ReactNode;
  hint?: string;
  disabled?: boolean;
}

/**
 * The mockup's cost (`.cost`): 11px mono — the caption at the `xs` density,
 * its compact rung — faint.
 */
function CostFigure({
  tip,
  children,
}: {
  tip: ReactNode;
  children: ReactNode;
}): ReactNode {
  // The Text is the tooltip's direct child: its trigger props (ref, pointer
  // and focus handlers) land on it.
  return (
    <ControlSizeProvider size="xs">
      <WithTooltip content={tip}>
        <Text
          variant="caption"
          tone="faint"
          className="studio-cost studio-cost-figure font-mono"
        >
          {children}
        </Text>
      </WithTooltip>
    </ControlSizeProvider>
  );
}

/**
 * The cost as a button (the mockup's `.costbtn.multi`): the `xs` control —
 * 26px in the prompt bar's theme — muted, its words the caption's compact
 * rung in mono. A trigger's `render` target: it takes the trigger's props.
 */
function CostButton({
  children,
  className,
  ...props
}: ComponentProps<typeof Button>): ReactNode {
  return (
    <ControlSizeProvider size="xs">
      <Button
        variant="ghost"
        {...props}
        className={cn("studio-cost text-muted-foreground", className)}
      >
        <Text variant="caption" className="font-mono">
          {children}
        </Text>
      </Button>
    </ControlSizeProvider>
  );
}

function Pill({
  glyph,
  title,
  value,
  current,
  options,
  more = [],
  onPick,
}: {
  /** The trigger's icon: an `<Icon>`, or a glyph drawn as one. */
  glyph: ReactNode;
  title: string;
  value: string;
  current: string;
  options: readonly PillOption[];
  /** The less common options, under a More submenu (checked there when picked). */
  more?: readonly PillOption[];
  onPick: (id: string) => void;
}): ReactNode {
  const pickedInMore = more.some((o) => o.id === current);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="ghost"
            aria-label={`${title}: ${value}`}
            className="text-muted-foreground tabular-nums"
          />
        }
      >
        {glyph}
        {value}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" side="top">
        <DropdownMenuGroup>
          <DropdownMenuLabel>{title}</DropdownMenuLabel>
          <DropdownMenuRadioGroup value={current} onValueChange={onPick}>
            {options.map((o) => (
              <PillItem key={o.id} option={o} />
            ))}
          </DropdownMenuRadioGroup>
          {more.length === 0 ? null : (
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>
                <Line className="studio-pill-option">
                  <Fill>More</Fill>
                  {pickedInMore ? (
                    <Text variant="caption" tone="faint" className="font-mono">
                      {value}
                    </Text>
                  ) : null}
                </Line>
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent>
                <DropdownMenuRadioGroup value={current} onValueChange={onPick}>
                  {more.map((o) => (
                    <PillItem key={o.id} option={o} />
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          )}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function PillItem({ option: o }: { option: PillOption }): ReactNode {
  return (
    <DropdownMenuRadioItem value={o.id} disabled={o.disabled}>
      <Line className="studio-pill-option">
        {o.glyph}
        <Fill>{o.label}</Fill>
        {o.hint === undefined ? null : (
          <Text variant="caption" tone="faint" className="font-mono">
            {o.hint}
          </Text>
        )}
      </Line>
    </DropdownMenuRadioItem>
  );
}
