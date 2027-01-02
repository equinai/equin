import { useState } from "react";
import {
  isolatedExhibit,
  type Exhibit,
} from "@plugins/plugin-meta/plugins/exhibits/core";
import { Stack } from "@plugins/primitives/plugins/css/plugins/spacing/web";
import { PlayButton } from "../../web";

/** At rest, playing, with its ring, disabled — the first toggles. */
function States() {
  const [playing, setPlaying] = useState(false);
  return (
    <Stack direction="row" gap="lg" align="center">
      <PlayButton playing={playing} onToggle={() => setPlaying((p) => !p)} />
      <PlayButton playing onToggle={() => {}} />
      <PlayButton playing ring onToggle={() => {}} />
      <PlayButton playing={false} disabled onToggle={() => {}} />
    </Stack>
  );
}

export const playButtonExhibits: Exhibit[] = [
  isolatedExhibit({
    id: "play-button/states",
    label: "Play button — rest, playing, playing with its ring, disabled",
    widths: [360],
    render: () => <States />,
  }),
];
