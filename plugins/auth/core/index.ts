export { defineAuthProvider, isDefinedAuthProvider } from "./internal/lib";
export { defineOAuthPermission } from "./internal/permission";
export type { OAuthPermission, WhenMissing } from "./internal/permission";
export { missingScopes } from "./internal/scope-coverage";
export { oauthRedirectUri } from "./internal/redirect-uri";
export {
  oauthStart,
  oauthCallback,
  disconnect,
  setApiKey,
  signIn,
  getAuthState,
  getToken,
  scopesGranted,
  ScopesGrantedBodySchema,
  serviceState,
  ServiceStateBodySchema,
  serviceEnabled,
  ServiceEnabledBodySchema,
  DisconnectBodySchema,
  SetApiKeyBodySchema,
  SignInBodySchema,
  GetTokenBodySchema,
} from "./endpoints";
export type {
  DisconnectBody,
  SetApiKeyBody,
  SignInBody,
  GetTokenBody,
  ScopesGrantedBody,
  ServiceStateBody,
  ServiceEnabledBody,
} from "./endpoints";
export type {
  AuthProviderDescriptor,
  AuthProviderKind,
  CheckoutAccess,
  OAuth2Config,
  ApiKeyConfig,
  PasswordConfig,
  AuthIdentity,
  AuthAccountState,
  DisabledService,
  RefreshError,
  AuthStateValue,
  AuthEnvAccessor,
  ResolvedCredentials,
  ParsedTokenResponse,
} from "./internal/lib";
export {
  AuthError,
  AuthNeedsConsentError,
  AuthProviderUnknownError,
  AuthKeychainLockedError,
  AuthCredentialsMissingError,
} from "./internal/errors";
export { authState, AuthStateValueSchema } from "./resources";
export type {
  GetAccessTokenArgs,
  TokenResponse,
  TokenSuccess,
  TokenNeedsConsent,
  TokenFailure,
} from "./internal/token-types";
export {
  AuthRefreshFailedPayloadSchema,
  RefreshFailureKindSchema,
  TRANSIENT_REFRESH_REPORT_AFTER_MS,
  humanDuration,
} from "./internal/refresh-failure";
export type {
  AuthRefreshFailedPayload,
  RefreshFailureKind,
} from "./internal/refresh-failure";
export {
  AuthScopesLostPayloadSchema,
  ScopesLostDuringSchema,
  lostScopes,
  scopeLabel,
} from "./internal/scopes-lost";
export type {
  AuthScopesLostPayload,
  ScopesLostDuring,
} from "./internal/scopes-lost";
