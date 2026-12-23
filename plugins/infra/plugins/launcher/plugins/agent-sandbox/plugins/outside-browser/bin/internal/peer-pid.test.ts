import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { peerPid } from "./peer-pid";

const LISTENER = `
  require("node:net").createServer((s) => s.write("token\\n"))
    .listen(process.argv[1], () => console.log("up"));
`;

test("names the process listening at the other end, not this one", async () => {
  const dir = mkdtempSync(join(tmpdir(), "peer-"));
  const path = join(dir, "s.sock");
  const child = Bun.spawn([process.execPath, "-e", LISTENER, path], {
    stdout: "pipe",
  });
  try {
    await child.stdout.getReader().read();
    const socket = connect(path);
    // As the lease asks: once the peer has said its token.
    await new Promise<void>((resolve, reject) => {
      socket.once("data", () => resolve());
      socket.once("error", reject);
    });
    expect(peerPid(socket)).toBe(child.pid);
    socket.destroy();
  } finally {
    child.kill();
    await child.exited;
    rmSync(dir, { recursive: true, force: true });
  }
});
