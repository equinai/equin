import { describe, expect, test } from "bun:test";
import { z } from "zod";
import {
  defineCapability,
  scopeKey,
} from "@plugins/tasks/plugins/orchestration/plugins/mandate/plugins/policy/core";
import {
  exitClean,
  sessionHandoff,
} from "@plugins/conversations/plugins/conversation-view/plugins/push-and-exit/plugins/capabilities/core";
import { tasksFile, tasksManage } from "@plugins/tasks/plugins/tasks-core/core";
import { decisionsOpen } from "@plugins/tasks/plugins/decisions/plugins/capability/core";
import { contextCompact } from "@plugins/conversations/plugins/self-compact/plugins/capability/core";
import { mandateEscalate } from "@plugins/tasks/plugins/supervisor-run/plugins/capability/core";
import {
  interactivePolicy,
  subSupervisorPolicy,
  supervisorPolicy,
} from "./policies";
import { pushPolicy } from "@plugins/conversations/plugins/conversation-view/plugins/push-and-exit/plugins/capabilities/core";
import { reportRequired } from "@plugins/tasks/plugins/outcome-report/plugins/capability/core";
import { watchTree } from "@plugins/tasks/plugins/orchestration/plugins/watch/plugins/capabilities/core";
import { supervisorMandate } from "../core";

describe("exit.clean in the presets", () => {
  test("an interactive agent closes when the user asks", () => {
    expect(interactivePolicy()[exitClean.id]).toBe("on-request");
  });

  test("a supervisor's root closes on request, its workers once they are done", () => {
    const policy = supervisorPolicy() as Record<string, unknown>;
    expect(policy[exitClean.id]).toBeUndefined();
    expect(policy[scopeKey("root")]).toMatchObject({
      [exitClean.id]: "on-request",
    });
    expect(policy[scopeKey("below")]).toMatchObject({
      [exitClean.id]: "when-done",
    });
  });
});

describe("tasks.manage in the presets", () => {
  test("only a supervisor's root may edit and drop its tree's tasks", () => {
    expect(interactivePolicy()[tasksManage.id]).toBeUndefined();
    const policy = supervisorPolicy() as Record<string, unknown>;
    expect(policy[tasksManage.id]).toBeUndefined();
    expect(policy[scopeKey("root")]).toMatchObject({ [tasksManage.id]: true });
    expect(policy[scopeKey("below")]).not.toHaveProperty(tasksManage.id);
  });
});

describe("tasks.file in the presets", () => {
  test("a supervisor's root files with no default dependency, its workers after their own task", () => {
    expect(interactivePolicy()[tasksFile.id]).not.toHaveProperty(
      "defaultAfter",
    );
    const policy = supervisorPolicy() as Record<string, unknown>;
    expect(policy[tasksFile.id]).toBeUndefined();
    expect(policy[scopeKey("root")]).toMatchObject({
      [tasksFile.id]: { defaultAfter: "none" },
    });
    expect(
      (policy[scopeKey("below")] as Record<string, unknown>)[tasksFile.id],
    ).not.toHaveProperty("defaultAfter");
  });
});

describe("the backlog destination in the presets", () => {
  test("an interactive agent and every supervisor conversation may file into a role's backlog", () => {
    expect(
      (interactivePolicy()[tasksFile.id] as Record<string, unknown>).backlog,
    ).toBe(true);
    const policy = supervisorPolicy() as Record<string, unknown>;
    for (const scope of ["root", "below"] as const) {
      const scoped = policy[scopeKey(scope)] as Record<string, unknown>;
      expect((scoped[tasksFile.id] as Record<string, unknown>).backlog).toBe(
        true,
      );
    }
  });
});

