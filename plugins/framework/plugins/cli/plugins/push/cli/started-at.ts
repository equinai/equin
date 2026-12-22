import {
  readEnv,
  unsetEnv,
} from "@plugins/infra/plugins/launcher/plugins/env-names/core";
import { wallNow } from "@plugins/packages/plugins/deadline/core";

// When the push was typed. `./equin` notes it before its pre-rebase stub and
// carries it across its re-exec, so the op starts there: the stub's rebase and
// the install that follows run before any code that can write a record.

/**
 * The longest a stub's rebase plus an install can plausibly take. An older
 * instant is one some long-lived parent leaked, not this push's.
 */
const MAX_AGE_MS = 60 * 60_000;

/**
 * The instant (epoch ms, whole seconds) the push was typed, taken out of the
 * env so no descendant inherits it. `undefined` when it is absent (an older
 * `./equin`, a CLI started without it) or cannot be true (not a number, in the
 * future, over an hour old): the op then starts when the driver opens it.
 */
export function takePushStartedAt(
  now = wallNow("human-time"),
): number | undefined {
  const raw = readEnv("PUSH_STARTED_AT");
  if (raw === undefined) return undefined;
  unsetEnv("PUSH_STARTED_AT");
  if (!/^\d+$/.test(raw)) return undefined;
  const startedAt = Number(raw) * 1000;
  return startedAt <= now && now - startedAt < MAX_AGE_MS
    ? startedAt
    : undefined;
}
