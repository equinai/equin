import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  fsmonitorChangeSource,
  parseAnswer,
  readPktLines,
} from "./fsmonitor-changes";

function pkt(payload: string): string {
  return (
    (Buffer.byteLength(payload) + 4).toString(16).padStart(4, "0") + payload
  );
}

describe("readPktLines", () => {
  test("joins payloads up to the flush, and waits for one", () => {
    expect(readPktLines(Buffer.from(pkt("ab")))).toBeNull();
    expect(readPktLines(Buffer.from(pkt("ab") + "00"))).toBeNull();
    expect(
      readPktLines(Buffer.from(pkt("ab") + pkt("cd") + "0000"))?.toString(),
    ).toBe("abcd");
  });

  test("a packet cut mid-way is not an answer yet", () => {
    expect(readPktLines(Buffer.from(pkt("abcdef").slice(0, 6)))).toBeNull();
  });

  test("a bad length is a protocol error", () => {
    expect(() => readPktLines(Buffer.from("zzzz"))).toThrow(/pkt-line/);
  });
});

describe("parseAnswer", () => {
  test("token then changed paths", () => {
    expect(parseAnswer(Buffer.from("builtin:0.1.2:3\0a/b\0c/\0"))).toEqual({
      kind: "since",
      token: "builtin:0.1.2:3",
      paths: ["a/b", "c/"],
    });
  });

  test("no changed path", () => {
    expect(parseAnswer(Buffer.from("builtin:0.1.2:3\0"))).toEqual({
      kind: "since",
      token: "builtin:0.1.2:3",
      paths: [],
    });
  });

  test("`/` means anything may have changed", () => {
    expect(parseAnswer(Buffer.from("builtin:0.1.2:4\0/\0"))).toEqual({
      kind: "unknown",
      token: "builtin:0.1.2:4",
    });
  });

  test("a shape it cannot read throws", () => {
    expect(() => parseAnswer(Buffer.from("builtin:x"))).toThrow();
    expect(() => parseAnswer(Buffer.from("other:x\0"))).toThrow();
  });
});

describe("fsmonitorChangeSource", () => {
  let root: string;
  let gitDir: string;
  let stop: (() => void) | undefined;
  const lines: string[] = [];

  beforeEach(() => {
    // Short: the socket path must fit in sun_path.
    root = mkdtempSync(join("/tmp", "fsm-"));
    gitDir = join(root, "g");
    mkdirSync(gitDir);
    writeFileSync(join(root, ".git"), `gitdir: ${gitDir}\n`);
    lines.length = 0;
  });

  afterEach(() => {
    stop?.();
    stop = undefined;
    rmSync(root, { recursive: true, force: true });
  });

  function daemon(answer: (request: string) => string | null): string[] {
    const requests: string[] = [];
    const server = Bun.listen({
      unix: join(gitDir, "fsmonitor--daemon.ipc"),
      socket: {
        data(socket, chunk) {
          const payload = readPktLines(Buffer.from(chunk));
          if (payload === null) return;
          requests.push(payload.toString());
          const reply = answer(payload.toString());
          if (reply !== null) socket.write(pkt(reply) + "0000");
        },
      },
    });
    stop = () => server.stop(true);
    return requests;
  }

  const source = () =>
    fsmonitorChangeSource(root, (line) => {
      lines.push(line);
    });

  test("no daemon: unknown, silently", async () => {
    expect(await source()("builtin:1")).toEqual({
      kind: "unknown",
      token: null,
    });
    expect(lines).toEqual([]);
  });

  test("asks with the record's token and reads the daemon's answer", async () => {
    const requests = daemon(() => "builtin:0.1.2:7\0ws/x/package.json\0");
    expect(await source()("builtin:0.1.2:5")).toEqual({
      kind: "since",
      token: "builtin:0.1.2:7",
      paths: ["ws/x/package.json"],
    });
    expect(requests).toEqual(["builtin:0.1.2:5"]);
  });

  test("no token yet: asks with one no daemon issued", async () => {
    const requests = daemon(() => "builtin:0.1.2:7\0/\0");
    expect(await source()(null)).toEqual({
      kind: "unknown",
      token: "builtin:0.1.2:7",
    });
    expect(requests[0]).not.toMatch(/^builtin:0\.1\.2/);
  });

  test("an answer it cannot read: unknown, and says why", async () => {
    daemon(() => "not a token\0");
    expect(await source()("builtin:1")).toEqual({
      kind: "unknown",
      token: null,
    });
    expect(lines.join("\n")).toMatch(/fsmonitor daemon answered/);
  });

  test("a daemon that never answers: unknown within the budget", async () => {
    daemon(() => null);
    const t0 = performance.now();
    expect(await source()("builtin:1")).toEqual({
      kind: "unknown",
      token: null,
    });
    expect(performance.now() - t0).toBeLessThan(5_000);
  });
});