describe("supervisorPolicy(extra)", () => {
  test("adds the extra grants to their scope, and refuses one the preset already grants", () => {
    const extra = defineCapability<true>({
      id: "test.extra",
      schema: z.literal(true),
      label: "Extra",
    });
    const policy = supervisorPolicy({ root: [extra.grant(true)] }) as Record<
      string,
      unknown
    >;
    expect(policy[scopeKey("root")]).toMatchObject({ "test.extra": true });
    expect(policy[scopeKey("below")]).not.toHaveProperty("test.extra");
    expect(() => supervisorPolicy({ root: [tasksManage.grant(true)] })).toThrow(
      /granted twice/,
    );
  });

  test("push: the root and its workers push on it instead of on request", () => {
    const policy = supervisorPolicy({
      push: "checks",
      root: [reportRequired.grant(true)],
    }) as Record<string, unknown>;
    expect(policy).not.toHaveProperty(pushPolicy.id);
    expect(policy[scopeKey("root")]).toMatchObject({
      [pushPolicy.id]: "checks",
      [reportRequired.id]: true,
    });
    expect(policy[scopeKey("below")]).toMatchObject({
      [pushPolicy.id]: "checks",
    });
  });

  test("no push: the root pushes on request and the workers get none", () => {
    const policy = supervisorPolicy() as Record<string, unknown>;
    expect(policy[scopeKey("root")]).toMatchObject({
      [pushPolicy.id]: "on-request",
    });
    expect(policy[scopeKey("below")]).not.toHaveProperty(pushPolicy.id);
  });
});

describe("decisions.open in the presets", () => {
  test("only a supervisor's root may ask the user for decisions", () => {
    expect(interactivePolicy()).not.toHaveProperty(decisionsOpen.id);
    const policy = supervisorPolicy() as Record<string, unknown>;
    expect(policy).not.toHaveProperty(decisionsOpen.id);
    expect(policy[scopeKey("root")]).toMatchObject({
      [decisionsOpen.id]: true,
    });
    expect(policy[scopeKey("below")]).not.toHaveProperty(decisionsOpen.id);
  });
});

describe("self-management in the presets", () => {
  test("interactive may compact itself and become a supervisor", () => {
    expect(interactivePolicy()[contextCompact.id]).toBe(true);
    expect(interactivePolicy()[mandateEscalate.id]).toBe(supervisorMandate.id);
  });

  test("a supervisor cannot escalate again", () => {
    const policy = supervisorPolicy();
    expect(policy).not.toHaveProperty(mandateEscalate.id);
    expect(policy[scopeKey("root")]).not.toHaveProperty(mandateEscalate.id);
    expect(policy[scopeKey("below")]).not.toHaveProperty(mandateEscalate.id);
  });
});

describe("session.handoff in the presets", () => {
  test("only a supervisor's root may hand its work to a fresh conversation", () => {
    expect(interactivePolicy()).not.toHaveProperty(sessionHandoff.id);
    const policy = supervisorPolicy() as Record<string, unknown>;
    expect(policy).not.toHaveProperty(sessionHandoff.id);
    expect(policy[scopeKey("root")]).toMatchObject({
      [sessionHandoff.id]: true,
    });
    expect(policy[scopeKey("below")]).not.toHaveProperty(sessionHandoff.id);
  });
});

describe("the sub-supervisor preset", () => {
  const root = () =>
    (subSupervisorPolicy() as Record<string, unknown>)[
      scopeKey("root")
    ] as Record<string, unknown>;

  test("its root files (sub-supervisors too) and manages its subtree like a supervisor", () => {
    expect(root()).toMatchObject({
      [tasksFile.id]: { defaultAfter: "none", supervise: true },
      [tasksManage.id]: true,
    });
  });

  test("its root answers to its parent: reports and closes when done, no decisions, push policy or tree watch", () => {
    expect(root()).toMatchObject({
      [reportRequired.id]: true,
      [exitClean.id]: "when-done",
    });
    expect(root()).not.toHaveProperty(decisionsOpen.id);
    expect(root()).not.toHaveProperty(pushPolicy.id);
    expect(root()).not.toHaveProperty(watchTree.id);
  });

  test("a supervisor's root may file sub-supervisors; its workers may not", () => {
    const policy = supervisorPolicy() as Record<string, unknown>;
    expect(policy[scopeKey("root")]).toMatchObject({
      [tasksFile.id]: { supervise: true },
    });
    expect(
      (policy[scopeKey("below")] as Record<string, unknown>)[tasksFile.id],
    ).not.toHaveProperty("supervise");
  });
});
