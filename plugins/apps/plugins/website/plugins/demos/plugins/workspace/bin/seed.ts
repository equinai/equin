import { wallNow } from "@plugins/packages/plugins/deadline/core";
import { asPluginId } from "@plugins/framework/plugins/plugin-id/core";
import { interactiveMandate } from "@plugins/tasks/plugins/mandate-presets/core";
import { db } from "@plugins/database/server";
import { insertWithUpdatedAt } from "@plugins/database/plugins/derived-updated-at/server";
import {
  setTaskCategory,
  TaskCategory,
} from "@plugins/tasks/plugins/task-category/server";
import {
  _attempts,
  _conversations,
  createTask,
  insertPush,
} from "@plugins/tasks/plugins/tasks-core/server";
import { upsertRank } from "@plugins/conversations/plugins/conversations-view/plugins/queue/server";
import { writeTranscript } from "@plugins/conversations/plugins/transcript-source/plugins/memory/server";
import { Rank } from "@plugins/primitives/plugins/rank/core";
import { setTaskTrack } from "@plugins/tasks/plugins/task-track/server";
import { tasksShortTitle } from "@plugins/tasks/plugins/task-title/server";
import { conversationNotes } from "@plugins/conversations/plugins/conversation-view/plugins/notes/server";
import { conversationProgress } from "@plugins/conversations/plugins/conversation-progress/server";
import {
  _agent_launches,
  _agents,
  nextAgentRankUnder,
} from "@plugins/conversations/plugins/agents/server";
import { promptBlock } from "@plugins/page/plugins/prompt/plugins/link/server";
import { pageTools } from "@plugins/page/plugins/annotations/plugins/agent-access/server";
import { writePageTree } from "@plugins/apps/plugins/pages/plugins/fixtures/server";
import {
  parsePrototypeTree,
  type PrototypeFixtureData,
} from "@plugins/apps/plugins/prototypes/plugins/fixtures/core";
import { writePrototypeFixture } from "@plugins/apps/plugins/prototypes/plugins/fixtures/server";
import { writeSongFixtures } from "@plugins/apps/plugins/sonata/plugins/fixtures/server";
import { writePlacesFixture } from "@plugins/apps/plugins/places/plugins/fixtures/server";
import { writeMailFixture } from "@plugins/apps/plugins/mail/plugins/fixtures/server";
import { writeFlashcardsFixture } from "@plugins/apps/plugins/flashcards/plugins/fixtures/server";
import { writeJukeboxFixture } from "@plugins/apps/plugins/jukebox/plugins/fixtures/server";
import { writeImageGenFixture } from "@plugins/media/plugins/image-gen/plugins/fixtures/server";
import { writeBrowserHomeFiles } from "@plugins/infra/plugins/paths/plugins/data-files/plugins/memory/server";
import { systemOrigin } from "@plugins/infra/plugins/request-origin/core";
import {
  getConfig,
  getDescriptorByStorePath,
  setConfigByPath,
} from "@plugins/config_v2/server";
import { settleJobQueue } from "@plugins/infra/plugins/jobs/plugins/in-process/server";
import { registerBeforeAfterPair } from "@plugins/conversations/plugins/before-after/server";
import { registeredPairText } from "@plugins/conversations/plugins/before-after/core";
import { readImageSize } from "@plugins/packages/plugins/image-size/core";
import { eq } from "drizzle-orm";
import {
  readEndpointResponse,
  sendEndpointRequest,
} from "@plugins/infra/plugins/endpoints/core";
import { pageData, updateBlock } from "@plugins/page/plugins/editor/core";
import { liveBlocks } from "@plugins/page/plugins/editor/server";
import {
  PRACTICE_TIMER_PAGE_WORK,
  DEMO_AGENTS,
  DEMO_PAGE_IDS,
  demoPages,
  DEMO_IMAGES,
  DEMO_JUKEBOX,
  demoFlashcards,
  DEMO_MAIL,
  DEMO_PLACES,
  demoSongs,
  DEMO_STORIES,
  demoAgentId,
  demoAgentLaunchId,
  demoAttemptId,
  demoConversationId,
  demoPromptOf,
  demoStoryByKey,
  demoTaskId,
  demoTranscriptJsonl,
  demoPrototypeFixture,
  demoWorktreePath,
  demoPushSha,
  DEMO_BEFORE_AFTERS,
  type DemoBeforeAfterRegistration,
  type DemoBeforeAfterRegistrations,
  type DemoPageSession,
  type DemoPageToolCall,
} from "@plugins/apps/plugins/website/plugins/demos/plugins/workspace/plugins/story/core";

