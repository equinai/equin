import { Text } from "@plugins/primitives/plugins/css/plugins/text/web";
import { Stack } from "@plugins/primitives/plugins/css/plugins/spacing/web";
import { Button } from "@plugins/primitives/plugins/css/plugins/ui-kit/web";
import { NewTabButton } from "@plugins/primitives/plugins/link-gesture/plugins/new-tab/web";
import { useFetchEndpoint } from "@plugins/infra/plugins/endpoints/web";
import { serviceEnabled, type DisabledService } from "@plugins/auth/core";
import { ConnectButton, GrantAccessButton } from "@plugins/auth/web";
import {
  gapSentence,
  needsReconnect,
  optionalSentence,
  serviceSentence,
} from "../internal/gaps";
import { useAccountGaps } from "../internal/use-accounts-health";

/**
 * What each account needs, as actions: one Reconnect per account that needs
 * it (asking again for what main lacks — a connect also asks for every held
 * scope and its read-only form), and per API found off its console link and a
 * Check again that re-runs the consumers that found it off.
 */
export function AccountsReconnect() {
  const gaps = useAccountGaps();
  if (gaps === null || gaps.length === 0) return null;
  const reconnects = gaps.filter(needsReconnect);
  return (
    <Stack direction="row" gap="sm" align="center" wrap>
      {reconnects.map((gap) => (
        <ConnectButton
          key={gap.providerId}
          providerId={gap.providerId}
          scopes={gap.main}
          label={
            reconnects.length === 1 ? "Reconnect" : `Reconnect ${gap.name}`
          }
        />
      ))}
      {gaps.flatMap((gap) =>
        gap.servicesDisabled.map((service) => (
          <ServiceSetup
            key={`${gap.providerId}/${service.service}`}
            providerId={gap.providerId}
            service={service}
          />
        )),
      )}
    </Stack>
  );
}

function ServiceSetup({
  providerId,
  service,
}: {
  providerId: string;
  service: DisabledService;
}) {
  const fetchEndpoint = useFetchEndpoint();
  return (
    <>
      {service.activationUrl !== null ? (
        <NewTabButton href={service.activationUrl} variant="default">
          Turn on {service.title}
        </NewTabButton>
      ) : null}
      <Button
        variant="outline"
        onClick={() =>
          fetchEndpoint(
            serviceEnabled,
            {},
            { body: { providerId, service: service.service } },
          )
        }
      >
        Check again
      </Button>
    </>
  );
}

/** Each account's gap in a sentence, each API found off in one, and a Grant per optional permission it lacks (an `info` row draws no remedy, so it lives here). */
export function AccountsGapDetail() {
  const gaps = useAccountGaps();
  if (gaps === null || gaps.length === 0) return null;
  return (
    <Stack gap="2xs">
      {gaps.flatMap((gap) => {
        const sentences = [gapSentence(gap), optionalSentence(gap)].filter(
          (line) => line !== null,
        );
        return [
          ...sentences.map((line) => (
            <Text
              key={`${gap.providerId}:${line}`}
              variant="caption"
              tone="muted"
            >
              {line}
            </Text>
          )),
          ...gap.optional.map((permission) => (
            <Stack
              key={`${gap.providerId}/${permission.feature}`}
              direction="row"
              gap="sm"
            >
              <GrantAccessButton
                permission={permission}
                label={
                  gap.optional.length === 1
                    ? "Grant access"
                    : `Grant: ${permission.feature}`
                }
              />
            </Stack>
          )),
          ...gap.servicesDisabled.map((service) => (
            <Text
              key={`${gap.providerId}/${service.service}`}
              variant="caption"
              tone="muted"
            >
              {serviceSentence(gap, service)}
            </Text>
          )),
        ];
      })}
    </Stack>
  );
}
