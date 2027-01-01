import { Stack } from "@plugins/primitives/plugins/css/plugins/spacing/web";
import { Text } from "@plugins/primitives/plugins/css/plugins/text/web";
import type { Explanation } from "../internal/explain";
import "./symbols.css";

/** What a sign is called and what to do, or each word with what it asks for. */
export function ExplanationTip({ of }: { of: Explanation }) {
  const rows =
    of.kind === "sign"
      ? [{ name: of.name, full: null, says: of.says }]
      : of.terms.map((t) => ({ name: t.printed, full: t.full, says: t.means }));
  return (
    <Stack gap="xs" className="sonata-symbol-tip" data-sheet-symbol="">
      {rows.map(({ name, full, says }, i) => (
        <div key={i}>
          <Text variant="label" strong as="div">
            {name}
            {full !== null && (
              <Text variant="caption" tone="muted">
                {" "}
                {full}
              </Text>
            )}
          </Text>
          <Text variant="caption" as="div">
            {says}
          </Text>
        </div>
      ))}
    </Stack>
  );
}