/**
 * The demo's starting data, written into a LIVE host (`bootBrowserHost` seeds
 * after the post-ready phases: triggers synced, the job queue and the files
 * watchers running), so every write derives what a user's would — the seed
 * calls no derivation itself, it settles the queue (`settleJobQueue`) where
 * the next step reads what the last one queued. In order:
 *
 * 1. Demo's workspace (`../core`'s pages), through Pages' fixture writer
 *    (`writePageTree`) — its backlinks, search docs and history snapshots
 *    derive from the write, and are settled;
 * 2. the stories, one agent per story (`../core`): its task and category, the
 *    attempt and conversation it runs in — backdated to the story's clock,
 *    which no mutation can do, so those two are inserted as rows — its place
 *    in the queue, and, for a finished story, the push that landed it; its
 *    short title, track, progress and note; the roster of agents with the
 *    launch of each story an agent filed; the practice-timer task's origin,
 *    Piano practice's prompt block;
 * 3. the page work the agents did, RUN through the real page tools
 *    ({@link runPageWork}), then settled; then the user
 *    decorating the page it minted with an icon, through the page header's own
 *    write ({@link decoratePlanPage}) — an agent's tools cannot set one;
 * 4. the agents' before / after pairs — the recipes cards, photo vs
 *    overlay; Sonata's library before and after the practice timer — through
 *    before-after's own write, their PNGs the committed
 *    `../data/before-after/` ({@link registerBeforeAfters});
 * 5. Demo's Image Studio (`../core`'s `DEMO_IMAGES`), through image-gen's
 *    fixture writer (`writeImageGenFixture`): each send recorded through
 *    the images plugin's own path — rows, attachments (the committed
 *    `../data/images/`), costs, a comparison, two iterations, and the
 *    recipes agent's two calls in its conversation, whose answers its
 *    transcript records (so before the transcripts) — then settled;
 * 6. each conversation's transcript, recording those runs;
 * 7. the Prototypes gallery, through Prototypes' fixture writer
 *    (`writePrototypeFixture`) from `prototypes` — the committed `../data/`,
 *    inlined into the worker's bundle or read off disk by the boot test — then
 *    settled;
 * 8. the Sonata library's songs (`../core`'s, the real pieces' files from
 *    `songs` — the committed `../data/songs/`), through Sonata's fixture writer
 *    (`writeSongFixtures`), beside the MIDI starters the MIDI source seeds;
 * 9. Demo's Places map (`../core`'s), through Places' fixture writer
 *    (`writePlacesFixture`): its tags through the tag tree's endpoints on the
 *    host, its places through the app's one insert, icons given;
 * 10. Demo's home folder (`../data/home/`), at `~` of the browser's own file
 *    system — what Files opens on — through its own writes
 *    (`writeBrowserHomeFiles`): Documents (notes, code, a recipe page, the
 *    Lisbon trip's papers), Music (a recording, a MIDI piece, the practice
 *    log), Pictures, and a few loose files (a video clip, a note, a picture,
 *    a ticket, a Chopin nocturne);
 * 11. Demo's mailbox (`../core`'s `DEMO_MAIL`), through Mail's fixture writer
 *    (`writeMailFixture`) into the local mail provider: the account, its
 *    labels through the provider's own mailbox writes, each message through
 *    its inbound `deliver` (attachments read from `../data/`) — never the
 *    Mail cache, which fills on the visitor's first open. Each received
 *    message's sort is given with it (the demo has no model to ask);
 * 12. Demo's Flashcards (`../core`'s `demoFlashcards`, the Toki Pona course
 *    and World flags' flags read from `../data/flashcards/`), through
 *    Flashcards' fixture writer
 *    (`writeFlashcardsFixture`): each deck through the import path (Toki
 *    Pona's cards in sitelen pona only: no sitelen sitelen pictures, which
 *    this host has no renderer for), then a few rounds played through the round endpoints on the
 *    seed's `host` — so Home shows progress;
 * 13. Demo's Jukebox (`../core`'s `DEMO_JUKEBOX`), through Jukebox's fixture
 *    writer (`writeJukeboxFixture`): the songs through the import, their
 *    videos' lengths and past plays given (nothing is asked of YouTube);
 * 14. Demo's app order: Mail right after Pages ({@link arrangeDemoApps}).
 */
