import type { ReactNode } from "react";
import { Center } from "@plugins/primitives/plugins/css/plugins/center/web";
import { Fill } from "@plugins/primitives/plugins/css/plugins/fill/web";
import { rigidClass } from "@plugins/primitives/plugins/css/plugins/rigid/web";
import { Stack } from "@plugins/primitives/plugins/css/plugins/spacing/web";
import { Part } from "@plugins/primitives/plugins/css/plugins/surface-parts/web";
import { Text } from "@plugins/primitives/plugins/css/plugins/text/web";
import { cn } from "@plugins/primitives/plugins/css/plugins/ui-kit/web";
import "./download-card.css";

const WASH = { tips: "attention", demo: "accent" } as const;

/**
 * One of the page's closing cards: an icon in a tile of the card's light, a
 * title over one line, and the way on (a pill) at the end of the row. The
 * `tone` names the light: `tips` the tips' warm bulb, `demo` the accent's
 * blue. The card washes in it (`equinDownloadTheme`'s wash tokens), its tile
 * is tinted with it (`download-card.css`). Below 16rem of words, the pill
 * wraps under them.
 */
export function DownloadCard({
  tone,
  icon,
  title,
  line,
  action,
}: {
  tone: "tips" | "demo";
  icon: ReactNode;
  title: string;
  line: string;
  action: ReactNode;
}) {
  return (
    <Part.Card wash={WASH[tone]}>
      <Stack
        direction="row"
        gap="none"
        align="center"
        wrap
        className="download-card-row"
      >
        <Center
          aria-hidden
          data-tone={tone}
          className={cn("download-card-tile", rigidClass())}
        >
          {icon}
        </Center>
        <Fill className="min-w-64">
          <Stack gap="none" align="start">
            <Text
              as="h3"
              variant="heading"
              className="font-semibold tracking-[-0.01em]"
            >
              {title}
            </Text>
            <Text
              as="p"
              variant="label"
              tone="muted"
              className="download-card-line font-normal"
            >
              {line}
            </Text>
          </Stack>
        </Fill>
        {action}
      </Stack>
    </Part.Card>
  );
}
