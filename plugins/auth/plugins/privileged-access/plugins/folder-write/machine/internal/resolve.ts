import { join, normalize } from "node:path";
import {
  SIGNED_BELOW_HOME,
  judgeFolder,
  type ClosedPlace,
  type FolderVerdict,
} from "@plugins/infra/plugins/launcher/plugins/granted-folders/core";
import {
  folderGrantsPlaces,
  FolderUnreachable,
  realFolder,
} from "@plugins/infra/plugins/launcher/plugins/granted-folders/machine";
import { dataRoot, mainWorkingTree } from "@plugins/infra/plugins/paths/core";
import { REPO_ROOT } from "@plugins/infra/plugins/paths/plugins/repo-root/core";
import { stat } from "@plugins/packages/plugins/timed-fs/core";

/** A folder as the agent typed it, found on disk and judged. */
export type FoundFolder =
  | { kind: "folder"; path: string; verdict: FolderVerdict }
  | { kind: "refused"; why: string };

function isCode(err: unknown, code: string): boolean {
  return (err as NodeJS.ErrnoException).code === code;
}

/** Whether `path` is there and is not a folder. */
async function isOther(path: string): Promise<boolean> {
  try {
    return !(await stat(path)).isDirectory();
  } catch (err) {
    if (isCode(err, "ENOENT")) return false;
    throw err;
  }
}

/** Find what `typed` names (`~` is the home) and whether it may be asked for. */
export async function findFolder(
  typed: string,
  home: string,
  closed: readonly ClosedPlace[],
): Promise<FoundFolder> {
  const spelled =
    typed === "~"
      ? home
      : typed.startsWith("~/")
        ? join(home, typed.slice(2))
        : typed;
  if (!spelled.startsWith("/"))
    return {
      kind: "refused",
      why: `"${typed}" is not a full path: start it with / or ~/`,
    };
  let path: string;
  try {
    path = await realFolder(normalize(spelled).replace(/(?<=.)\/+$/, ""));
    if (await isOther(path))
      return {
        kind: "refused",
        why: `${typed} is a file: ask for the folder it is in`,
      };
  } catch (err) {
    if (err instanceof FolderUnreachable)
      return { kind: "refused", why: err.message };
    throw err;
  }
  return {
    kind: "folder",
    path,
    verdict: judgeFolder(path, {
      home: await realFolder(home),
      signed: await signedPlaces(home),
      closed,
    }),
  };
}

/**
 * The folders below `home` that take Touch ID, as spelled and by real path: a
 * request is judged by its real path, and any of them may be a link (dotfiles).
 */
async function signedPlaces(home: string): Promise<string[]> {
  const spelled = SIGNED_BELOW_HOME.map((name) => join(home, name));
  const real = await Promise.all(
    spelled.map(async (path) => {
      try {
        return [await realFolder(path)];
      } catch (err) {
        // A link to nothing leads to no folder a request could name.
        if (err instanceof FolderUnreachable) return [];
        throw err;
      }
    }),
  );
  return [...new Set([...spelled, ...real.flat()])];
}

/** The places no request may name, by real path. */
export async function closedPlaces(): Promise<ClosedPlace[]> {
  const main = await mainWorkingTree(REPO_ROOT);
  const places = [
    ...(main === null
      ? []
      : [
          {
            path: main as string,
            why: "the main checkout and the agents' worktrees: edit your own worktree, and push lands it",
            guarded: false,
          },
        ]),
    {
      path: dataRoot() as string,
      why: "the app's own data: its commands already write there, a hand edit does not",
      guarded: false,
    },
    ...(await folderGrantsPlaces()).map((path) => ({
      path,
      why: "the record of the folders the user granted",
      guarded: true,
    })),
    // Holds the whole disk again (`/System/Volumes/Data`).
    ...(process.platform === "darwin"
      ? [{ path: "/System", why: "macOS's own", guarded: false }]
      : []),
  ];
  return Promise.all(
    places.map(async (p) => ({ ...p, path: await realFolder(p.path) })),
  );
}