/** The seed's input: the demo's `data/` folder, split by what each writer takes. */
export interface DemoSeedData {
  /** `data/prototypes/` and `data/thumbnails/`: Prototypes' fixture. */
  prototypes: PrototypeFixtureData;
  /** `data/home/`: Demo's home folder, path below `~` → bytes. */
  home: Readonly<Record<string, Uint8Array>>;
  /** `data/songs/`: the files of Demo's file-backed Sonata songs, name → bytes. */
  songs: Readonly<Record<string, Uint8Array>>;
  /** `data/before-after/`: the PNGs of the agents' before / after pairs, name → bytes. */
  beforeAfter: Readonly<Record<string, Uint8Array>>;
  /** `data/images/`: Demo's generated images (Image Studio), name → bytes. */
  images: Readonly<Record<string, Uint8Array>>;
  /** `data/flashcards/`: the Toki Pona course exported from main and World flags' flags, path → bytes. */
  flashcards: Readonly<Record<string, Uint8Array>>;
}

const PRACTICE_TIMER = demoStoryByKey("practice-timer");

export async function seed(
  data: DemoSeedData,
  host: { request(req: Request): Promise<Response> },
): Promise<void> {
  const { prototypes } = data;
  assertStoryCategoriesRegistered();
  const now = wallNow("human-time");
  await writePageTree(demoPages(new Date(now)));
  await settleJobQueue();
  const ago = (ms: number) => new Date(now - ms);
  const live = DEMO_STORIES.filter((s) => s.status !== "done");
  const ranks = Rank.nBetween(null, null, live.length);
  for (const agent of DEMO_AGENTS) {
    await db.insert(_agents).values({
      id: demoAgentId(agent),
      parentId: null,
      name: agent.name,
      prompt: agent.prompt,
      model: null,
      icon: null,
      iconColor: null,
      rank: (await nextAgentRankUnder(null)).toJSON(),
    });
  }
  for (const story of DEMO_STORIES) {
    const taskId = demoTaskId(story);
    const attemptId = demoAttemptId(story);
    const conversationId = demoConversationId(story);
    await createTask({
      id: taskId,
      title: story.task,
      filing: {
        author: { kind: "human" },
        filedFrom: asPluginId("apps.website.demos.workspace"),
      },
      titleAuto: false,
      ...(story.prompt === undefined ? {} : { description: story.prompt }),
      mandate: interactiveMandate,
    });
    if (story.category !== undefined)
      await setTaskCategory(taskId, story.category);
    await tasksShortTitle.upsert(taskId, {
      shortTitle: story.shortTitle,
      sourceTitle: story.task,
    });
    if (story.track !== undefined) await setTaskTrack(taskId, story.track);
    await insertWithUpdatedAt(db, _attempts, [
      {
        id: attemptId,
        taskId,
        worktreePath: demoWorktreePath(story),
        createdAt: ago(story.startedAgo),
        updatedAt: ago(story.updatedAgo),
      },
    ]);
    await insertWithUpdatedAt(db, _conversations, [
      {
        id: conversationId,
        attemptId,
        title: story.title,
        status: story.status,
        workingOn: story.status === "working" ? "turn" : null,
        model: story.model,
        launchCause: "direct",
        launchedFrom: "apps.website.demos.workspace",
        createdAt: ago(story.startedAgo),
        updatedAt: ago(story.updatedAgo),
        endedAt: story.endedAgo === undefined ? null : ago(story.endedAgo),
        lastViewedAt: ago(story.updatedAgo),
      },
    ]);
    await conversationProgress.upsert(conversationId, {
      phase: story.phase,
      source: story.phase === "pushed" ? "push" : "heuristic",
    });
    if (story.note !== undefined)
      await conversationNotes.upsert(conversationId, { notes: story.note });
    if (story.agent !== undefined) {
      const agent = DEMO_AGENTS.find((a) => a.key === story.agent);
      if (agent === undefined)
        throw new Error(
          `demo story "${story.key}" names agent "${story.agent}", which DEMO_AGENTS does not list`,
        );
      await db.insert(_agent_launches).values({
        id: demoAgentLaunchId(story),
        agentId: demoAgentId(agent),
        taskId,
        createdAt: ago(story.startedAgo),
      });
    }
    if (story.endedAgo !== undefined)
      await insertPush({
        id: `push-demo-${story.key}`,
        attemptId,
        conversationId,
        sha: demoPushSha(story),
        pushId: `push-demo-${story.key}`,
        message: story.title,
        createdAt: ago(story.endedAgo),
      });
  }
  for (const [i, story] of live.entries())
    await upsertRank(demoConversationId(story), ranks[i]!);
  // The practice-timer task was launched from Piano practice's prompt block.
  await promptBlock.upsert(demoTaskId(PRACTICE_TIMER), {
    pageId: DEMO_PAGE_IDS.practice,
    blockId: DEMO_PAGE_IDS.prompt,
  });

  const session = await runPageWork();
  await decoratePlanPage(host, session.planId);
  const beforeAfters = await registerBeforeAfters(data.beforeAfter);
  await settleJobQueue();
  const images = await writeImageGenFixture(DEMO_IMAGES, {
    readData: (path) => demoDataFile(data, path),
    now,
  });
  await settleJobQueue();
  for (const story of DEMO_STORIES)
    await writeTranscript(
      demoConversationId(story),
      demoTranscriptJsonl(story, now, session, {
        prototypes: parsePrototypeTree(prototypes.tree),
        beforeAfters,
        imageAnswers: images.toolAnswers,
      }),
    );

  await writePrototypeFixture(demoPrototypeFixture(prototypes));
  await settleJobQueue();
  await writeSongFixtures(demoSongs(data.songs));
  await settleJobQueue();
  await writePlacesFixture(DEMO_PLACES, host);
  await settleJobQueue();
  await writeBrowserHomeFiles(
    Object.fromEntries(
      Object.entries(data.home).map(([path, bytes]) => [`~/${path}`, bytes]),
    ),
    systemOrigin("demo seed"),
  );
  await settleJobQueue();
  await writeMailFixture(DEMO_MAIL, {
    readData: (path) => demoDataFile(data, path),
  });
  await settleJobQueue();
  await writeFlashcardsFixture(demoFlashcards(data.flashcards), host);
  await settleJobQueue();
  await writeJukeboxFixture(DEMO_JUKEBOX);
  await settleJobQueue();
  await arrangeDemoApps();
}

