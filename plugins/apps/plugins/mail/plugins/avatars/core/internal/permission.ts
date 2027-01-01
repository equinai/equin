import { defineOAuthPermission } from "@plugins/auth/core";

/**
 * The Google scopes sender pictures read the People API with: the user's
 * contacts, and their "other contacts" (people they wrote to, auto-saved by
 * Gmail) — read only.
 */
export const contactPhotosPermission = defineOAuthPermission({
  providerId: "google",
  scopes: [
    "https://www.googleapis.com/auth/contacts.readonly",
    "https://www.googleapis.com/auth/contacts.other.readonly",
  ],
  feature: "Contact photos as sender pictures in Mail",
  whenMissing: "attention",
});
