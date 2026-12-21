import { describe, expect, test } from "bun:test";
import { runEachFromBaseline } from "./state-runs";

/**
 * The incident's shape: a DataView's Properties saved to config on click, and
 * the harness's agent-write ledger putting the user's value back on restore.
 */
function savedFields() {
  const user = "word,en";
  let fields = user;
  let writes = 0;
  return {
    read: () => fields,
    write: (next: string) => {
      fields = next;
      writes++;
    },
    restore: () => {
      fields = user;
      return Promise.resolve();
    },
    writes: () => writes,
  };
}

describe("runEachFromBaseline", () => {
  test("a scene measured after one whose setup saved fields starts from the user's fields", async () => {
    const config = savedFields();
    const seen = await runEachFromBaseline(
      [
        "cards-fields-all",
        "cards-open",
        "cards-gallery-glyphs",
        "cards-search",
      ],
      config.restore,
      (scene) => {
        if (scene === "cards-fields-all")
          config.write("sp,ss,word,en,seen,last,state");
        if (scene === "cards-gallery-glyphs") config.write("sp,ss,word");
        return Promise.resolve([scene, config.read()] as const);
      },
    );
    expect(config.writes()).toBe(2);
    expect(seen).toEqual([
      ["cards-fields-all", "sp,ss,word,en,seen,last,state"],
      ["cards-open", "word,en"],
      ["cards-gallery-glyphs", "sp,ss,word"],
      ["cards-search", "word,en"],
    ]);
  });

  test("a one-state run never restores (the run's start repair is its baseline; --attach allows one state only)", async () => {
    let restores = 0;
    await runEachFromBaseline(
      ["cards"],
      () => {
        restores++;
        return Promise.resolve();
      },
      () => Promise.resolve(),
    );
    expect(restores).toBe(0);
  });

  test("a failed restore stops the run before the next state is measured", async () => {
    const ran: string[] = [];
    await expect(
      runEachFromBaseline(
        ["a", "b"],
        () => Promise.reject(new Error("could not restore")),
        (s) => {
          ran.push(s);
          return Promise.resolve();
        },
      ),
    ).rejects.toThrow("could not restore");
    expect(ran).toEqual(["a"]);
  });
});
