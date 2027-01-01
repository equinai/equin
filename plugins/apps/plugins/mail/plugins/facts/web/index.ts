import type { PluginDefinition } from "@plugins/framework/plugins/web-sdk/core";
import { Auth } from "@plugins/auth/web";
import { CALENDAR_SCOPES } from "@plugins/integrations/plugins/google-calendar/core";
import { MailFactCard } from "./slots";

export {
  CopyCode,
  DeliverySteps,
  parseRowFact,
  SortingMark,
  ThreadFactMarks,
} from "./components/fact-marks";
export { FactCard } from "./components/fact-card";
export {
  MailFactCard,
  type FactCardExtraProps,
  type FactCardPlace,
} from "./slots";
export {
  ReaderFactCard,
  ReaderSortedChip,
  type SortedChipLabel,
} from "./components/sorted-chip";

export default {
  description:
    "Mail v2's facts, drawn (design step 7): ThreadFactMarks — what a thread row says of its sort and fact, in plain grey (sorting…, Could not sort, a code that still works — whether or not the thread needs the user — with its time left and Copy, an amount due or an overdraft, a deadline, an invitation's or booking's date and its balance due, a parcel's steps, a receipt's amount, a pull request waiting on the user); ReaderFactCard — the reader's one card of eight kinds (an invitation or booking: Add to calendar — one click with Google Calendar access (the event created with the thread as its source and the email's Gmail link, Open and Undo), else Google Calendar's prefilled new event in a new tab with an Add in one click grant beside it — and Directions; an offer: its price and deadline, Book; a delivery: its steps (a pickup point's when it is left at one), Track, and what another plugin adds under it (MailFactCard.Extra, by fact kind: Deliveries' parcel timeline); a code: Copy while it works; a bill or renewal: Open / Manage; a deadline: Add a reminder, the same way; a security alert: It was me, the user's own Done, and Check activity; a pull request: its state, Open on GitHub), every link the message's own, shown with its domain; and ReaderSortedChip — where the thread was sorted, which moves it to another bundle (or marks it as needing the user) — that message only, never the sender's other mail — with Undo. No phishing card and no sender check (Gmail's spam only); nothing is ever marked Done by itself. Declares the calendar scope's requirement, so the Accounts pane and the health report's Accounts row offer the grant.",
  contributions: [
    Auth.ScopeRequirement({
      providerId: "google",
      scopes: [...CALENDAR_SCOPES],
      reason: "Add to calendar in one click from Mail",
    }),
  ],
  slots: MailFactCard,
} satisfies PluginDefinition;
