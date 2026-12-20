// Which folder the setting names, and whether agents may be handed it. Pure:
// strings in, a string or a refusal out.

/** The configured Agent output folder cannot be used; the message says why and where to change it. */
export class AgentOutputFolderError extends Error {
  constructor(configured: string, why: string) {
    super(
      `The Agent output folder "${configured}" cannot be used: ${why}. Change it in the main instance's Settings → Config → Agent output folder.`,
    );
    this.name = "AgentOutputFolderError";
  }
}

/** `path` with `.`, `..`, doubled and trailing slashes collapsed. Absolute in, absolute out. */
function normalize(path: string): string {
  const out: string[] = [];
  for (const segment of path.split("/")) {
    if (segment === "" || segment === ".") continue;
    if (segment === "..") out.pop();
    else out.push(segment);
  }
  return `/${out.join("/")}`;
}

function within(path: string, dir: string): boolean {
  return path === dir || path.startsWith(dir === "/" ? "/" : `${dir}/`);
}

/**
 * The absolute folder `configured` names (`~` is `home`), or a throw
 * ({@link AgentOutputFolderError}) when agents must not be handed it:
 *
 * - the home directory itself, or a folder holding it: the point of the
 *   folder is that agents' files stop landing among the user's own;
 * - a folder holding a checkout or the data root, or inside one (`closed`:
 *   this checkout, the repository's main checkout — a worktree sits inside it
 *   — and the data root, which holds main's slots): the write list would then
 *   open main, or put kept files in a tree git tracks or the app manages.
 *
 * Compared as spelled: the folder may not exist yet, and it is the user's own
 * path (a sync read of it may wait on a macOS permission prompt).
 */
export function checkedAgentOutputFolder(
  configured: string,
  host: {
    home: string;
    /** Places the folder may neither hold nor sit in, each with what it is ("the checkout", "the data root"). */
    closed: readonly { path: string; what: string }[];
  },
): string {
  const refuse = (why: string): never => {
    throw new AgentOutputFolderError(configured, why);
  };
  const raw = configured.trim();
  if (raw === "") return refuse("it is empty");
  const expanded =
    raw === "~"
      ? host.home
      : raw.startsWith("~/")
        ? `${host.home}/${raw.slice(2)}`
        : raw;
  if (!expanded.startsWith("/"))
    return refuse("it must be an absolute path, or start with ~");
  const folder = normalize(expanded);
  const home = normalize(host.home);
  if (folder === home) return refuse("it is the home folder itself");
  if (within(home, folder)) return refuse("it holds the home folder");
  for (const { path, what } of host.closed) {
    const place = normalize(path);
    if (within(folder, place)) return refuse(`it is inside ${what} ${place}`);
    if (within(place, folder)) return refuse(`it holds ${what} ${place}`);
  }
  return folder;
}
