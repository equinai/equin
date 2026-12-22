// A build's profile spans as steps of its op record (./profiler.ts).
import { expect, test } from "bun:test";
import { createOpProfiler } from "@plugins/debug/plugins/profiling/plugins/op-log/cli";
import {
  foldOpLines,
  type OpEvent,
} from "@plugins/debug/plugins/profiling/plugins/op-log/core";
import {
  asCheckPassStep,
  buildProfilerStart,
  pushBuildSpan,
  recordBuildSpansOn,
} from "./profiler";

test("spans are live steps from the bind on; waits recorded as waits are not", async () => {
  const events: OpEvent[] = [];
  const op = createOpProfiler("build", {
    opId: "b-1",
    branch: "b",
    opSlug: "s",
    sink: (e) => events.push(e),
  });
  const state = () => foldOpLines(events).get("b-1")!;
  const open = () => state().openSteps.map((s) => s.name);

  // Before the op exists: in the profile only.
  buildProfilerStart("branchGuard", "build:preflight", "branch guard")();
  await asCheckPassStep(async () => {});
  recordBuildSpansOn(op);
  op.markRequested();
  expect(state().steps).toEqual([]);

  const endLock = buildProfilerStart("lock", "build:setup", "lock", {
    wait: true,
    opStep: false,
  });
  expect(open()).toEqual([]);
  endLock();

  // Overlapping spans, ended in any order.
  const endDocs = buildProfilerStart("pluginDocs", "build:validation", "docs");
  const endVite = buildProfilerStart("viteBuild", "build:frontend", "web");
  expect(open()).toEqual([
    "build:validation/pluginDocs",
    "build:frontend/viteBuild",
  ]);
  endDocs();
  expect(open()).toEqual(["build:frontend/viteBuild"]);
  endVite();

  await expect(
    asCheckPassStep(async () => {
      expect(open()).toEqual(["build:checks/pass"]);
      throw new Error("spawn failed");
    }),
  ).rejects.toThrow("spawn failed");
  // One check's own span, reported once the pass is over: profile only.
  pushBuildSpan("check:eslint", "build:checks", "eslint", 12);

  expect(open()).toEqual([]);
  expect(state().steps.map((s) => s.name)).toEqual([
    "build:validation/pluginDocs",
    "build:frontend/viteBuild",
    "build:checks/pass",
  ]);
});