/** The app rail's order (`config/apps-core/app.jsonc`): the launcher, the gallery and the rail all read it. */
const APP_ORDER_STORE = "apps-core/app.jsonc";
/** Demo's own order: Mail moved up, right after Pages. */
const DEMO_APP_MOVES = [
  { item: "apps.mail.shell:mail", after: "apps.pages.shell:pages" },
] as const;

/**
 * 14. Demo's app order: the committed arrangement with Mail right after
 * Pages — Agent Manager, Pages, Mail first — written as Demo's own
 * (`setConfigByPath`, the user layer the Config pane's reorder field writes),
 * so the launcher, the Apps gallery and the rail all list it so. Only the
 * demo's: the committed order is everyone's.
 */
async function arrangeDemoApps(): Promise<void> {
  const descriptor = getDescriptorByStorePath(APP_ORDER_STORE);
  if (descriptor === undefined)
    throw new Error(`[demo seed] no config registered at ${APP_ORDER_STORE}`);
  const values = getConfig(descriptor) as { items?: unknown };
  if (!Array.isArray(values.items))
    throw new Error(`[demo seed] ${APP_ORDER_STORE} holds no items tree`);
  const items: unknown[] = [...values.items];
  for (const { item, after } of DEMO_APP_MOVES) {
    const from = items.indexOf(item);
    if (from < 0 || !items.includes(after))
      throw new Error(
        `[demo seed] ${APP_ORDER_STORE} does not list ${from < 0 ? item : after}`,
      );
    items.splice(from, 1);
    items.splice(items.indexOf(after) + 1, 0, item);
  }
  await setConfigByPath(APP_ORDER_STORE, "items", items, {
    writer: systemOrigin("demo seed"),
  });
}

/** A file of the demo's `data/` folder by its path there, from what the seed was given. */
function demoDataFile(data: DemoSeedData, path: string): Uint8Array {
  const HOME = "home/";
  const IMAGES = "images/";
  const bytes = path.startsWith(HOME)
    ? data.home[path.slice(HOME.length)]
    : path.startsWith(IMAGES)
      ? data.images[path.slice(IMAGES.length)]
      : undefined;
  if (bytes === undefined) {
    throw new Error(
      `[demo seed] no data/${path}: a mail attachment reads a file of data/home/, a generated image one of data/images/`,
    );
  }
  return bytes;
}

