import { describe, expect, it } from "bun:test";
import { LEGACY_IDS } from "@plugins/framework/plugins/product-name/core";
import {
  attributeProcesses,
  linkWorkers,
  parsePs,
  postgresForkTrees,
  sumByBucket,
  type PsProcess,
} from "./attribute";

function proc(pid: number, ppid: number, args: string, cpu = 1): PsProcess {
  return {
    pid,
    ppid,
    cpu,
    rssBytes: pid * 1024,
    cpuTimeMs: 0,
    startedAtMs: 0,
    args,
  };
}

const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const CHROME_HELPER =
  "/Applications/Google Chrome.app/Contents/Frameworks/Google Chrome Framework.framework/Versions/1/Helpers/Google Chrome Helper (Renderer).app/Contents/MacOS/Google Chrome Helper (Renderer) --type=renderer";
const PLAYWRIGHT = "Chromium.app/Contents/MacOS/Chromium --headless";

describe("parsePs", () => {
  it("reads pid, ppid, cpu, rss (KB), cpu time, start time (from its elapsed time) and the full command", () => {
    expect(
      parsePs(
        "  12     1  3.5  2048   8472:47.11 17:15:32 /bin/zsh -l\n\n 13 12 0.0 4 0:00.25    00:09 sleep 9\n 14 1 0.0 4 1-02:00:01.00 3-01:02:03 x\n",
        100_000_000,
      ),
    ).toEqual([
      {
        pid: 12,
        ppid: 1,
        cpu: 3.5,
        rssBytes: 2048 * 1024,
        cpuTimeMs: (8472 * 60 + 47.11) * 1000,
        startedAtMs: 100_000_000 - (17 * 3600 + 15 * 60 + 32) * 1000,
        args: "/bin/zsh -l",
      },
      {
        pid: 13,
        ppid: 12,
        cpu: 0,
        rssBytes: 4096,
        cpuTimeMs: 250,
        startedAtMs: 100_000_000 - 9000,
        args: "sleep 9",
      },
      {
        pid: 14,
        ppid: 1,
        cpu: 0,
        rssBytes: 4096,
        cpuTimeMs: (86_400 + 7_201) * 1000,
        startedAtMs: 100_000_000 - (3 * 86_400 + 3723) * 1000,
        args: "x",
      },
    ]);
  });

  it("throws on a line it cannot read", () => {
    expect(() => parsePs("not a ps line", 0)).toThrow(/unexpected ps line/);
  });
});

describe("attributeProcesses", () => {
  const procs = [
    proc(1, 0, "/sbin/launchd"),
    proc(100, 1, CHROME),
    proc(101, 100, CHROME_HELPER),
    proc(200, 1, "bun bin/host.ts"),
    proc(201, 200, PLAYWRIGHT),
    proc(202, 201, `${PLAYWRIGHT} --type=gpu-process`),
    proc(300, 1, `bun cli/${LEGACY_IDS.cliShim} build`),
    proc(301, 300, "bun vite build"),
    proc(302, 301, CHROME), // an e2e run's own Chrome
    proc(400, 1, "claude --print"),
  ];

  it("claims each root's whole subtree, then Chrome's bundle, else other", () => {
    const owner = attributeProcesses(procs, {
      agentBrowser: 200,
      agentOps: [300],
    });
    expect(Object.fromEntries(owner)).toEqual({
      1: "other",
      100: "chrome",
      101: "chrome",
      200: "agent-browser",
      201: "agent-browser",
      202: "agent-browser",
      300: "agent-ops",
      301: "agent-ops",
      302: "agent-ops",
      400: "other",
    });
  });

  it("ignores a root ps no longer lists", () => {
    const owner = attributeProcesses(procs, {
      agentBrowser: 999,
      agentOps: [998],
    });
    expect(owner.get(200)).toBe("other");
    expect(owner.get(302)).toBe("chrome");
  });
});

describe("attributeProcesses — named roots", () => {
  const procs = [
    proc(1, 0, "/sbin/launchd"),
    proc(
      10,
      1,
      "/h/u/.equin/state/macos-app/equin.app/Contents/MacOS/gateway -listen x",
    ),
    proc(11, 10, "/h/u/.equin/worktrees/main/bin/equin · server · main"),
    proc(12, 11, "/opt/git/git status"),
    proc(
      20,
      1,
      "/h/u/.equin/state/sdk-agents/ns/conv-1/bin/equin · agent · conv-1 /repo/agent.ts",
    ),
    proc(
      21,
      20,
      "/h/u/.equin/state/sdk-agents/ns/conv-1/bin/equin · conv-1 · Fix it --print",
    ),
    proc(22, 21, "/bin/zsh -c rg foo"),
    proc(
      23,
      21,
      "node_modules/.cache/equin-bun/verbs/equin · build plugins/cli/bin/index.ts build",
    ),
    proc(24, 23, "bun vite build"),
    proc(
      30,
      1,
      "/repo/node_modules/@embedded-postgres/darwin-arm64/native/bin/postgres -D /x",
    ),
    proc(31, 30, "postgres: equin main [local] idle"),
    proc(32, 1, "/opt/bin/pgbouncer /x.ini"),
  ];

  it("claims backends, agents and Postgres by name; an op inside an agent stays the op's", () => {
    const owner = attributeProcesses(procs, {
      agentBrowser: null,
      agentOps: [23],
    });
    expect(Object.fromEntries(owner)).toEqual({
      1: "other",
      10: "backends",
      11: "backends",
      12: "backends",
      20: "agents",
      21: "agents",
      22: "agents",
      23: "agent-ops",
      24: "agent-ops",
      30: "postgres",
      31: "postgres",
      32: "postgres",
    });
  });
});

