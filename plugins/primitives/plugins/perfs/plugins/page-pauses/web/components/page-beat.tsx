import { useEffect } from "react";
import { runBeats } from "../internal/pauses";

/** Runs the page's beat (`runBeats`) for as long as the page lives. */
export function PageBeat() {
  useEffect(runBeats, []);
  return null;
}