/**
 * What the agents did on Demo's workspace, RUN through the page tools' own
 * handlers (`page/annotations/agent-access`'s `pageTools`, what the MCP tools
 * `read_page` / `edit_page` / `write_agent_note` call), each as its own
 * conversation. The practice-timer agent: read Piano practice, the page it was launched from (which
 * delivers the page's instructions for agents), and the spec it links, mint
 * the plan card and the plan page beside the prompt (`edit_page`), then
 * rewrite the card once the tests passed (`write_agent_note`). Each call's input and exact result are recorded for
 * the transcript, and the ids the edit minted are read from its own report —
 * so the transcript cannot drift from the pages it left, and the authorship
 * stamps, redaction and instructions gate are the tools' own.
 */
/** The `version` a `read_page` result states in its `<page-meta>` header. */
function versionOfRead(read: string): string {
  const match = /<page-meta [^>]*version="([^"]+)"/.exec(read);
  if (match === null) throw new Error(`read_page stated no version: ${read}`);
  return match[1]!;
}

async function runPageWork(): Promise<DemoPageSession> {
  const caller = { conversationId: demoConversationId(PRACTICE_TIMER) };
  const text = (result: { content: readonly { text: string }[] }) =>
    result.content.map((part) => part.text).join("\n\n");

  const read = async (
    blockId: string,
    as = caller,
  ): Promise<DemoPageToolCall> => {
    const input = { block_id: blockId };
    return { input, result: text(await pageTools.read(input, as)) };
  };
  const readOrigin = await read(DEMO_PAGE_IDS.practice);
  const readSpec = await read(DEMO_PAGE_IDS.spec);

  // edit_page on Piano practice: the plan card and the plan page, after the
  // prompt's line of the read.
  const promptLine = promptLineOf(
    readOrigin.result,
    demoPromptOf(PRACTICE_TIMER),
  );
  const editInput = {
    block_id: DEMO_PAGE_IDS.practice,
    old_string: promptLine,
    new_string: [
      promptLine,
      PRACTICE_TIMER_PAGE_WORK.card,
      PRACTICE_TIMER_PAGE_WORK.plan,
    ].join("\n"),
    replace_all: false,
  };
  const edit = {
    input: editInput,
    result: text(await pageTools.edit(editInput, caller)),
  };
  const minted = editReport(edit.result);
  const planId = only(minted.created_page_ids, "page the edit minted");
  const cardId = only(
    minted.note_ids.filter((id) => id !== planId),
    "card the edit minted",
  );

  // write_agent_note on the card, once the tests passed: a whole rewrite of
  // a card with content names the read it replaces.
  const readCard = await read(cardId);
  const noteInput = {
    block_id: cardId,
    content: PRACTICE_TIMER_PAGE_WORK.cardDone,
    base_version: versionOfRead(readCard.result),
  };
  const note = {
    input: noteInput,
    result: text(await pageTools.writeNote(noteInput, caller)),
  };

  // The weekly-review agent, mid-task: it has read the Journal it writes to.
  const readJournal = await read(DEMO_PAGE_IDS.journal, {
    conversationId: demoConversationId(demoStoryByKey("weekly-review")),
  });

  return {
    readOrigin,
    readSpec,
    edit,
    readCard,
    note,
    cardId,
    planId,
    readJournal,
  };
}

/**
 * The agents' before / after pairs (`DEMO_BEFORE_AFTERS`), each stored
 * through before-after's own write (`registerBeforeAfterPair`, what the
 * `register_before_after` tool calls) as its story's conversation, under the
 * tool-use id its transcript gives the call — the PNGs the committed
 * `../data/before-after/`, their size read from the files — and the tool's
 * text result for each (`registeredPairText`, the tool's own), by pair id, for
 * the transcripts.
 */
