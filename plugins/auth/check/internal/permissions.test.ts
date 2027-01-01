import { expect, test } from "bun:test";
import {
  definedPermission,
  definingPlugin,
  uncontributed,
} from "./permissions";

test("a definition is named by its exported const, and belongs to its plugin", () => {
  expect(
    definedPermission("export const mailP = defineOAuthPermission({"),
  ).toBe("mailP");
  expect(definedPermission("use(defineOAuthPermission({")).toBeNull();
  expect(
    definingPlugin("plugins/apps/plugins/mail/core/internal/permission.ts"),
  ).toBe("plugins/apps/plugins/mail");
  expect(definingPlugin("plugins/auth/scripts/probe.ts")).toBeNull();
  expect(definingPlugin("plugins/auth/web/internal/x.test.ts")).toBeNull();
});

test("only a permission the web barrel contributes counts", () => {
  const d = (name: string) => ({ plugin: "plugins/auth", name, at: "x:1" });
  const barrel = `contributions: [
    Auth.Permission({ permission: one }),
    Auth.Permission({
      permission: two,
      useEnabled: useTwo,
    }),
  ]`;
  expect(uncontributed([d("one"), d("two"), d("three")], barrel)).toEqual([
    d("three"),
  ]);
  expect(uncontributed([d("one")], null)).toEqual([d("one")]);
});
