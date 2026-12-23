import { lazyComponent } from "@plugins/primitives/plugins/lazy-component/web";
import type { CountryFlagProps } from "./country-flag-impl";

/**
 * Lazy: the world's flags are most of a megabyte, so the map is drawn first.
 * They follow at once, so the first click finds them there.
 */
export const CountryFlag = lazyComponent<CountryFlagProps>(
  () => import("./country-flag-impl").then((m) => ({ default: m.CountryFlag })),
  { fallback: null, preload: "idle" },
);
