// `bun check` / `bun lint` in this checkout: the root package.json's `check`
// and `lint` scripts, which Bun 1.5 runs in place of its own type checker and
// linter. Both of Bun's commands load the whole repo program — `bun check` on
// the root tsconfig (22.5k files, 2.3 GB peak), `bun lint --type-aware` (18
// threads, 5.4 GB peak, measured 2026-12-21) — with no host grant, the load
// that caused the 2026-11-25 duress episodes. Routed here, every spelling that
// reaches the script (`bun check`, `bun lint`, `bun run check`, `npm run lint`)
// runs `./equin check type-check` instead: the same TypeScript program and
// type-aware ESLint pass, under a host CPU grant reserved its measured weight,
// checking only what changed.
//
// It takes no other arguments: Bun appends the caller's (`bun lint --fix src`),
// and type-check has no spelling for them. Running it anyway would answer a
// question the caller did not ask, so they are refused, named. `bun lint
// --type-aware` is the one exception: type-check always runs the type-aware
// rules, so it asks nothing type-check does not answer.
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { REPO_ROOT } from "@plugins/infra/plugins/paths/plugins/repo-root/core";

const [tool, ...given] = process.argv.slice(2);
if (tool !== "check" && tool !== "lint")
  throw new Error(`bun-entry: expected "check" or "lint", got ${tool}`);

const root = REPO_ROOT;
const cli = join(root, "equin");
const args =
  tool === "lint" ? given.filter((a) => a !== "--type-aware") : given;

if (args.length > 0) {
  process.stderr.write(
    `\`bun ${tool}\` in an equin checkout runs \`./equin check type-check\` (TypeScript and type-aware ESLint, under a host CPU grant, checking what changed), which takes no arguments — not run: ${args.join(" ")}\n` +
      `Run \`./equin check type-check\` for the whole check. Bun's own ${tool === "check" ? "type checker" : "linter"} (\`bun ${tool} --no-script\`) loads the whole repo program with no host grant, so agents are refused it over a checkout.\n`,
  );
  process.exit(2);
}

const run = spawnSync(cli, ["check", "type-check"], {
  cwd: root,
  stdio: "inherit",
});
if (run.error) throw run.error;
process.exit(run.status ?? 1);
