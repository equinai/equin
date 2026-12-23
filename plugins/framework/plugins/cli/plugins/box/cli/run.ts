/** `./equin box run '<command>'` — see `./index.ts`. */
import type { CliAction } from "@plugins/framework/plugins/cli/core";
import type { BoxOptions } from "./index";
import {
  asCli,
  BoxRefusal,
  emit,
  parseTier,
  runOnBox,
} from "./internal/session";
import { stdinRefusal, verifiedInputCommand } from "./internal/verified-input";

/** The input piped to this process, whole. */
async function pipedInput(): Promise<Uint8Array> {
  const input = new Uint8Array(await Bun.stdin.arrayBuffer());
  if (input.byteLength === 0)
    throw new BoxRefusal("--stdin was given, but the piped input is empty.");
  return input;
}

const run: CliAction<[string], BoxOptions> = (command, opts) =>
  asCli(async () => {
    const tier = parseTier(opts.tier, [1, 2, 3]);
    const target = { site: opts.site, server: opts.server, tier };
    if (opts.stdin !== true)
      return emit(
        await runOnBox({ ...target, command: () => command }),
        opts.out,
      );
    const refusal = stdinRefusal(tier, command, process.stdin.isTTY === true);
    if (refusal !== null) throw new BoxRefusal(refusal);
    const input = await pipedInput();
    return emit(
      await runOnBox({
        ...target,
        command: () => verifiedInputCommand(command, input),
        stdin: input,
      }),
      opts.out,
    );
  });

export default run;
