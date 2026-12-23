import { dlopen, ptr } from "bun:ffi";
import type { Socket } from "node:net";

// <sys/un.h> / <asm-generic/socket.h>. macOS answers the pid alone; Linux a
// `struct ucred { pid, uid, gid }`, whose first word is the pid.
const PEER = {
  darwin: { lib: "libc.dylib", level: 0, option: 0x002, words: 1 },
  linux: { lib: "libc.so.6", level: 1, option: 17, words: 3 },
} as const;

/**
 * The process at the other end of a connected Unix socket, as the kernel
 * names it: nothing the peer says, so nothing it can say wrong, and a script
 * of any checkout is named without sending anything.
 */
export function peerPid(socket: Socket): number {
  const { platform } = process;
  if (platform !== "darwin" && platform !== "linux")
    throw new Error(`no Unix-socket peer pid on ${platform}`);
  const fd: unknown = (socket as unknown as { _handle?: { fd?: unknown } })
    ._handle?.fd;
  if (typeof fd !== "number" || fd < 0)
    throw new Error("the socket has no file descriptor (not connected?)");
  const { lib, level, option, words } = PEER[platform];
  const { symbols, close } = dlopen(lib, {
    getsockopt: { args: ["i32", "i32", "i32", "ptr", "ptr"], returns: "i32" },
  });
  try {
    const value = new Int32Array(words);
    const length = new Uint32Array([value.byteLength]);
    if (symbols.getsockopt(fd, level, option, ptr(value), ptr(length)) !== 0)
      throw new Error("getsockopt named no peer (it closed the socket?)");
    const pid = value[0]!;
    if (pid <= 0) throw new Error(`getsockopt named peer pid ${pid}`);
    return pid;
  } finally {
    close();
  }
}
