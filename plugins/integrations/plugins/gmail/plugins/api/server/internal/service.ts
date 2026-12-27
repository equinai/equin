import {
  createRateWindow,
  rate,
} from "@plugins/integrations/plugins/billing/core";
import { defineExternalService } from "@plugins/integrations/plugins/billing/server";
import { continuousNow } from "@plugins/packages/plugins/sleep-clock/plugins/history/core";
import {
  GMAIL_PROJECT_UNITS_PER_MINUTE,
  GMAIL_USER_UNITS_PER_MINUTE,
  type PacerMeter,
} from "../../core";

/**
 * The Gmail API, reached with the user's own Google connection. Free — Google
 * bills no Gmail call — and limited per minute in quota units
 * (developers.google.com/workspace/gmail/api/reference/quota, read
 * 2026-12-11; it states no daily limit for the REST API):
 * - `user-rate`: 6,000 units per user per minute — the limit equin's pacer
 *   admits every call under (`createQuotaPacer`, one per account), so the
 *   day's busiest minute of any account shows how close it came;
 * - `project-rate`: 1,200,000 units per minute for the whole Cloud project,
 *   counted over every account this process paces (another checkout's
 *   server shares the project and counts its own).
 * Every call goes through this client (the transport's fetch), so a refusal
 * Google answers for rate files `billing-refused`; a batch part refused
 * inside a 200 is recorded through `refused`.
 */
export const gmailService = defineExternalService({
  id: "gmail",
  provider: "google",
  account: "cloud-project",
  hosts: ["gmail.googleapis.com"],
  consoleUrl:
    "https://console.cloud.google.com/apis/api/gmail.googleapis.com/quotas",
  cost: {
    free: "Google bills no Gmail API call: it only limits them per minute (below).",
  },
  limits: {
    meters: {
      "user-rate": rate({
        label: "Gmail units per user per minute",
        unit: "units",
        limit: GMAIL_USER_UNITS_PER_MINUTE,
        windowSeconds: 60,
        per: "per Google account (the busiest account's minute)",
      }),
      "project-rate": rate({
        label: "Gmail units per project per minute",
        unit: "units",
        limit: GMAIL_PROJECT_UNITS_PER_MINUTE,
        windowSeconds: 60,
        per: "for the Cloud project (this process's accounts together)",
      }),
    },
  },
});

/** Every account's charges together, in this process: what `project-rate` counts. */
const projectWindow = createRateWindow({ windowSeconds: 60 });

/**
 * What every account's pacer tells (`createQuotaPacer`'s `meter`): the
 * account's own window feeds `gmail.user-rate` — each admitted charge, and
 * the demand of a call held by a full minute (so a minute that made calls
 * wait reads past the limit) — and every account's units together
 * `gmail.project-rate`.
 */
export const gmailPacerMeter: PacerMeter = {
  charged(units, windowUnits) {
    gmailService.rate("user-rate").observe(windowUnits);
    gmailService
      .rate("project-rate")
      .observe(projectWindow.add(continuousNow(), units, undefined));
  },
  held(demandUnits) {
    gmailService.rate("user-rate").observe(demandUnits);
  },
};
