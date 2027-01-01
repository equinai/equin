// `verovio/esm` exports the log functions beside the toolkit, but its types
// name the toolkit alone (6.5.0).
import type { VerovioModule } from "verovio";

declare module "verovio/esm" {
  /** Keep the log for `getLog()` instead of printing it. */
  export function enableLogToBuffer(
    value: boolean,
    module: VerovioModule,
  ): void;
}
