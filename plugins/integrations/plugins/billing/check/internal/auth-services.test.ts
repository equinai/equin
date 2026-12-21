import { describe, expect, test } from "bun:test";
import { judgeExternalService } from "./auth-services";
import { catalogueEntries } from "../../core";

const GENERATED = `export const serverListEntries = {
  "external-services": [
    { node: "a", entry: {"id":"google-apis","hosts":["oauth2.googleapis.com"],"consoleUrl":"https://console.cloud.google.com/","transport":"http"} },
    { node: "b", entry: {"id":"notion","hosts":["api.notion.com"],"consoleUrl":"https://www.notion.so/","transport":"http"} },
  ],
};`;

describe("billing:auth-provider-service", () => {
  const ids = new Set(catalogueEntries(GENERATED).map((e) => e.id));

  test("a declared service id passes", () => {
    expect(judgeExternalService('  externalService: "notion",', ids)).toEqual({
      kind: "ok",
    });
  });

  test("a typo names no service", () => {
    expect(
      judgeExternalService('  externalService: "google-api",', ids),
    ).toEqual({ kind: "unknown", id: "google-api" });
  });

  test("a value the check cannot read is refused, not skipped", () => {
    expect(judgeExternalService("  externalService: NOTION_ID,", ids)).toEqual({
      kind: "not-literal",
      text: "NOTION_ID,",
    });
  });

  test("the field's type declaration and unrelated lines set nothing", () => {
    expect(judgeExternalService("  externalService: string;", ids)).toBeNull();
    expect(judgeExternalService('  id: "notion",', ids)).toBeNull();
  });
});
