import { afterEach, describe, expect, test } from "bun:test";
import { compactionContext } from "../core/endpoints";
import {
  CompactionContextRefusedError,
  compactionContextPath,
  fetchCompactionContext,
  hookAgentId,
  hookOutput,
} from "./client";

const servers: { stop(): unknown }[] = [];
afterEach(() => {
  for (const s of servers.splice(0)) s.stop();
});

function serve(
  handler: (req: Request) => Response | Promise<Response>,
): string {
  const server = Bun.serve({ port: 0, fetch: handler });
  servers.push(server);
  return `http://localhost:${server.port}`;
}

describe("compactionContextPath", () => {
  test("is the endpoint's route", () => {
    const route = compactionContext.route.replace(/^POST /, "");
    expect(compactionContextPath("conv-1")).toBe(
      route.replace(":id", "conv-1"),
    );
  });
});

describe("fetchCompactionContext", () => {
  test("returns the context the backend answers", async () => {
    let seen = "";
    let body: unknown;
    const baseUrl = serve(async (req) => {
      seen = `${req.method} ${new URL(req.url).pathname}`;
      body = await req.json();
      return Response.json({ context: "restored" });
    });
    expect(
      await fetchCompactionContext({
        baseUrl,
        conversationId: "conv-1",
        agentId: "a1",
      }),
    ).toBe("restored");
    expect(seen).toBe(`POST ${compactionContextPath("conv-1")}`);
    expect(body).toEqual({ agentId: "a1" });
  });

  test("retries a 5xx, then succeeds", async () => {
    let calls = 0;
    const baseUrl = serve(() =>
      ++calls < 3
        ? new Response("starting", { status: 503 })
        : Response.json({ context: "late" }),
    );
    const context = await fetchCompactionContext({
      baseUrl,
      conversationId: "c",
      agentId: null,
      sleep: () => Promise.resolve(),
    });
    expect(context).toBe("late");
    expect(calls).toBe(3);
  });

  test("a 4xx throws at once", async () => {
    let calls = 0;
    const baseUrl = serve(() => {
      calls++;
      return new Response("no", { status: 404 });
    });
    await expect(
      fetchCompactionContext({ baseUrl, conversationId: "c", agentId: null }),
    ).rejects.toBeInstanceOf(CompactionContextRefusedError);
    expect(calls).toBe(1);
  });

  test("gives up once the backend has been unreachable long enough", async () => {
    let t = 0;
    await expect(
      fetchCompactionContext({
        baseUrl: "http://127.0.0.1:1",
        conversationId: "c",
        agentId: null,
        sleep: (ms) => {
          t += ms;
          return Promise.resolve();
        },
        now: () => t,
      }),
    ).rejects.toBeInstanceOf(Error);
  });
});

describe("hookOutput", () => {
  test("nothing to restore prints nothing", () => {
    expect(hookOutput("")).toBe("");
  });

  test("context rides SessionStart's additionalContext", () => {
    expect(JSON.parse(hookOutput("x"))).toEqual({
      hookSpecificOutput: {
        hookEventName: "SessionStart",
        additionalContext: "x",
      },
    });
  });
});

describe("hookAgentId", () => {
  test("a sub-agent's hook names its agent", () => {
    expect(
      hookAgentId(
        JSON.stringify({
          session_id: "parent",
          source: "compact",
          agent_id: "a9",
        }),
      ),
    ).toBe("a9");
  });

  test("the conversation's own session has no agent", () => {
    expect(
      hookAgentId(JSON.stringify({ session_id: "s", source: "compact" })),
    ).toBe(null);
  });

  test("a payload that is not a JSON object throws", () => {
    expect(() => hookAgentId("")).toThrow();
    expect(() => hookAgentId("null")).toThrow();
    expect(() => hookAgentId(JSON.stringify({ agent_id: 3 }))).toThrow();
  });
});
