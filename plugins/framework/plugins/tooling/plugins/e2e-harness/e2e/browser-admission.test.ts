import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { serveBrowserSlot } from "@plugins/infra/plugins/host/plugins/browser-slot/core";

// The 2027-01-02 overload: a script outside any plugin's e2e/ folder opened
// browsers without asking anyone. Here such a script runs for real, against a
// run that refuses it, so it never reaches a deploy or a browser.
test("a scratch script that calls withBrowser asks its run for a slot first", async () => {
  let asked = 0;
  const run = await serveBrowserSlot({
    kind: "on-demand",
    hold: () => {
      asked++;
      return Promise.reject(new Error("no slot in this test"));
    },
  });
  const dir = mkdtempSync(join(tmpdir(), "scratch-"));
  const script = join(dir, "measure.ts");
  writeFileSync(
    script,
    `import { withBrowser } from ${JSON.stringify(join(import.meta.dir, "index.ts"))};
     await withBrowser(async () => console.log("browser open"));`,
  );
  try {
    const child = Bun.spawn(
      [process.execPath, script, "--url", "http://nobody.localhost:1/"],
      {
        env: { ...process.env, ...run.env },
        stdout: "pipe",
        stderr: "pipe",
      },
    );
    const out = await new Response(child.stdout).text();
    const exit = await child.exited;
    expect(asked).toBe(1);
    expect(exit).toBe(1);
    expect(out).toContain("no slot in this test");
    expect(out).not.toContain("browser open");
  } finally {
    rmSync(dir, { recursive: true, force: true });
    await run.close();
  }
}, 60_000);
