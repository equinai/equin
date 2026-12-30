// The piano recorder as a per-user login service: always on, and apart from
// the backends, whose restart on every deploy would cut a session.
import { HOME_DIR } from "@plugins/infra/plugins/paths/plugins/data-root-layout/core";
import { cargoBinary } from "@plugins/infra/plugins/deps/plugins/rust/deps";
import { componentIdentity } from "@plugins/infra/plugins/launcher/plugins/login-services/core";
import { defineLoginService } from "@plugins/infra/plugins/launcher/plugins/login-services/machine";
import { pianoCaptureConfig } from "../core";
import { pianoCaptureLogs, pianoSessionsDir } from "../data-dirs";
import { pianoRecorder } from "../deps";

export const pianoRecorderService = defineLoginService({
  id: "dev.equin.piano-recorder",
  owner: "apps/sonata/piano-capture",
  description: "equin piano recorder (saves what is played on a MIDI piano)",
  forUser: {
    name: "the piano recorder",
    gives:
      "When a digital piano is connected to your Mac, everything you play on it is saved on this computer.",
  },
  // Bluetooth MIDI devices belong to the user's desktop session.
  session: "graphical",
  // CoreMIDI.
  platforms: ["darwin"],
  // Off until the user turns it on.
  setting: pianoCaptureConfig,
  dep: pianoRecorder,
  executable: {
    name: "equin-piano-recorder",
    build: (ready) => ({
      file: cargoBinary(ready),
      identity: componentIdentity(pianoRecorder.id, ready.identity),
    }),
  },
  spec: (ready, executable) => ({
    argv: [executable, "--out", pianoSessionsDir.ensureSync()],
    cwd: ready.dir,
    env: { HOME: HOME_DIR, PATH: "/usr/bin:/bin:/usr/sbin:/sbin" },
    stdioLog: pianoCaptureLogs.file("recorder-stdio.log"),
  }),
});

export default [pianoRecorderService];
