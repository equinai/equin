// The piano recorder's binary, built from rust/ (`./equin deps install piano-recorder`).
import { defineDep } from "@plugins/infra/plugins/deps/deps";
import { cargoBuild } from "@plugins/infra/plugins/deps/plugins/rust/deps";

export const pianoRecorder = defineDep({
  id: "piano-recorder",
  owner: "apps/sonata/piano-capture",
  description:
    "The piano recorder (equin-piano-recorder): saves every session played on a MIDI piano connected to this Mac",
  sizeHint: "≈1 MB",
  source: cargoBuild({
    crate: "plugins/apps/plugins/sonata/plugins/piano-capture/rust",
    bin: "equin-piano-recorder",
  }),
  updates: { none: "built from this checkout's own source" },
});

export default [pianoRecorder];
