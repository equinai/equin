# Auth

Centralized OAuth 2.0 / API key / password sign-in infrastructure for third-party services. Provider sub-plugins live in `plugins/auth/plugins/<id>/`.

## Provider kinds

The closed list is `AUTH_PROVIDER_KINDS` in `core/internal/lib.ts`; everything that branches on a kind (the descriptor check, the token read, the Accounts row) is exhaustive — a `switch` with a `never` default, or a `Record` over every kind — so a new kind is a type error wherever it is unhandled.

- **`oauth2`** — popup consent flow, refresh loop. `descriptor.oauth`.
- **`apikey`** — the user pastes a key (through the provider's own `steps` setup, e.g. `google-maps`); `descriptor.apiKey.verify` (required) probes it with a live call before it is stored — the only check: there is no key-format pattern, since providers change their key shapes (Gemini's `AQ.` auth keys).
- **`password`** — the user types a username + password once, in the generic sign-in form of its Accounts pane (`setup: { kind: "password" }`, `web/components/password-sign-in-form.tsx`). `POST /api/auth/sign-in/:provider` hands them to `descriptor.password.exchange`, which trades them for the provider's long-lived token and throws the provider's own message on a rejection. Central stores **only the token** (in the same `apiKey` field an API key uses) and drops the password — never persisted, never logged; a stored password would be a strictly worse secret to hold. The `password` setup carries the form's wording (username label, sign-up link). Example: `auth/plugins/hooktheory`.

`apikey` and `password` accounts are both *static credentials*: `getAccessToken` / `getTokenFromCentral` return the stored value with `expiresAt: MAX_SAFE_INTEGER` and no scopes. Nothing marks one stale (the refresh loop walks only oauth2), and Disconnect deletes it locally without revoking it upstream — when the provider revokes it, the next call fails and the user signs in again.

## Topology

