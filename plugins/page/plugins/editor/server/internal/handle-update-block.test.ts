/**
 * `PATCH /api/blocks/:id` cannot change a block's type. Retyping one row into or
 * out of `page` would leave its descendants filed (`page_id`) under the wrong
 * page, so the body has no `type`, and one that names it is refused before the
 * handler reads or writes anything — which is why this suite needs no database.
 */

import { describe, test, expect } from "bun:test";
import { handleUpdateBlock } from "./handle-update-block";

/** The status and text the endpoint answers `body` with. */
async function patch(body: unknown): Promise<{ status: number; text: string }> {
  const req = new Request("http://test.invalid/api/blocks/b1", {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const res = await handleUpdateBlock(req, { id: "b1" });
  return { status: res.status, text: await res.text() };
}

describe("PATCH /api/blocks/:id refuses a type", () => {
  test.each([
    ["content into a page", { type: "page", data: { title: "T", icon: null } }],
    ["a page into content", { type: "text", data: { text: [] } }],
    ["a type alone", { type: "page" }],
    ["a type beside a fold", { type: "page", expanded: true }],
  ])("%s", async (_name, body) => {
    const { status, text } = await patch(body);
    expect(status).toBe(400);
    expect(text).toContain("type");
  });
});
