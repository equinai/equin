import type { Exemptions } from "@plugins/framework/plugins/tooling/plugins/exempt/core";

export default [
  {
    rule: "billing:no-undeclared-host",
    paths: ["central/internal/descriptor.ts"],
    kind: "sanctioned",
    reason:
      "Names the OAuth scope https://mail.google.com/ (Gmail's full-access scope): a scope identifier, never fetched. The URLs this file names for central to call (accounts.google.com, oauth2 / openidconnect.googleapis.com) are typed against this plugin's google-apis service's hosts.",
  },
] satisfies Exemptions;
