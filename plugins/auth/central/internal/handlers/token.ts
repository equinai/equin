import { implement } from "@plugins/infra/plugins/endpoints/core";
import { getToken } from "@plugins/auth/core";
import { getAccessTokenInternal } from "../token-access";
import { audienceOf } from "../checkout-access";
import { getProvider } from "../registry";
import { scopelessRequest } from "../scopeless-request";

export const handleGetToken = implement(getToken, async ({ body }) => {
  return (
    scopelessRequest(getProvider(body.providerId), body) ??
    getAccessTokenInternal(body, audienceOf(body.caller))
  );
});
