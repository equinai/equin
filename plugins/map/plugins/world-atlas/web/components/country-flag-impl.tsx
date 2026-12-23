import type { ReactElement } from "react";
import flagsJson from "../internal/flags.json";

const FLAGS: Readonly<Record<string, string | null>> = flagsJson;

export interface CountryFlagProps {
  readonly name: string;
}

/** A country's flag, in its own proportions; nothing for a place with none. */
export function CountryFlag({ name }: CountryFlagProps): ReactElement | null {
  const flag = FLAGS[name];
  if (flag === undefined) throw new Error(`world-atlas: no flag of "${name}"`);
  if (flag === null) return null;
  return (
    <img
      className="wa-flag"
      // Nepal's is the one that is no rectangle: a frame would box it.
      data-framed={name === "Nepal" ? undefined : ""}
      src={flag}
      alt={`Flag of ${name}`}
      decoding="sync"
      draggable={false}
    />
  );
}
