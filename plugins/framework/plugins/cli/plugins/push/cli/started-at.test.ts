import { describe, expect, test } from "bun:test";
import { readEnv } from "@plugins/infra/plugins/launcher/plugins/env-names/core";
import { withEnv } from "@plugins/infra/plugins/launcher/plugins/env-names/core/testing";
import { takePushStartedAt } from "./started-at";

const NOW = 1_800_000_000_500;
const seconds = (ms: number): string => String(Math.floor(ms / 1000));

describe("takePushStartedAt", () => {
  test("reads the instant and takes it out of the env", async () => {
    await withEnv({ PUSH_STARTED_AT: seconds(NOW - 90_000) }, () => {
      expect(takePushStartedAt(NOW)).toBe(NOW - 90_000 - 500);
      expect(readEnv("PUSH_STARTED_AT")).toBeUndefined();
    });
  });

  test("absent: the push starts at the driver's own first line", async () => {
    await withEnv({ PUSH_STARTED_AT: undefined }, () => {
      expect(takePushStartedAt(NOW)).toBeUndefined();
    });
  });

  test.each([
    ["empty", ""],
    ["not a number", "yesterday"],
    ["in the future", seconds(NOW + 60_000)],
    ["hours old: leaked by a long-lived parent", seconds(NOW - 5 * 3_600_000)],
    ["in ms", String(NOW)],
  ])("ignored but still taken out: %s", async (_, value) => {
    await withEnv({ PUSH_STARTED_AT: value }, () => {
      expect(takePushStartedAt(NOW)).toBeUndefined();
      expect(readEnv("PUSH_STARTED_AT")).toBeUndefined();
    });
  });
});
