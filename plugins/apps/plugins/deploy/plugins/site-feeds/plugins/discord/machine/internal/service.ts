import { defineExternalService } from "@plugins/integrations/plugins/billing/server";

/** Discord's API, reached through a channel's webhook: site feed items posted, edited and deleted — every call sent through this client (discord-target.ts). */
export const discordService = defineExternalService({
  id: "discord",
  provider: "discord",
  account: "webhook",
  // Every spelling parseDiscordWebhookUrl accepts: discord.com or the legacy
  // discordapp.com, and their ptb. / canary. clients.
  hosts: ["discord.com", "*.discord.com", "discordapp.com", "*.discordapp.com"],
  consoleUrl: "https://discord.com/developers/docs/resources/webhook",
  cost: {
    free: "Webhooks are free: Discord bills no API call, it only rate-limits them.",
  },
  limits: {
    uncounted:
      "Discord rate-limits each webhook (a few requests every couple of seconds, 30 messages a minute per channel, answered 429 with a retry-after); equin posts one message per site event, so no meter counts them (a 429 is still recorded by this client).",
  },
});
