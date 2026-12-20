import { isolatedExhibit } from "@plugins/plugin-meta/plugins/exhibits/core";
import { Stack } from "@plugins/primitives/plugins/css/plugins/spacing/web";
import { Text } from "@plugins/primitives/plugins/css/plugins/text/web";
import { defineScriptVar } from "@plugins/primitives/plugins/css/plugins/script-var/web";
import { Button, ControlSizeProvider, type PressableVariant } from "../../web";

const pressedFill = defineScriptVar({
  name: "--pressed-marked",
  reach: "subtree",
  why: "the exhibit box stands in for a theme scope; the pressed buttons below read it",
});
const pressedText = defineScriptVar({
  name: "--pressed-marked-foreground",
  reach: "subtree",
  why: "the exhibit box stands in for a theme scope; the pressed buttons below read it",
});
const pressedEdge = defineScriptVar({
  name: "--pressed-marked-border",
  reach: "subtree",
  why: "the exhibit box stands in for a theme scope; the pressed buttons below read it",
});

/**
 * The values a theme writes to draw Jukebox's mock Autoplay pill
 * (proto-1792801597-cohp0r: `.right button.on` — the accent label and
 * outline on the button's own fill), a marked toggle. Written on the exhibit's box, as a
 * theme's fragments write them on its scope.
 */
const MOCK_ON_PILL = {
  ...pressedFill.style("var(--outline-fill)"),
  ...pressedText.style("#f5a524"),
  ...pressedEdge.style("#f5a524"),
};

const VARIANTS: readonly PressableVariant[] = [
  "ghost",
  "outline",
  "frame",
  "dashed",
  "floating",
  "secondary",
];

/** Each pressable variant off, then on in each pressed look. */
function Pairs() {
  return (
    <Stack gap="xs">
      {VARIANTS.map((variant) => (
        <Stack key={variant} direction="row" gap="sm" align="center">
          <Button variant={variant} pressed={false} data-geo={`${variant}-off`}>
            {variant} off
          </Button>
          <Button variant={variant} pressed data-geo={`${variant}-on`}>
            {variant} shown
          </Button>
          <Button
            variant={variant}
            pressed
            pressedLook="marked"
            data-geo={`${variant}-marked`}
          >
            {variant} marked
          </Button>
        </Stack>
      ))}
    </Stack>
  );
}

export const buttonPressedExhibits = [
  // The theme's defaults: every pressable variant reads on vs off.
  isolatedExhibit({
    id: "ui-kit/button-pressed",
    label: "A pressed Button, per variant — theme defaults",
    widths: [360],
    render: () => <Pairs />,
  }),
  // The mock's Autoplay pill: an outline `sm` pill, off and on, under the
  // theme values that draw its `.on`.
  isolatedExhibit({
    id: "ui-kit/button-pressed-mock",
    label:
      "A pressed outline pill under a theme's pressed values (Jukebox's Autoplay)",
    widths: [360],
    render: () => (
      <div style={MOCK_ON_PILL}>
        <ControlSizeProvider size="sm">
          <Stack direction="row" gap="sm" align="center">
            <Button
              variant="outline"
              shape="pill"
              pressed={false}
              data-geo="autoplay-off"
            >
              ∞ Autoplay
            </Button>
            <Button
              variant="outline"
              shape="pill"
              pressed
              pressedLook="marked"
              data-geo="autoplay-on"
            >
              ∞ Autoplay
            </Button>
            <Text variant="caption">off · on</Text>
          </Stack>
        </ControlSizeProvider>
      </div>
    ),
  }),
];
