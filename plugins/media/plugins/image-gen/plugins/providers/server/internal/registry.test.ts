import { describe, expect, test } from "bun:test";
import {
  ImageProviderIdSchema,
  parseImageModelId,
  type ImageModelSpec,
} from "../../core/internal/model";
import {
  createProviderRegistration,
  registerProvider,
  type ImageProvider,
  type ProviderHandoff,
  type ProviderResult,
} from "./contribution";
import {
  ImageProviderContractError,
  UnknownImageModelError,
  collectImages,
  generateImages,
  resolveImageModel,
} from "./registry";
import { catalogOf } from "./catalog";
import { ImageRequestMisfitError } from "../../core/internal/settings";

const spec: ImageModelSpec = {
  key: "acme:m@1",
  label: "M",
  family: "Acme",
  mark: { emoji: "🧪", short: "1" },
  description: "",
  sizes: {
    "1:1": { width: 8, height: 8 },
    "3:2": { width: 16, height: 8 },
    "2:3": { width: 8, height: 16 },
  },
  pricing: {
    kind: "flat",
    usdPerImage: 0.01,
  },
  maxCount: 4,
  maxReferences: 1,
  transparency: false,
};

function image() {
  return {
    bytes: new Uint8Array([1]),
    mime: "image/png",
    width: 8,
    height: 8,
    revisedPrompt: null,
    seed: null,
    providerState: null,
  };
}

/** Registers through the contribution's own projection. */
function provider(
  id: string,
  answer: (count: number) => ProviderResult,
  models: readonly ImageModelSpec[] = [spec],
): ImageProvider {
  return registerProvider({
    id,
    label: id,
    maker: null,
    authProviderId: null,
    models,
    generate: async (req) => answer(req.settings.count),
  });
}

const ok = (n: number): ProviderResult => ({
  ok: true,
  slots: Array.from({ length: n }, () => ({
    ok: true as const,
    image: image(),
  })),
  costUsd: 0.01 * n,
});
const settings = {
  size: "1:1",
  quality: null,
  count: 2,
  transparent: false,
} as const;
const signal = new AbortController().signal;

describe("registration", () => {
  test("derives each model's id from the provider", () => {
    const p = provider("acme", ok);
    expect(p.models[0]!.id as string).toBe("acme/acme:m@1");
    expect(p.models[0]!.provider as string).toBe("acme");
  });
  test("refuses a bad id, a duplicate key, no models", () => {
    expect(() => provider("Acme", ok)).toThrow();
    expect(() => provider("acme", ok, [spec, spec])).toThrow("twice");
    expect(() => provider("acme", ok, [])).toThrow("no models");
  });
  test("a second provider with the same id is refused at registration", () => {
    const register = createProviderRegistration();
    const input = (id: string) => ({
      id,
      label: id,
      maker: null,
      authProviderId: null,
      models: [spec],
      generate: async () => ok(1),
    });
    register(input("a"));
    register(input("b"));
    expect(() => register(input("a"))).toThrow(
      'two image providers are registered as "a"',
    );
  });
});

describe("resolveImageModel", () => {
  test("finds the provider", () => {
    const ps = [provider("a", ok), provider("b", ok)];
    expect(
      resolveImageModel(parseImageModelId("b/acme:m@1"), ps).provider
        .id as string,
    ).toBe("b");
  });
  test("unknown model", () => {
    expect(() =>
      resolveImageModel(parseImageModelId("c/x"), [provider("a", ok)]),
    ).toThrow(UnknownImageModelError);
  });
});

describe("generateImages", () => {
  const req = (over: object = {}) => ({
    model: parseImageModelId("a/acme:m@1"),
    prompt: "p",
    settings,
    references: [],
    continueFrom: null,
    ...over,
  });
  test("passes a success through", async () => {
    const r = await generateImages(req(), signal, [provider("a", ok)]);
    expect(r.ok === true && r.slots.length).toBe(2);
  });
  test("passes a failure through as a value, with what it billed", async () => {
    const r = await generateImages(req(), signal, [
      provider("a", () => ({
        ok: false,
        error: { kind: "out-of-credit" },
        costUsd: 0,
      })),
    ]);
    expect(r).toEqual({
      ok: false,
      error: { kind: "out-of-credit" },
      costUsd: 0,
    });
  });
  test("a partial batch keeps its made images beside the failed one, and the whole batch's cost", async () => {
    const partial = (n: number): ProviderResult => ({
      ok: true,
      costUsd: 0.03,
      slots: Array.from({ length: n }, (_, i) =>
        i === n - 1
          ? {
              ok: false as const,
              error: { kind: "content-rejected" as const, message: "blocked" },
            }
          : { ok: true as const, image: image() },
      ),
    });
    const r = await generateImages(req(), signal, [provider("a", partial)]);
    if (r.ok !== true) throw new Error("expected a batch");
    expect(r.slots.map((s) => s.ok)).toEqual([true, false]);
    expect(r.slots[1]).toEqual({
      ok: false,
      error: { kind: "content-rejected", message: "blocked" },
    });
    expect(r.costUsd).toBe(0.03);
  });
  test("a cost that is not a finite non-negative number is a contract breach", async () => {
    const bad = (n: number): ProviderResult => ({ ...ok(n), costUsd: -1 });
    await expect(
      generateImages(req(), signal, [provider("a", bad)]),
    ).rejects.toThrow("cost of -1");
  });
  test("refuses a misfit before calling the provider", async () => {
    let called = false;
    const p = provider("a", (n) => {
      called = true;
      return ok(n);
    });
    const refs = [
      { bytes: new Uint8Array(), mime: "image/png" },
      { bytes: new Uint8Array(), mime: "image/png" },
    ];
    await expect(
      generateImages(req({ references: refs }), signal, [p]),
    ).rejects.toThrow(ImageRequestMisfitError);
    expect(called).toBe(false);
  });
  test("an image of another size is a contract breach", async () => {
    const wrongSize = (n: number): ProviderResult => {
      const r = ok(n);
      if (!r.ok) throw new Error("unreachable");
      return {
        ...r,
        slots: r.slots.map((s) =>
          s.ok ? { ok: true as const, image: { ...s.image, width: 9 } } : s,
        ),
      };
    };
    await expect(
      generateImages(req(), signal, [provider("a", wrongSize)]),
    ).rejects.toThrow("answered 9×8");
  });
  test("a short batch is a contract breach", async () => {
    await expect(
      generateImages(req(), signal, [provider("a", () => ok(1))]),
    ).rejects.toThrow(ImageProviderContractError);
  });
});

