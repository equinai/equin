import {
  watchForCommand,
  type FileWatcher,
} from "@plugins/infra/plugins/file-watcher/cli";

/**
 * Do `fn` while following the writes to `file`, for a live display: `look` runs
 * on each write, and once more when `fn` is over, however it ended.
 *
 * The display never fails the work. A watch that cannot be armed (no native
 * addon, no descriptor or inotify watch left), a `look` that throws and a watch
 * that fails to stop are said once, on stderr; `fn` runs either way, and what it
 * returns or throws is what this does. The watch is stopped even when `fn`
 * throws: an open one would keep the process alive for good.
 *
 * `what` names the display in that line. Whoever needs what the file says after
 * `fn` reads it itself, and fails loudly there.
 */
export async function followingFile<T>(
  opts: { file: string; name: string; what: string; look: () => void },
  fn: () => Promise<T>,
): Promise<T> {
  let said = false;
  const say = (err: unknown): void => {
    if (said) return;
    said = true;
    console.error(`${opts.what} may not show live; the work goes on:`, err);
  };
  const look = (): void => {
    try {
      opts.look();
    } catch (err) {
      say(err);
    }
  };
  let following: FileWatcher | undefined;
  try {
    following = await watchForCommand({
      files: [opts.file],
      writesWhileOpen: true,
      name: opts.name,
      onChange: look,
      onLost: look,
    });
  } catch (err) {
    say(err);
  }
  try {
    return await fn();
  } finally {
    try {
      await following?.stop();
    } catch (err) {
      say(err);
    }
    look();
  }
}
