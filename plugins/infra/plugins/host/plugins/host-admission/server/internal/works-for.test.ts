import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AppPath } from "@plugins/infra/plugins/host-fs/plugins/user-path/core";
import { listWorksFor, publishWorksFor } from "./works-for";

test("a process says whom it works for until it releases the marker", async () => {
  const dir = mkdtempSync(join(tmpdir(), "works-for-")) as AppPath;
  try {
    const held = await publishWorksFor(4242, dir);
    expect(await listWorksFor(dir)).toEqual([
      { v: 1, pid: process.pid, forPid: 4242 },
    ]);
    await held.release();
    expect(await listWorksFor(dir)).toEqual([]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a marker whose publisher dropped it stays held", async () => {
  const dir = mkdtempSync(join(tmpdir(), "works-for-")) as AppPath;
  try {
    // Another process, which only publishes: a collected handle takes it down.
    const code = `
      const { publishWorksFor } = await import(${JSON.stringify(join(import.meta.dir, "works-for.ts"))});
      await publishWorksFor(4242, ${JSON.stringify(dir)});
      for (let i = 0; i < 20; i++) { Bun.gc(true); await Bun.sleep(10); }
      console.log("held");
      setInterval(() => {}, 1000);
    `;
    const child = Bun.spawn([process.execPath, "-e", code], { stdout: "pipe" });
    try {
      const { value } = await child.stdout.getReader().read();
      expect(new TextDecoder().decode(value)).toBe("held\n");
      expect(await listWorksFor(dir)).toEqual([
        { v: 1, pid: child.pid, forPid: 4242 },
      ]);
    } finally {
      child.kill();
      await child.exited;
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
