import type { ReactElement } from "react";
import { Part } from "@plugins/primitives/plugins/css/plugins/surface-parts/web";
import { Text } from "@plugins/primitives/plugins/css/plugins/text/web";

/**
 * Text the user approves or reads back, exactly: a command, the processes to
 * stop, an output. Whole and wrapped, never cut: what is approved is what is
 * shown.
 */
export function Verbatim({
  text,
  testId,
}: {
  text: string;
  testId: string;
}): ReactElement {
  return (
    <Part.Card inset="compact" wash="neutral">
      <Text
        as="p"
        variant="code"
        className="whitespace-pre-wrap break-all"
        data-testid={testId}
      >
        {text}
      </Text>
    </Part.Card>
  );
}
