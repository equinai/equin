import { isolatedExhibit } from "@plugins/plugin-meta/plugins/exhibits/core";
import { Stack } from "@plugins/primitives/plugins/css/plugins/spacing/web";
import { Button } from "../../web";

/** Each shape at rest, then busy for longer than the loading look's delay. */
function Shapes() {
  return (
    <Stack gap="sm">
      {[false, true].map((loading) => (
        <Stack key={String(loading)} direction="row" gap="sm" align="center">
          <Button loading={loading}>Save</Button>
          <div className="w-50">
            <Button
              variant="link"
              aspect="picture"
              loading={loading}
              aria-label="Play the cover"
            >
              <span className="aspect-video w-full rounded-md bg-primary" />
            </Button>
          </div>
        </Stack>
      ))}
    </Stack>
  );
}

export const buttonLoadingExhibits = [
  isolatedExhibit({
    id: "ui-kit/button-loading",
    label: "A Button at rest and loading — text, picture",
    widths: [420],
    render: () => <Shapes />,
  }),
];
