import { useState } from "react";
import { ActivityPanel } from "../../web/components/activity-panel";
import {
  BUSY,
  CALM,
  OWN_BUILD,
  OWN_TEST,
  OWN_UNTOLD,
  SCENE_NOW,
  SCENE_TITLES,
  SCENE_USUAL,
  SELF_SLUG,
  type Scene,
} from "./scenes";

const CLOCKS = { now: SCENE_NOW, sleepNow: null };

/** The real panel over a scene, at a clock that stands still; its rows open nothing. */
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
      clocks={CLOCKS}
      expanded={expanded}
      onExpandedChange={setExpanded}
    />
  );
}

export const Busy = () => <ScenePanel scene={BUSY} defaultExpanded />;
export const Collapsed = () => <ScenePanel scene={BUSY} />;
export const Calm = () => <ScenePanel scene={CALM} defaultExpanded />;
export const CalmCollapsed = () => <ScenePanel scene={CALM} />;
export const OwnBuild = () => <ScenePanel scene={OWN_BUILD} />;
export const OwnTest = () => <ScenePanel scene={OWN_TEST} />;
export const OwnUntold = () => <ScenePanel scene={OWN_UNTOLD} />;
