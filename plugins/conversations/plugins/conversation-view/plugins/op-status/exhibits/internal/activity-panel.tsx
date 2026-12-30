import { useState } from "react";
import { Cluster } from "@plugins/primitives/plugins/css/plugins/cluster/web";
import { OverlayPanel } from "@plugins/primitives/plugins/css/plugins/ui-kit/web";
import { ActivityPanel } from "../../web/components/activity-panel";
import { StepsCard } from "../../web/components/steps-tooltip";
import { activityRows } from "../../web/internal/activity";
import {
  ALL_SECTIONS,
  BUSY,
  CALM,
  CROWDED,
  OWN_BUILD,
  OWN_TEST,
  OWN_UNTOLD,
  SCENE_NOW,
  SCENE_TITLES,
  SCENE_USUAL,
  SELF_SLUG,
  SMALL,
  TOLD,
  TOLD_SLOW,
  type Scene,
} from "./scenes";

const CLOCKS = { now: SCENE_NOW, sleepNow: null };

/** Nothing to open here; still a stop of the keyboard, as in the app. */
const opensNothing = () => () => {};

/** The real panel over a scene, at a clock that stands still. */
function ScenePanel({
  scene,
  defaultExpanded = false,
}: {
  scene: Scene;
  defaultExpanded?: boolean;
}) {
  const [expanded, setExpanded] = useState(defaultExpanded);
  const ownOp = scene.ops.find((o) => o.opId === scene.ownOpId);
  if (ownOp === undefined)
    throw new Error(`the scene has no op ${scene.ownOpId}`);
  return (
    <ActivityPanel
      ops={scene.ops}
      jobs={scene.jobs}
      usual={SCENE_USUAL}
      titleBySlug={SCENE_TITLES}
      selfSlug={SELF_SLUG}
      ownOp={ownOp}
      openOp={opensNothing}
      clocks={CLOCKS}
      expanded={expanded}
      onExpandedChange={setExpanded}
    />
  );
}

export const Busy = () => <ScenePanel scene={BUSY} defaultExpanded />;
export const Sections = () => (
  <ScenePanel scene={ALL_SECTIONS} defaultExpanded />
);
export const Small = () => <ScenePanel scene={SMALL} defaultExpanded />;
export const Crowded = () => <ScenePanel scene={CROWDED} defaultExpanded />;
export const Collapsed = () => <ScenePanel scene={BUSY} />;
export const Calm = () => <ScenePanel scene={CALM} defaultExpanded />;
export const CalmCollapsed = () => <ScenePanel scene={CALM} />;
export const OwnBuild = () => <ScenePanel scene={OWN_BUILD} />;
export const OwnTest = () => <ScenePanel scene={OWN_TEST} />;
export const OwnUntold = () => <ScenePanel scene={OWN_UNTOLD} />;

const SLEPT_MS = 2 * 60 * 60_000;

/** What each kind of row says on hover, side by side; the slow push also slept. */
export const Tooltips = () => (
  <Cluster gap="md">
    {[TOLD_SLOW, TOLD].flatMap((scene) =>
      activityRows({
        ops: scene.ops,
        jobs: scene.jobs,
        usual: SCENE_USUAL,
        titleBySlug: SCENE_TITLES,
        selfSlug: SELF_SLUG,
        clocks: CLOCKS,
      }).map((row) => (
        <OverlayPanel
          key={`${row.id}-${row.elapsed}`}
          width="card"
          surface="tooltip-card"
          scroll={false}
        >
          <StepsCard
            steps={row.steps}
            estimate={row.estimate}
            asleepMs={row.slow ? SLEPT_MS : 0}
          />
        </OverlayPanel>
      )),
    )}
  </Cluster>
);
