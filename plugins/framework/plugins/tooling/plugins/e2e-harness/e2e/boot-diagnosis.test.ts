// How the note is assembled when reading the page fails. What a real browser
// answers for a real selector is `boot-marker-verify.ts`'s to prove.
import { describe, expect, test } from "bun:test";
import type { Page } from "playwright";
import { waitForMarker } from "./boot-diagnosis";

const playwrightTimeout = Object.assign(new Error("waitFor timed out"), {
  name: "TimeoutError",
});

/** A page whose marker never shows; `over` replaces how one signal is read. */
function stalledPage(
  over: {
    waitError?: Error;
    matches?: () => Promise<unknown>;
    text?: () => Promise<string>;
  } = {},
): Page {
  const page = {
    url: () => "http://app.test/home",
    evaluate: over.text ?? (async () => "Loading  the app"),
    locator: (selector: string) => ({
      first: () => ({
        waitFor: () => Promise.reject(over.waitError ?? playwrightTimeout),
      }),
      evaluateAll:
        selector === '[aria-busy="true"]'
          ? async () => []
          : (over.matches ?? (async () => ({ matches: 0, firstBox: "?" }))),
    }),
  };
  return page as unknown as Page;
}

async function failureOf(run: Promise<void>): Promise<Error> {
  try {
    await run;
  } catch (err) {
    if (err instanceof Error) return err;
    throw err;
  }
  throw new Error("expected waitForMarker to throw");
}

describe("waitForMarker", () => {
  test("a timeout says what the page was showing", async () => {
    const err = await failureOf(
      waitForMarker(stalledPage(), "#app", 5, async () => "frames: none"),
    );
    expect(err.message).toBe(
      [
        "boot: #app not visible after 5ms",
        "  url: http://app.test/home",
        "  marker: no element matches",
        "  loading: nothing aria-busy on the page",
        '  page text: "Loading the app"',
        "  frames: none",
      ].join("\n"),
    );
    expect(err.cause).toBe(playwrightTimeout);
  });

  test("signals that fail or never answer are named beside the rest", async () => {
    const err = await failureOf(
      waitForMarker(
        stalledPage({
          matches: () => Promise.reject(new Error("page closed")),
          text: () => new Promise<string>(() => {}),
        }),
        "#app",
        5,
        () => {
          throw new Error("no canvas");
        },
        20,
      ),
    );
    expect(err.message).toBe(
      [
        "boot: #app not visible after 5ms",
        "  url: http://app.test/home",
        "  marker: (could not read: page closed)",
        "  loading: nothing aria-busy on the page",
        "  page text: (could not read: no answer within 20ms)",
        "  describe: (could not read: no canvas)",
      ].join("\n"),
    );
    expect(err.cause).toBe(playwrightTimeout);
  });

  test("anything but a timeout is thrown as it came", async () => {
    const waitError = new Error("Unexpected token in selector");
    const err = await failureOf(
      waitForMarker(stalledPage({ waitError }), "#app[", 5),
    );
    expect(err).toBe(waitError);
  });
});
