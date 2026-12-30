import { defineConfig } from "@plugins/config_v2/core";
import { floatField } from "@plugins/fields/plugins/float/plugins/config/core";
import { money, type Money } from "@plugins/integrations/plugins/billing/core";

/** The monthly overage budget the user chose (dec-1797267485-a45vv7). */
export const DEFAULT_OVERAGE_BUDGET_EUR = 5;

/**
 * Google Maps' spending setting (Settings → Config): what the Places calls
 * with no cheaper call to step down to may cost past Google's free allowance.
 */
export const mapsBudgetConfig = defineConfig({
  name: "google-maps-budget",
  fields: {
    monthlyOverageEur: floatField({
      label: "Google Places monthly overage budget (EUR)",
      description:
        "What Places name suggestions (Autocomplete) and place lookups (Place Details Pro) may cost together, per month, past Google's free allowance. Once their estimated cost reaches it, they stop until the month resets (Pacific time). 0 stops them at the free allowance.",
      default: DEFAULT_OVERAGE_BUDGET_EUR,
      min: 0,
      max: 1000,
    }),
  },
});

/** The budget as money, from the setting's value. */
export function overageBudgetOf(values: { monthlyOverageEur: number }): Money {
  return money(values.monthlyOverageEur, "EUR");
}
