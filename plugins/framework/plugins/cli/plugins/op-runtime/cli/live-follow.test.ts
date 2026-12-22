import { afterEach, expect, spyOn, test } from "bun:test";
import {
  appendFileSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnCaptured } from "@plugins/infra/plugins/spawn/core";
import { followingFile } from "./live-follow";

const errors = spyOn(console, "error").mockImplementation(() => {});
afterEach(() => errors.mockClear());

const dir = (): string => mkdtempSync(join(tmpdir(), "live-follow-"));

test("looks at each write while the work runs, and once at its end", async () => {
  const file = join(dir(), "f");
  writeFileSync(file, "");
  let seen = "";
  let heard = (): void => {};
  const live = new Promise<void>((resolve) => (heard = resolve));
  const result = await followingFile(
    {
      file,
      name: "t",
      what: "it",
      look: () => {
        seen = readFileSync(file, "utf8");
        if (seen === "a") heard();
      },
    },
    async () => {
      appendFileSync(file, "a");
      await live;
      appendFileSync(file, "b");
      return 7;
    },
  );
  expect(result).toBe(7);
  expect(seen).toBe("ab");
  expect(errors).not.toHaveBeenCalled();
});

test("a watch that cannot be armed: said once, the work done, the end still looked at", async () => {
  const looks: string[] = [];
  const result = await followingFile(
    {
      file: join(dir(), "no-such-dir", "f"),
      name: "t",
      what: "it",
      look: () => looks.push("look"),
    },
    () => Promise.resolve(7),
  );
  expect(result).toBe(7);
  expect(looks).toEqual(["look"]);
  expect(errors).toHaveBeenCalledTimes(1);
});

test("a look that throws never replaces what the work did", async () => {
  const opts = {
    file: join(dir(), "f"),
    name: "t",
    what: "it",
    look: () => {
      throw new Error("look");
    },
  };
  expect(await followingFile(opts, () => Promise.resolve(7))).toBe(7);
  await expect(
    followingFile(opts, () => Promise.reject(new Error("work"))),
  ).rejects.toThrow("work");
});

test("work that throws leaves no watch holding the process", async () => {
  const file = join(dir(), "f");
  const child = await spawnCaptured(
    [
      process.execPath,
      "-e",
      `import { followingFile } from ${JSON.stringify(join(import.meta.dir, "live-follow.ts"))};
       await followingFile(
         { file: ${JSON.stringify(file)}, name: "t", what: "it", look: () => {} },
         () => Promise.reject(new Error("work")),
       ).catch((err) => console.log("threw", err.message));`,
    ],
    { timeoutMs: 20_000 },
  );
  expect(child.stdout).toContain("threw work");
  expect(child.timedOut).toBe(false);
  expect(child.exitCode).toBe(0);
});
