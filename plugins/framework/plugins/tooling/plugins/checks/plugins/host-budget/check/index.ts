import {
  hostCpuCeiling,
  cpuBudget,
  E2E_CALL_SLOTS,
  HOST_POOLS,
  hostPoolsFor,
  type HostFacts,
} from "@plugins/infra/plugins/host/plugins/host-admission/core";

type CheckResult = { ok: true } | { ok: false; message: string; hint?: string };
type Check = { id: string; description: string; run(): Promise<CheckResult> };

/**
 * How far the total admitted concurrency may exceed the host's core count.
 *
 * **This is a stampede bar, not a model of the box.** It is deliberately not a
 * scheduling claim: admitted holders are mostly NOT CPU-saturating (`heavy-read`
 * and `worktree-mutate` are IO-bound, `push` waits on git and the network), and
 * the box runs far more un-admitted work than admitted work — ~16 backends,
 * agent sessions, editors, one Postgres — so pretending to schedule cores here
 * would be false precision dressed as rigour. What the bar is FOR is catching a
 * pool declared at an implausible size: at 2× the core count today's declarations
 * sit at 34 of 32 + 2 (`ALLOWANCES`) on the reference host, and a `size: 50`
 * pool trips it loudly.
 */
const MAX_OVERSUBSCRIPTION = 2;

/**
 * Named allowances above the bar: slots a pool reserves for one interactive
 * kind of holder, each admitted on its own measured case. Not headroom — a
 * new or larger pool still has to fit under `MAX_OVERSUBSCRIPTION` alone.
 *
 * - `e2e` call slots (`E2E_CALL_SLOTS`): the slot only an agent-browser call
 *   may take, beside the script slots. The bar sat at 32 of 32 when it was
 *   added (2026-12-08). Without it calls queued behind 41–51 min script
 *   runs (two agent calls waited ≥ 110 s and ≥ 226 s); carved out of the
 *   script slots instead, script waits would go from 37 to 461 min over
 *   2026-12-06 → 12-08 (op-log replay, host-admission's CLAUDE.md).
 * - the `dep-store-copy` slot: a pool that bounds DOWN work that ran
 *   unadmitted — seed copies of the dependency-store pool (`cp -cR`, metadata
 *   load, ~1 s of CPU per 10 s), 2–4 at once on 2026-12-20 while main's reads
 *   took 0.7–1.4 s. It admits nothing that did not already run; counting it
 *   against the bar would make bounding work cost room.
 */
const ALLOWANCES = {
  "e2e call slots": E2E_CALL_SLOTS,
  "dep-store copy": HOST_POOLS["dep-store-copy"].size,
} as const;
const allowed = Object.values(ALLOWANCES).reduce((sum, n) => sum + n, 0);

/**
 * The host the table is judged on: a fixed reference dev box, never the machine
 * running the check. The bar is about a DECLARATION (a pool at an implausible
 * size), so its verdict must be a property of the source. Judged on the running
 * host, the constant-size pools alone (db-fork, browser-fetch, type-check-worker,
 * …: Σ 11 today) exceed 2× the cores of any host under 6 cores, so every build
 * on a 4-core VPS failed whatever the code said.
 */
const REFERENCE_HOST: HostFacts = { cpus: 16, ramBytes: 64 * 2 ** 30 };

// The property: the total number of holders host admission can admit at once —
// every pool's cardinality cap, plus the elastic fleet `B` — must stay within a
// small multiple of the host's cores.
//
// This is NOT the old assertion. Until 2026-09-09 each pool declared a CPU cost
// that was subtracted from the ceiling before `B` was taken, and this check
// asserted the residual had not gone non-positive. Nothing reserves any more (see
// `research/2026-09-09-global-host-pools-stop-reserving-cpu.md`): `B` is a pure
// function of host facts, so nothing a pool declares can push it anywhere and
// that failure mode no longer exists. What CAN still go wrong is a pool declared
// at a size nobody sanity-checked — `host-pools-declared` stops a pool being
// created outside `host-admission`, but it says nothing about how big one is.
//
// Sizes live in `HOST_POOLS` (the single source the pools themselves read), so
// this check reads the numbers WITHOUT importing any server pool code.
const check: Check = {
  id: "host-budget",
  description: `Total admitted concurrency (Σ host-pool sizes + the fleet B) must stay within ${MAX_OVERSUBSCRIPTION}× the cores of a reference ${REFERENCE_HOST.cpus}-core host, plus named allowances for reserved interactive slots`,
  async run() {
    const ceiling = hostCpuCeiling(REFERENCE_HOST);
    const limit = ceiling * MAX_OVERSUBSCRIPTION + allowed;
    const pools = hostPoolsFor(REFERENCE_HOST);
    const pooled = Object.values(pools).reduce((sum, p) => sum + p.size, 0);
    const { B } = cpuBudget(REFERENCE_HOST);
    const total = pooled + B;

    if (total > limit) {
      const breakdown = Object.entries(pools)
        .map(([id, p]) => `${id}: ${p.size}`)
        .concat(`cpu (fleet B): ${B}`)
        .join("\n    ");
      return {
        ok: false,
        message:
          `host pools admit up to ${total} concurrent holders (Σ pool sizes ${pooled} + fleet B ${B}), ` +
          `over the ${limit} allowed on the reference ${ceiling}-core host (${MAX_OVERSUBSCRIPTION}× the core count, plus ${allowed} named allowance${allowed === 1 ? "" : "s"}: ${Object.entries(
            ALLOWANCES,
          )
            .map(([k, n]) => `${k} ${n}`)
            .join(", ")}).\n    ${breakdown}`,
        hint: "Lower a pool's size in host-admission/core's HOST_POOLS — a pool's size is a cardinality cap on a kind of work, so an implausibly large one is a wiring mistake, not a budget decision.",
      };
    }

    return { ok: true };
  },
};

export default check;