describe("handoff and collect", () => {
  const handoff = (over: Partial<ProviderHandoff> = {}): ProviderHandoff => ({
    ok: "handoff",
    ticket: { task: "t1", checks: 0 },
    checkAfterMs: 1000,
    ...over,
  });
  function handingOff(
    collected: (ticket: unknown) => ProviderResult | ProviderHandoff,
    first: ProviderHandoff = handoff(),
  ): ImageProvider {
    return registerProvider({
      id: "a",
      label: "A",
      maker: null,
      authProviderId: null,
      models: [spec],
      generate: async () => first,
      collect: async (req) => collected(req.ticket),
    });
  }
  const genReq = {
    model: parseImageModelId("a/acme:m@1"),
    prompt: "p",
    settings,
    references: [],
    continueFrom: null,
  };
  const collectReq = {
    model: parseImageModelId("a/acme:m@1"),
    settings,
    ticket: { task: "t1", checks: 0 },
  };
  test("a handoff passes through", async () => {
    expect(
      await generateImages(genReq, signal, [handingOff(() => ok(2))]),
    ).toEqual(handoff());
  });
  test("collect hands the ticket back and holds the result to the contract", async () => {
    const seen: unknown[] = [];
    const r = await collectImages(collectReq, signal, [
      handingOff((t) => (seen.push(t), ok(2))),
    ]);
    expect(seen).toEqual([{ task: "t1", checks: 0 }]);
    expect(r.ok === true && r.slots.length).toBe(2);
    await expect(
      collectImages(collectReq, signal, [handingOff(() => ok(1))]),
    ).rejects.toThrow("answered 1");
  });
  test("a ticket that is not flat JSON is a contract breach", async () => {
    const nested = handoff({
      ticket: { deep: { x: 1 } } as unknown as ProviderHandoff["ticket"],
    });
    await expect(
      generateImages(genReq, signal, [handingOff(() => ok(2), nested)]),
    ).rejects.toThrow("not flat JSON");
  });
  test("a delay outside 0–60 s is a contract breach", async () => {
    await expect(
      generateImages(genReq, signal, [
        handingOff(() => ok(2), handoff({ checkAfterMs: 120_000 })),
      ]),
    ).rejects.toThrow("120000 ms");
  });
  test("collecting from a provider that never hands off is a contract breach", async () => {
    await expect(
      collectImages(collectReq, signal, [provider("a", ok)]),
    ).rejects.toThrow("never hands one off");
  });
});

describe("continueFrom", () => {
  function recording(seen: unknown[]) {
    return registerProvider({
      id: "a",
      label: "A",
      maker: null,
      authProviderId: null,
      models: [spec],
      generate: async (req) => {
        seen.push(req.continueFrom);
        return {
          ok: true,
          costUsd: null,
          slots: Array.from({ length: req.settings.count }, () => ({
            ok: true as const,
            image: { ...image(), providerState: "s2" },
          })),
        };
      },
    });
  }
  const base = {
    model: parseImageModelId("a/acme:m@1"),
    prompt: "p",
    settings,
    references: [],
  };
  test("its own provider's state is handed on; results are stamped", async () => {
    const seen: unknown[] = [];
    const r = await generateImages(
      {
        ...base,
        continueFrom: {
          provider: ImageProviderIdSchema.parse("a"),
          state: "s1",
        },
      },
      signal,
      [recording(seen)],
    );
    expect(seen).toEqual(["s1"]);
    const first = r.ok === true ? r.slots[0] : undefined;
    expect(first?.ok && first.image.providerState).toEqual({
      provider: ImageProviderIdSchema.parse("a"),
      state: "s2",
    });
  });
  test("another provider's state is dropped", async () => {
    const seen: unknown[] = [];
    await generateImages(
      {
        ...base,
        continueFrom: {
          provider: ImageProviderIdSchema.parse("b"),
          state: "x",
        },
      },
      signal,
      [recording(seen)],
    );
    expect(seen).toEqual([null]);
  });
  test("no state stays null", async () => {
    const r = await generateImages({ ...base, continueFrom: null }, signal, [
      provider("a", ok),
    ]);
    const first = r.ok === true ? r.slots[0] : undefined;
    expect(first?.ok && first.image.providerState).toBeNull();
  });
});

test("registration refuses an empty label", () => {
  expect(() =>
    registerProvider({
      id: "a",
      label: "",
      maker: null,
      authProviderId: null,
      models: [spec],
      generate: async () => ok(1),
    }),
  ).toThrow();
});

test("catalogOf lists data only", () => {
  const c = catalogOf([provider("a", ok)]);
  expect(Object.keys(c.providers[0]!).sort()).toEqual([
    "authProviderId",
    "id",
    "label",
    "maker",
    "models",
  ]);
});
