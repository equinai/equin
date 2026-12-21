/** Who may change a permission's level: only the user's own browser, whatever is asked. */
import { expect, test } from "bun:test";
import { collectContributions } from "@plugins/framework/plugins/server-core/core";
import { MAIN_WRITE_GRANT_HEADER } from "@plugins/infra/plugins/endpoints/core";
import { handleSetPermissionLevel } from "./handlers";

const set = (headers: Record<string, string>, permission = "main.write") =>
  handleSetPermissionLevel(
    new Request(
      `http://main.test/api/privileged-access/permissions/${permission}/level`,
      {
        method: "POST",
        headers: { "content-type": "application/json", ...headers },
        body: JSON.stringify({ level: "signed" }),
      },
    ),
    { permission },
  );

const browser = { "sec-fetch-site": "same-origin" };

test("a tool, and a browser carrying a grant's token, are refused", async () => {
  expect((await set({})).status).toBe(403);
  expect(
    (await set({ ...browser, [MAIN_WRITE_GRANT_HEADER]: "x" })).status,
  ).toBe(403);
});

test("a permission no plugin declares is not found", async () => {
  collectContributions([]);
  expect((await set(browser, "test.nobody")).status).toBe(404);
});