describe("attributeProcesses — a named root under another", () => {
  // As on a live host: the gateway started the backend, which started an
  // agent, which works through a shell.
  const gateway = proc(
    10,
    1,
    "/h/u/.equin/state/macos-app/equin.app/Contents/MacOS/gateway -listen x",
  );
  const backend = proc(11, 10, "/h/u/main/bin/equin · server · main");
  const git = proc(12, 11, "/opt/git/git status");
  const agent = proc(20, 11, "/h/u/bin/equin · agent /repo/agent.ts");
  const claude = proc(21, 20, "/h/u/bin/equin · conv-1 · Fix it --print");
  const shell = proc(22, 21, "/bin/zsh -c ls /h/u/equin.app/Contents");
  const op = proc(23, 21, "verbs/equin · build cli/bin/index.ts build");
  const opsAgent = proc(24, 23, "/h/u/bin/equin · agent /repo/agent.ts");
  const ownBackend = proc(30, 22, "/h/u/att/bin/equin · server · att-1");
  const procs = [
    gateway,
    backend,
    git,
    agent,
    claude,
    shell,
    op,
    opsAgent,
    ownBackend,
  ];
  const expected = {
    10: "backends",
    11: "backends",
    12: "backends",
    20: "agents",
    21: "agents",
    22: "agents",
    23: "agent-ops",
    24: "agent-ops",
    30: "backends",
  } as const;
  const roots = { agentBrowser: null, agentOps: [23] };

  it("gives an agent its own subtree, its backend listed before it", () => {
    expect(Object.fromEntries(attributeProcesses(procs, roots))).toEqual(
      expected,
    );
  });

  it("reads the app bundle in a folder whose name holds a space", () => {
    const spaced = proc(
      10,
      1,
      "/opt/x y/equin.app/Contents/MacOS/gateway -listen x",
    );
    expect(attributeProcesses([spaced], roots).get(10)).toBe("backends");
  });

  it("reads the same with the backend listed after it", () => {
    expect(
      Object.fromEntries(attributeProcesses([...procs].reverse(), roots)),
    ).toEqual(expected);
  });
});

describe("sumByBucket", () => {
  it("totals every bucket, in display order, empty ones included", () => {
    const procs = [
      proc(1, 0, "launchd", 2),
      proc(100, 1, CHROME, 30),
      proc(101, 100, CHROME_HELPER, 10),
    ];
    const owner = attributeProcesses(procs, {
      agentBrowser: null,
      agentOps: [],
    });
    expect(sumByBucket(procs, owner, (p) => p.pid)).toEqual([
      { bucket: "chrome", processes: 2, cpuPercent: 40, memBytes: 201 },
      { bucket: "agent-ops", processes: 0, cpuPercent: 0, memBytes: 0 },
      { bucket: "agent-browser", processes: 0, cpuPercent: 0, memBytes: 0 },
      { bucket: "agents", processes: 0, cpuPercent: 0, memBytes: 0 },
      { bucket: "backends", processes: 0, cpuPercent: 0, memBytes: 0 },
      { bucket: "postgres", processes: 0, cpuPercent: 0, memBytes: 0 },
      { bucket: "other", processes: 1, cpuPercent: 2, memBytes: 1 },
    ]);
  });
});

describe("postgresForkTrees", () => {
  const PG = "/x/native/bin/postgres -D /data -p 5433";
  it("roots each cluster at its postmaster and takes every process under it", () => {
    const procs = [
      proc(1, 0, "launchd"),
      proc(10, 1, PG),
      proc(11, 10, "postgres: checkpointer"),
      proc(12, 10, "postgres: app db [local] idle"),
      proc(13, 12, "postgres: parallel worker"),
      proc(20, 1, "/x/bin/pgbouncer cfg"),
      proc(30, 1, "/bin/zsh"),
    ];
    expect(postgresForkTrees(procs)).toEqual([
      { root: 10, members: expect.arrayContaining([11, 12, 13]) as number[] },
    ]);
    expect(postgresForkTrees(procs)[0]!.members).toHaveLength(3);
  });

  it("does not root a tree at a postgres its own parent is", () => {
    const procs = [proc(10, 1, PG), proc(11, 10, PG)];
    expect(postgresForkTrees(procs).map((t) => t.root)).toEqual([10]);
  });
});

describe("linkWorkers", () => {
  const procs = () => [
    proc(10, 1, "bin/equin · server · main bin/index.ts"),
    proc(11, 10, "bun lease.js"),
    proc(12, 11, PLAYWRIGHT),
    proc(20, 1, "bun cli/bin/index.ts run x.ts"),
    proc(21, 20, "bun x.ts"),
  ];
  const roots = { agentBrowser: null, agentOps: [20] };

  it("gives a browser a backend started to the op whose script it works for", () => {
    const linked = procs();
    linkWorkers(linked, [{ pid: 11, forPid: 21 }]);
    const owner = attributeProcesses(linked, roots);
    expect(owner.get(10)).toBe("backends");
    expect(owner.get(11)).toBe("agent-ops");
    expect(owner.get(12)).toBe("agent-ops");
  });

  it("leaves it with its kernel parent once the script is gone", () => {
    const linked = procs();
    linkWorkers(linked, [{ pid: 11, forPid: 99 }]);
    expect(attributeProcesses(linked, roots).get(12)).toBe("backends");
  });
});