- **Auth runs on the central runtime.** The OAuth flow handlers, token store, refresh loop, provider registry, and `authStateServed` (the central `serveValue` of `core`'s `authState` live value, declared `origin: "central"`) all live under `plugins/auth/central/`. There is one auth process for the user, shared across every worktree.
- **Tokens persist via the central secrets store.** Encrypted blob at `~/.equin/state/secrets/secrets.json.enc`, keyed `{ namespace: "auth-tokens", key: "blob-v1" }`. Auth/central calls into secrets/central directly (same process; no HTTP round-trip). See [`plugins/infra/plugins/secrets/CLAUDE.md`](../infra/plugins/secrets/CLAUDE.md).
- **Browsers reach auth through the gateway's central-routes manifest.** `/api/auth/*` and the live-state WebSocket `/ws/central-notifications` are listed in `~/.equin/state/gateway/central-routes.json` and forwarded to the central backend regardless of which subdomain the request arrived on. The popup opens `/api/auth/start/<provider>` on the page's own origin (`connect.ts`), so the gateway reads it as the owner (same-origin) — `oauthStart` is owner-only like every route. The OAuth redirect URI stays at bare `http://localhost:<port>/api/auth/callback/<provider>` (host-independent; the manifest covers it); the provider's redirect there is a cross-site navigation, so `oauthCallback` declares `access: { public }` — it acts only on a state nonce an owner request minted — and is served through `rawEndpointHandler` so the declaration rides on its handler (`framework/principal`).
- **Every auth write needs the computer** (`AUTH_NEEDS_MACHINE`: connect, disconnect, sign-in, `setApiKey`): central holds the tokens, so a host without it (the website's live demo) answers `unavailable`, and each setup form shows that message instead of saving.
- **A provider added on a branch reads "Unavailable" in its own worktree's Accounts pane.** Central runs main's code, so it knows the provider only once the branch is merged; the row says so instead of offering a Connect that central would reject.
- **Cross-worktree sync is automatic.** When central mutates auth state (connect, disconnect, refresh) it calls `authStateServed.notify()` and central pushes updates to every browser tab subscribed to `/ws/central-notifications`. No fanout, no `~/.equin/worktrees/*.json` enumeration.

## Checkout access: only main is handed the user's accounts

A worktree forks main's database, so its app acts on the user's real accounts — on 2026-12-03 an agent's worktree Mail archived two of the user's real Gmail threads. So central hands the account's own token only to **main**; every other caller gets what the provider's required `checkoutAccess` (`core/internal/lib.ts`) allows:

- **`read-only-scopes`** (oauth2): each requested scope is mapped to its read-only form (`null` or unnamed: refused) and central mints a token by a refresh **narrowed** to those scopes (`central/internal/checkout-access.ts`). It is cached in memory only — never written to the stored account, which keeps the grant's own token and scopes — and refused unless the provider reports back exactly the narrowed scopes. Google: Gmail reads through `gmail.readonly`; Drive, Pub/Sub and Gmail's write scopes are refused.
- **`cannot-write`**: the credential reaches none of the user's data (`google-maps`), handed out as is.
- **`refused`**: write-capable with no read-only form (`cloudflare`, `notion`, `hooktheory` until its API is shown read-only) — a `checkout-refused` failure naming the provider, the reason and the opt-in below (a named write under an account window).

Who asks is the request's `caller` (`GetAccessTokenArgs.caller`): `getTokenFromCentral` stamps the backend's runtime namespace, `./equin deploy` its checkout's. Only `MAIN_WORKTREE_NAME` exactly is main; a missing claim (a backend built before it) is not. Central's in-process callers are main. Like the secrets store's caller header, the claim is an accident guard against our own code, not authentication.

**Live writes, opt-in per checkout (D16 part B).** A token request may name the one write it is for (`GetAccessTokenArgs.write`). For a checkout, central then asks main (`auth/privileged-access`'s `recordAccountWrite`, `central/internal/live-write.ts`): only while the user's `account.write` window for that checkout and provider is open — approved with Touch ID — does the checkout get a token narrowed to that write's scopes, and main has logged the write first. Only an oauth2 provider with `read-only-scopes` access can go live (a static credential would outlive the window); what central can refuse alone it refuses before asking main. Otherwise a `checkout-refused` answer says why. A read never asks; main ignores `write`. Consumers name their writes (Gmail's transport does for every non-GET call); an unnamed write gets the read-only token and the provider refuses it.

**A narrowed refresh needs the read-only scope granted literally.** Google answers `invalid_scope` to `gmail.readonly` on a grant of the full `https://mail.google.com/` scope (measured 2026-12-03), so a connect (`oauthStart`) also asks for the read-only form of every scope it asks for, and a worktree whose account lacks one gets `needsConsent: missing-scopes` with a hint to reconnect once.

## What an account does not grant: declared at push, asked at runtime

**No bare scopes.** A feature defines its need once — `defineOAuthPermission({ providerId, scopes, feature, whenMissing })` (`auth/core`) — and that object is the only thing `useScopeAccess`, `GrantAccessButton` and `getTokenFromCentral` take, so a scope cannot be read, granted or used by a feature that did not say so. (`getTokenFromCentral({ providerId })` is for static credentials: central refuses an OAuth token asked for without scopes, and `ConnectButton` takes scopes only as data, what central or a past run found missing.) The defining plugin contributes it as `Auth.Permission({ permission, useEnabled? })`; types cannot prove that, so the check `auth:permissions-contributed` does.

`whenMissing` says how loudly the health report shows a missing one, never whether: `attention` (orange) or `info` (a grey line that leaves the dot green, for a feature most users never turn on: Google Cloud spend).

An account's gap for main is **declared ∪ asked**, deduplicated, each diffed against the grant with `missingScopes`:

- **Declared** — every enabled `Auth.Permission`. Known the build the feature lands in, before it ever runs. `useEnabled` answers as a read (`ResourceResult<boolean>`), so a feature whose switch is not known yet is pending, never a guessed off. Read through `useDeclaredPermissions()`: one headless probe per gated permission (`PermissionProbes`, mounted at `Core.Root` in every plugin scope) calls its `useEnabled` and publishes into a page-global store; the read is `pending` until every probe has answered — never an empty list that later grows — and `failed`, naming the feature, when one could not be read (the row says so instead of checking forever). The Accounts pane's `ScopeGrantNotice` and the health report's Accounts row both read it, so they cannot disagree.
- **Asked** — central computes, for every oauth2 account, what its grant lacks (`AuthAccountState.ungranted`), for every provider alike — no consumer names one:
  - **`main`** — scopes main's own token requests asked for that the grant does not cover (`central/internal/scope-demand.ts`). The net for a permission whose switch reads off while something still asks. In memory: empty after a central restart until main's consumers ask again — which is why declaring is the primary path.
  - **`checkouts`** — the read-only forms (`checkoutAccess`) of the held scopes that the grant does not hold literally: what an agent worktree would be narrowed to and cannot get yet.

The account pane draws them (`ScopeGrantNotice` per declared feature, `UngrantedNotice` for what was asked, with Reconnect), and `auth/permissions-health` turns them into the health report's **Accounts** row: attention while a connected account lacks any or refused its last refresh, naming the feature (a scope label only for what was asked without being declared), with a Reconnect per account; info while only optional permissions are missing, each with its own Grant; unknown until the declared set is known. A Reconnect grants everything: a connect asks for every held scope, its read-only form, and main's missing ones.

## A grant is an event: `auth.scopesGranted`

Central writes the account and notifies browser tabs, but no server or machine code can observe a connect — so a consumer waiting on a scope would wait for its next scheduled run. Every grant goes through `auth/web`'s `startConnectFlow` (the Accounts pane, the health row's Reconnect, a consumer's Grant access); on an `ok` result it calls `POST /api/auth/scopes-granted` on the **tab's own server** (not in central's gateway manifest), with the provider id and the scopes the callback reports granted. `auth/server` emits the `auth.scopesGranted` trigger event (`authScopesGranted`, payload `{ providerId, scopes }`, filterable by `providerId`). A consumer binds a job to it: `Trigger({ on: authScopesGranted.where({ providerId: "google" }), do: <job>, with: {} })` (`apps/mail/avatars`). The endpoint checks shape only: the job asks central for its token anyway, so a false claim costs one wasted run.

**Limitation — the event fires on the granting tab's server.** A grant made from a worktree's tab reaches that worktree, not main; main's consumers catch up on their next run. No flaw in the event: central cannot write a worktree's database. The real fix is a server-side subscriber to central's live values (`authState`), a network primitive that does not exist yet. Other consumers (the Drive backup, Gmail push) can bind the same event.

## An API turned off is a setup: `servicesDisabled`

A grant is not enough: a provider API can be turned off where the account's credentials live (Google: the OAuth client's Cloud project answers `403 SERVICE_DISABLED` / `accessNotConfigured`). That is a setup only the user does — no reconnect fixes it, and no retry. Shape (report-1796590065-w66h7m, the People API off for Mail's contact photos):

- **The provider's client types it.** Google: `integrations/google-api`'s `readGoogleApiError(status, body)` reads every Google refusal one way; `serviceDisabled` names the service, its title, project and console link. A client throws `GoogleServiceDisabledError` for it (People in `apps/mail/avatars`; Gmail's `GmailApiError` carries `serviceDisabled`).
- **The consumer stops and tells central**: `reportServiceDisabled(providerId, { service, title, activationUrl, what })` from `auth/server`, then records its own "off" state and returns — never thrown into the job's retries. On an answer it calls `reportServiceAnswered(providerId, service)` once per run (never memoized: the record is central's, shared by every process), which clears the record.
- **Central records it on the account** (`POST /api/auth/service-state`, internal; `StoredAccount.servicesDisabled`, kept across restarts and reconnects) and publishes it as `AuthAccountState.servicesDisabled`.
- **The Accounts health row shows it** (`auth/permissions-health`): "Google needs setup: turn on People API", the feature that stopped, a **Turn on …** link to the console and **Check again** — `POST /api/auth/service-enabled` on the tab's own server, which emits the `auth.serviceEnabled` trigger event (`{ providerId, service }`, both filterable). The consumer binds the job that found it off, so it runs now and clears the record or finds it still off. Same limitation as the grant event: it fires on the tab's server.

## The Accounts pane

Settings → Accounts is a DataView (`auth.accounts`, grouped by service) over two slots, presented alike:

- **`Auth.Provider`** — an account central holds a credential for. Its required `setup` (`ProviderSetup`) says how it is set up, one arm per way a credential is obtained:
  - `steps` — the provider's own guided setup component (`google`, `google-maps`), which owns every write, connect included;
  - `oauth-client` — the generic OAuth steps (open the console, copy the redirect URI, paste the client id + secret into the provider's `config`, connect) — `notion`;
  - `password` — the generic sign-in form — `hooktheory`.
- **`Auth.Integration`** — a setup surface that is not a provider (a second key of a service, like the Google Maps live map; Apple signing's config). Its `setup` component is its pane's body, and its `useStatus` hook answers the row's badge as a read.

**One pane per row, owned by auth.** Every row opens `accountPane` (`accounts/account/:accountId`) to the right of the list: the shared header (icon, name, service, status, description), then — for a connected provider — its account (who, scopes, missing grants, the last refresh failure, Reconnect / Disconnect), then the setup inline: open while not connected, folded into a "Setup" / "Sign in" card once it is (where a key is replaced or a sign-in redone). An integration's pane is the header over its setup. No setup ever opens a second pane, and no row detours through Settings → Config.

`accountsRoute` is not exported, and a contribution carries a component, not a pane — so a setup pane chained off Accounts that the list does not show cannot be written. A consumer that sends the user to set something up links to `accountPane` with the row's id (`integrations/google-maps`'s "Set up Google Maps"). Group a row with its siblings through `service`.

## How a consumer plugin uses it

In-process (another central plugin):

```ts
import { getAccessToken, AuthNeedsConsentError } from "@plugins/auth/central";

try {
  const { accessToken } = await getAccessToken({
    providerId: "google",
    scopes: ["https://www.googleapis.com/auth/drive.readonly"],
  });
  // call provider API with Authorization: Bearer accessToken
} catch (err) {
  if (err instanceof AuthNeedsConsentError) {
    // tell the user to visit Accounts and reconnect
  }
}
```

A worktree backend that needs a token currently has no in-process helper — it would `fetch("http://localhost:<port>/api/auth/token", …)` against central via the gateway. No such consumer exists yet; we add the helper when one does.

## How a provider sub-plugin is structured

An OAuth provider (an `apikey` or `password` provider skips `shared/` and `server/` — it has no client credentials to configure; see `google-maps` / `hooktheory`):

```
plugins/auth/plugins/<id>/
├── package.json
├── shared/
│   ├── config.ts       # defineConfig("auth-<id>", { fields: { clientId: secretField(...), ... } })
│   ├── service.ts      # externalServiceSpec({ id, hosts, … }) — the API the flow calls (integrations/billing core)
│   └── index.ts        # export the config descriptor, scopes and service spec
├── server/
│   └── index.ts        # ConfigV2.Register({ descriptor }) + ExternalService(defineExternalService(spec))
├── central/
│   ├── index.ts        # default-export plugin definition + side-effect import of register.ts
│   └── internal/
│       ├── descriptor.ts  # defineAuthProvider(...) — oauth.service: the spec; authorizeUrl / tokenUrl typed against its hosts; resolveCredentials uses readSecretConfig()
│       └── register.ts    # registerAuthProvider(descriptor) at module top-level
└── web/
    └── index.ts        # Auth.Provider({ id, name, icon, setup: { kind: "oauth-client", config, consoleUrl } }) + ConfigV2.WebRegister({ descriptor })
```

The provider's `central/internal/register.ts` runs at module init and calls `registerAuthProvider`. Module init order in `central/src/plugins.ts` puts the auth root plugin before its providers, so the registry is populated before any provider's first OAuth request. The worktree-side `server/index.ts` registers the config descriptor with config_v2 so the Settings UI renders the fields.

## Credentials

OAuth client credentials (`clientId`, `clientSecret`) are user-supplied in the provider's Accounts pane (its setup writes the config fields; Settings → Config shows them too). Both use `secretField()` from config_v2, which stores values in the central secrets store under `{ namespace: "config-fields", key: "auth-<provider>.<field>" }`. Provider descriptors read them via `readSecretConfig()` from `@plugins/fields/plugins/secret/plugins/config/central`.

Env-var overrides for developers:
- `EQUIN_AUTH_<PROVIDER>_CLIENT_ID`
- `EQUIN_AUTH_<PROVIDER>_CLIENT_SECRET` (where applicable)

Google uses Desktop-app + PKCE, but the token endpoint **still requires** `client_secret` (Google's implementation of RFC 8252 §8.6). Notion uses web-integration and also requires both. Shipping our own verified Google credentials is deferred — see [research/2026-04-24-global-auth-plugin.md](../../research/2026-04-24-global-auth-plugin.md) §I.

## Granted scopes are never lost silently

The callback REPLACES an account's stored scopes with what the grant returned (the truth of what the provider granted). So:

- **A connect never asks for less than the account holds.** `oauthStart` requests default ∪ held ∪ requested scopes — held read from the stored account, which keeps its scopes through a refused refresh (only the tokens are cleared). A Reconnect, the setup wizard's Connect, and a consumer's Grant access (which passes only its own scopes) all re-ask for everything. Relying on Google's `include_granted_scopes` alone is not enough: after a refused grant (a Testing-mode refresh token expiring at 7 days) there is nothing left for it to include.
- **A shrink is loud.** Any write that replaces scopes (the callback, a refresh that returns a scope list) goes through `reportScopesIfLost`: fewer than held files an `auth-scopes-lost` report (kind in `server/`) naming the lost scopes and the fix. A connect that asked for scopes and did not get them (the user unticked them on Google's granular consent screen) also keeps its result popup open with a "Not granted" line, and the opener's toast warns (`notGrantedWarning`).
- **A refusal is dated.** A needs-reconsent token answer's hint starts `Refused on <ISO> and not reconnected since.`, so a consumer failing a day later (the nightly backup) does not read as a fresh refusal.

## Explicit deferrals

- **Multi-account per provider.** Schema keys accounts by `accountId`; code paths assume `"primary"` until we add an account picker.
- **Revoke on disconnect.** Not done: Disconnect deletes locally only. When added, a revoke is data on the descriptor (a URL on its `oauth.service`'s hosts, as `oauth.identity` is), never a callback that fetches.
- **Rate-limited refresh retries.** Unconditional 60 s tick. Acceptable until something proves otherwise.
- **Keychain unlock UX.** If the secrets primitive cannot resolve its master key at boot, the `auth-state` value returns providers with `credentialsConfigured: false` and the UI surfaces the configuration empty-state. No web UI to repair the keychain itself.

## Verification

See the Phase 3 plan in [research/2026-04-28-global-phase-3-auth-to-central.md](../../research/2026-04-28-global-phase-3-auth-to-central.md) for the manual smoke test.

<!-- AUTOGENERATED:BEGIN — do not edit; regenerated by `./equin build` -->

## Plugin reference

- Description: Shared authentication infrastructure (OAuth 2.0, API keys, password sign-in). Exposes the Accounts pane — a DataView of every provider (Auth.Provider) and non-provider setup surface (Auth.Integration), grouped by service, each row opening one account pane to the right (header, account, and the row's setup inline — a provider's setup wizard, OAuth client steps or sign-in form; an integration's own setup) — and the Settings app surfaces the Account entry. Features define the OAuth permissions they use (defineOAuthPermission, contributed as Auth.Permission, read as the enabled set by useDeclaredPermissions through one always-mounted probe per gated permission at Core.Root): a need is known the build it lands in, not when it first asks for a token — and no access read, grant button or scoped token takes bare scopes. Worktree-side auth helpers. Provides getTokenFromCentral() for worktree plugins that need OAuth tokens. Registers the auth-refresh-failed report kind central's token refresh files through the report outbox: a refused grant at once, a transient failure once it has lasted 30 min of awake time. Registers the auth-scopes-lost report kind central files when a connect or refresh leaves an account with fewer permissions than it held. Declares the auth.scopesGranted trigger event (filterable by providerId), emitted by POST /api/auth/scopes-granted when a tab this server serves finishes a successful connect, so a consumer waiting on a scope binds a job to it and runs at once. Provider APIs turned off where an account's credentials live (Google: SERVICE_DISABLED): reportServiceDisabled / reportServiceAnswered tell central, which records them on the account for the Accounts health row; the auth.serviceEnabled trigger event (filterable by providerId and service), emitted by POST /api/auth/service-enabled when the user says they turned one on, re-runs the consumer that found it off. Centralized OAuth/API-key/password-sign-in infrastructure for third-party services. Tokens persist via the central secrets store; auth runs on the central runtime so all worktrees share one connected state.
- Load-bearing: yes
- Web:
  - Slots:
    - `Auth.Provider`
    - `Auth.Integration`
    - `Auth.Permission`
    - `accountsPane.Actions`
    - `accountPane.Actions`
  - Slot contributors: 22 contributors — full list in [REFERENCE.md](./REFERENCE.md)
    - `Auth.Provider` ×8
    - `Auth.Integration` ×6
    - `Auth.Permission` ×6
    - `accountPane.Actions` ← `primitives.pane`
    - `accountsPane.Actions` ← `primitives.pane`
  - Contributes: `Core.Root` → `PermissionProbes`
  - Uses: 52 symbols — full list in [REFERENCE.md](./REFERENCE.md)
    - `infra/endpoints` ×7
    - `network/live/live-state` ×7
    - `primitives/pane` ×7
    - `primitives/setup-steps` ×6
    - `primitives/collapsible` ×4
    - `primitives/css/ui-kit` ×3
    - `primitives/data-view` ×3
    - `config_v2.useConfigRegistrations`
    - `infra/launcher/gateway-port.usePagePort`
    - `network/live.useLive`
    - `primitives/css/badge.Badge`
    - `primitives/css/fill.Fill`
    - `primitives/css/placeholder.Placeholder`
    - `primitives/css/rigid.rigidClass`
    - `primitives/css/spacing.Stack`
    - `primitives/css/surface-parts.Part`
    - `primitives/css/text.Text`
    - `primitives/loading.Loading`
    - `primitives/networking.useTransport`
    - `primitives/section-card.SectionCard`
    - `shell/notifications.useToast`
    - `ui/icons.Icon`
  - Exports (types):
    - `AuthIntegrationContribution`
    - `AuthPermissionContribution`
    - `AuthProviderContribution`
    - `ConnectArgs`
    - `ConnectButtonProps`
    - `ConnectResult`
    - `DeclaredPermissions`
    - `IntegrationStatus`
    - `ScopeAccess`
  - Exports (values):
    - `accountPane`
    - `accountsPane`
    - `Auth`
    - `ConnectButton`
    - `currentWorktreeName`
    - `disconnect`
    - `GrantAccessButton`
    - `startConnectFlow`
    - `useAccountName`
    - `useAccountStatus`
    - `useAuthState`
    - `useDeclaredPermissions`
    - `useScopeAccess`
- Server:
  - Contributes:
    - `report-kind` "auth-refresh-failed"
    - `report-kind` "auth-scopes-lost"
  - Uses:
    - `infra/endpoints.callEndpoint`
    - `infra/endpoints.implement`
    - `infra/events.defineTriggerEvent`
    - `reports.ReportKind`
  - DB schema: `plugins/auth/server/internal/tables-events.ts`
  - Exports (types):
    - `AuthScopesGrantedPayload`
    - `AuthServiceEnabledPayload`
    - `DisabledService`
    - `GetAccessTokenArgs`
    - `TokenFailure`
    - `TokenNeedsConsent`
    - `TokenResponse`
    - `TokenSuccess`
  - Exports (values):
    - `_authScopesGrantedTriggers`
    - `_authServiceEnabledTriggers`
    - `AuthCentralOfflineError`
    - `authScopesGranted`
    - `authServiceEnabled`
    - `getTokenFromCentral`
    - `reportServiceAnswered`
    - `reportServiceDisabled`
  - Register:
    - `defineTriggerEvent('auth.scopesGranted')`
    - `defineTriggerEvent('auth.serviceEnabled')`
  - Routes:
    - `POST /api/auth/scopes-granted`
    - `POST /api/auth/service-enabled`
- Central:
  - Uses:
    - `infra/background/timer.defineTimer`
    - `infra/endpoints.implementCentral`
    - `infra/secrets.getSecret`
    - `infra/secrets.ready`
    - `infra/secrets.SecretsKeychainLockedError`
    - `infra/secrets.setSecret`
    - `network/live.serveValue`
  - Exports (types):
    - `ApiKeyConfig`
    - `AuthAccountState`
    - `AuthEnvAccessor`
    - `AuthIdentity`
    - `AuthProviderDescriptor`
    - `AuthProviderKind`
    - `AuthStateValue`
    - `GetAccessTokenArgs`
    - `OAuth2Config`
    - `ParsedTokenResponse`
    - `PasswordConfig`
    - `ResolvedCredentials`
    - `TokenFailure`
    - `TokenNeedsConsent`
    - `TokenResponse`
    - `TokenSuccess`
  - Exports (values):
    - `AuthCredentialsMissingError`
    - `AuthError`
    - `AuthKeychainLockedError`
    - `AuthNeedsConsentError`
    - `AuthProviderUnknownError`
    - `authStateServed`
    - `defineAuthProvider`
    - `getAccessToken`
    - `getAccountIdentity`
    - `listProviders`
    - `registerAuthProvider`
  - Register: `defineTimer('auth.refresh')`
  - Resources: `auth-state` (push, notified, whole: one entry per registered auth provider — tens at most, whole: the OAuth scopes one account granted — a handful per provider, whole: scopes main asked one account for — a handful per provider, whole: read-only scopes of one account's grant — a handful per provider, whole: provider APIs one account's project has turned off — a handful at most)
  - Routes:
    - `GET /api/auth/start/:provider`
    - `GET /api/auth/callback/:provider`
    - `POST /api/auth/disconnect/:provider`
    - `POST /api/auth/api-key/:provider`
    - `POST /api/auth/sign-in/:provider`
    - `GET /api/auth/state`
    - `POST /api/auth/token`
    - `POST /api/auth/service-state`
- Core:
  - Uses:
    - `infra/endpoints.defineEndpoint`
    - `infra/launcher/gateway-port.gatewayOriginFor`
    - `integrations/billing.ExternalServiceSpec`
    - `integrations/billing.hostMatches`
    - `integrations/billing.HostsOf`
    - `integrations/billing.isExternalServiceSpec`
    - `integrations/billing.ServiceUrl`
    - `network/live.liveValue`
    - `packages/floor-compat.parseUrl`
    - `packages/list-bound.wholeList`
    - `packages/list-bound.wholeRecord`
  - Exports (types):
    - `ApiKeyConfig`
    - `AuthAccountState`
    - `AuthEnvAccessor`
    - `AuthIdentity`
    - `AuthProviderDescriptor`
    - `AuthProviderKind`
    - `AuthRefreshFailedPayload`
    - `AuthScopesLostPayload`
    - `AuthStateValue`
    - `CheckoutAccess`
    - `DisabledService`
    - `DisconnectBody`
    - `GetAccessTokenArgs`
    - `GetTokenBody`
    - `OAuth2Config`
    - `OAuthPermission`
    - `ParsedTokenResponse`
    - `PasswordConfig`
    - `RefreshError`
    - `RefreshFailureKind`
    - `ResolvedCredentials`
    - `ScopesGrantedBody`
    - `ScopesLostDuring`
    - `ServiceEnabledBody`
    - `ServiceStateBody`
    - `SetApiKeyBody`
    - `SignInBody`
    - `TokenFailure`
    - `TokenNeedsConsent`
    - `TokenResponse`
    - `TokenSuccess`
    - `WhenMissing`
  - Exports (values):
    - `AuthCredentialsMissingError`
    - `AuthError`
    - `AuthKeychainLockedError`
    - `AuthNeedsConsentError`
    - `AuthProviderUnknownError`
    - `AuthRefreshFailedPayloadSchema`
    - `AuthScopesLostPayloadSchema`
    - `authState`
    - `AuthStateValueSchema`
    - `defineAuthProvider`
    - `defineOAuthPermission`
    - `disconnect`
    - `DisconnectBodySchema`
    - `getAuthState`
    - `getToken`
    - `GetTokenBodySchema`
    - `humanDuration`
    - `isDefinedAuthProvider`
    - `lostScopes`
    - `missingScopes`
    - `oauthCallback`
    - `oauthRedirectUri`
    - `oauthStart`
    - `RefreshFailureKindSchema`
    - `scopeLabel`
    - `scopesGranted`
    - `ScopesGrantedBodySchema`
    - `ScopesLostDuringSchema`
    - `serviceEnabled`
    - `ServiceEnabledBodySchema`
    - `serviceState`
    - `ServiceStateBodySchema`
    - `setApiKey`
    - `SetApiKeyBodySchema`
    - `signIn`
    - `SignInBodySchema`
    - `TRANSIENT_REFRESH_REPORT_AFTER_MS`
- Cross-plugin:
  - Uses tokens:
    - `ui/tokens/color-palette --foreground`
    - `ui/tokens/color-palette --muted-foreground`
    - `ui/tokens/color-palette --warning`
    - `ui/tokens/density --space-2xs`
    - `ui/tokens/density --space-md`
    - `ui/tokens/font-family --font-mono`
    - `ui/tokens/shape --radius`
    - `ui/tokens/shape --spacing`
    - `ui/tokens/type-scale --font-scale`
    - `ui/tokens/type-scale --font-size-caption`
    - `ui/tokens/type-scale --font-weight-medium`
    - `ui/tokens/type-scale --font-weight-normal`
    - `ui/tokens/type-scale --line-height-caption`
  - Imported by: 35 plugins — full list in [REFERENCE.md](./REFERENCE.md)
    - `auth` ×12
    - `integrations` ×9
    - `apps` ×8
    - `backup` ×2
    - `media` ×2
    - `companions/browser-extension/accounts-row`
    - `framework/cli/deploy`
- Exemptions:
  - Exempts itself from:
    - `ids:pk-declared` — `server/internal/tables-events.ts` (debt)
    - `timer/no-unlisted-timer` — `central/internal/refresh-loop.ts` (sanctioned)
    - `namespace:legacy-host` — `central/internal/oauth-flow.test.ts` (sanctioned)
    - `product-name:legacy-id` — `central/internal/oauth-flow.test.ts` (sanctioned)
    - `react-compiler:no-silent-skips` — `web/components/account-detail.tsx`, `web/components/accounts-pane.tsx`, `web/components/connect-button.tsx`, `web/components/grant-access-button.tsx`, `web/components/oauth-client-setup.tsx`, `web/components/permission-probes.tsx` (debt)
    - `surface-parts/no-spacing-in-feature` — `plugins/privileged-access/web/components/main-write-watch-view.tsx`, `web/components/account-detail.tsx`, `web/components/accounts-pane.tsx` (debt)
- Sub-plugins:
  - **`anthropic-admin`** — Anthropic Admin Accounts row: create an Admin key in the Console (organization admins only) and paste it, inline in its Accounts pane; central accepts it only once the Admin API answers with it.…
  - **`apple-signing`** [exempt] [1 sub-plugin] — Apple code-signing config registration (web). The Accounts provider row + setup wizard UI live in the setup-wizard sub-plugin. Apple code-signing credentials: config fields + certificate upload +…
  - **`cloudflare`** — Cloudflare Accounts row: create a Custom Token (zone read + cache purge) and paste it, inline in its Accounts pane; central accepts it only once Cloudflare reports it active. Cloudflare API-token…
  - **`gemini`** — Gemini API Accounts row: claim the Google AI plan's monthly credit, make a paid AI Studio key and paste it, inline in its Accounts pane; central accepts it only once the Gemini API answers with it.…
  - **`google`** [exempt] [1 sub-plugin] — Google OAuth provider — adds the Google row to the Accounts pane and a credentials section to Settings. Google OAuth 2.0 provider. Use with Drive, Gmail, Calendar consumer plugins via incremental…
  - **`google-maps`** [exempt] [1 sub-plugin] — Google Maps Platform API-key provider. The key is stored in the central auth token store (encrypted, shared across worktrees) and verified against the Places API before it is accepted, with a free…
  - **`hooktheory`** — Hooktheory Accounts row: signs in with a Hooktheory username and password through the shared sign-in form, inline in its Accounts pane. Hooktheory (TheoryTab) username/password provider. The…
  - **`notion`** — Notion OAuth provider (scaffold). Adds the Notion row to the Accounts pane, set up there with the generic OAuth client steps (console → redirect URI → client id + secret → connect), and registers…
  - **`permissions-health`** — The health report's Accounts row: attention while a connected account does not grant what main's features need — declared at push (every enabled Auth.Permission, named by its feature) ∪ asked at…
  - **`privileged-access`** [test helpers] [exempt] [5 sub-plugins] — Settings → Permissions: what agents may ask the user for. Main's write gate — the enforce switch (off by default: watch mode); every request and grant (each a GrantCard: Approve — a click, or Touch…
  - **`runware`** — Runware Accounts row: create an API key, add funds, and paste the key, inline in its Accounts pane; central accepts it only once Runware knows it. Runware API-key provider. The key is stored in the…

<!-- AUTOGENERATED:END -->