async function registerBeforeAfters(
  files: DemoSeedData["beforeAfter"],
): Promise<DemoBeforeAfterRegistrations> {
  const png = (file: string) => {
    const bytes = files[file];
    if (bytes === undefined)
      throw new Error(`[demo seed] data/before-after/ has no ${file}`);
    const read = readImageSize(bytes);
    if (read.kind !== "size")
      throw new Error(
        `[demo seed] cannot read the size of ${file} (${read.kind})`,
      );
    return { bytes, ...read.size };
  };
  const registrations: Record<string, DemoBeforeAfterRegistration> = {};
  for (const pair of DEMO_BEFORE_AFTERS) {
    const before = png(pair.before.file);
    const after = png(pair.after.file);
    for (const side of [before, after])
      if (
        side.width !== pair.viewport.width ||
        side.height !== pair.viewport.height
      )
        throw new Error(
          `[demo seed] ${pair.id}'s PNGs must be ${pair.viewport.width}×${pair.viewport.height} (the viewport its transcript screenshots at), got ${side.width}×${side.height} — re-render with workspace/e2e/render-before-afters.ts`,
        );
    const id = await registerBeforeAfterPair({
      id: pair.id,
      conversationId: demoConversationId(demoStoryByKey(pair.story)),
      toolUseId: pair.toolUseId,
      title: pair.title,
      route: null,
      width: before.width,
      height: before.height,
      colorScheme: null,
      before: { png: before.bytes, label: pair.before.label },
      after: { png: after.bytes, label: pair.after.label },
    });
    registrations[id] = {
      result: registeredPairText({
        id,
        title: pair.title,
        route: null,
        width: before.width,
        height: before.height,
        colorScheme: null,
        beforeLabel: pair.before.label,
        afterLabel: pair.after.label,
        notes: [],
      }),
    };
  }
  return registrations;
}

/**
 * The user, afterwards, picking an icon for the page the agent minted — the
 * page header's own write (`apps/pages/page-tree`'s `useSavePageData`): the
 * `PATCH` of the block's data, its current data spread under the new icon,
 * sent through the host's router as the page would send it. An agent's page
 * tools cannot set an icon; a person can, on an agent's page too.
 */
async function decoratePlanPage(
  host: { request(req: Request): Promise<Response> },
  pageId: string,
): Promise<void> {
  const [row] = await db
    .select({ data: liveBlocks.data })
    .from(liveBlocks)
    .where(eq(liveBlocks.id, pageId))
    .limit(1);
  if (row === undefined)
    throw new Error(
      `[demo seed] the minted page ${pageId} is not a live block`,
    );
  const res = await sendEndpointRequest(
    (path, init) =>
      host.request(
        new Request(new URL(path, "http://demo-seed.invalid"), init),
      ),
    updateBlock,
    { id: pageId },
    {
      body: {
        data: { ...pageData(row), icon: PRACTICE_TIMER_PAGE_WORK.planIcon },
      },
    },
  );
  await readEndpointResponse(updateBlock, res);
}

/** The ids an `edit_page` result reports — loud on a result of another shape. */
function editReport(result: string): {
  note_ids: string[];
  created_page_ids: string[];
} {
  const report = JSON.parse(result) as Record<string, unknown>;
  const ids = (key: string): string[] => {
    const value = report[key];
    if (!Array.isArray(value) || !value.every((v) => typeof v === "string"))
      throw new Error(
        `[demo seed] edit_page's result has no string list "${key}": ${result}`,
      );
    return value;
  };
  return {
    note_ids: ids("note_ids"),
    created_page_ids: ids("created_page_ids"),
  };
}

/** The one line of `read` holding the prompt's text — loud unless exactly one. */
function promptLineOf(read: string, prompt: string): string {
  const lines = read.split("\n").filter((l) => l.includes(prompt));
  if (lines.length !== 1)
    throw new Error(
      `[demo seed] expected one line of the Piano practice read to hold the prompt, found ${lines.length}:\n${read}`,
    );
  return lines[0]!;
}

function only(ids: readonly string[], what: string): string {
  if (ids.length !== 1)
    throw new Error(
      `[demo seed] expected one ${what}, found ${ids.length}: ${ids.join(", ")}`,
    );
  return ids[0]!;
}

/**
 * Every story's category is one this host registers (`TaskCategory`): a task
 * filed under a category no booted plugin registers renders as its raw id —
 * the demo's task list would group under "apps" instead of a label. Loud, at
 * seed, so the boot test fails the moment the composition drops a registrar.
 */
function assertStoryCategoriesRegistered(): void {
  const registered = new Set(TaskCategory.getContributions().map((c) => c.id));
  const missing = [
    ...new Set(
      DEMO_STORIES.flatMap((s) =>
        s.category !== undefined && !registered.has(s.category)
          ? [s.category]
          : [],
      ),
    ),
  ];
  if (missing.length > 0) {
    throw new Error(
      `[demo seed] stories are filed under task categories this host does not register: ${missing.join(", ")} (registered: ${[...registered].sort().join(", ")}). File them under a category a graph member contributes (TaskCategory), or bring its registrar into the composition.`,
    );
  }
}
