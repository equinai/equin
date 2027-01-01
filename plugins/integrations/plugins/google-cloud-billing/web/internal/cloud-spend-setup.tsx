import type { ReactElement } from "react";
import {
  BigQueryGrantButton,
  useBigQueryAccess,
  type BigQueryAccess,
} from "@plugins/integrations/plugins/google-bigquery/web";
import {
  foldResource,
  ResourceErrorInline,
} from "@plugins/network/plugins/live/plugins/live-state/web";
import { Stack } from "@plugins/primitives/plugins/css/plugins/spacing/web";
import { Text } from "@plugins/primitives/plugins/css/plugins/text/web";
import { Loading } from "@plugins/primitives/plugins/loading/web";
import {
  Step,
  StepDone,
  StepLink,
  StepNote,
  Steps,
} from "@plugins/primitives/plugins/setup-steps/web";
import { cloudSpendPermission } from "./permission";

/** Google Cloud spend, in the Accounts pane: the read-only grant, then the billing export only the user can turn on. */
export function CloudSpendSetup(): ReactElement {
  const access = useBigQueryAccess(cloudSpendPermission);
  // Only a read that can fail can be retried (an unavailable one never errors).
  const refetch =
    access.status === "unavailable" ? async () => {} : access.refetch;
  return foldResource(access, {
    loading: () => <Loading variant="rows" count={2} />,
    error: (error) => (
      <ResourceErrorInline
        variant="block"
        subject="the Google account's access"
        error={error}
        refetch={refetch}
      />
    ),
    unavailable: (message) => (
      <Text variant="body" tone="muted">
        {message}
      </Text>
    ),
    ready: (a) => <SetupSteps access={a} />,
  });
}

function SetupSteps({ access }: { access: BigQueryAccess }): ReactElement {
  const granted = access === "granted";
  // The export does not wait on the grant, and Google collects from the day it
  // is on: both steps are open from the start.
  return (
    <Steps>
      <Step
        title="Grant read-only BigQuery access"
        state={granted ? "done" : "active"}
      >
        <Stack gap="sm">
          {granted ? (
            <StepDone>Read-only BigQuery access granted</StepDone>
          ) : access === "disconnected" ? (
            <StepNote>
              Connect your Google account first (Google, in this list).
            </StepNote>
          ) : (
            <Stack direction="row" gap="sm">
              <BigQueryGrantButton permission={cloudSpendPermission} />
            </Stack>
          )}
          <StepNote>
            Lets this computer read your BigQuery tables. It cannot change them.
          </StepNote>
        </Stack>
      </Step>
      <Step title="Export Cloud billing to BigQuery" state="active">
        <Stack gap="sm">
          <StepLink href="https://console.cloud.google.com/billing/export" />
          <StepNote>
            Pick your billing account, then turn on Standard usage cost into a
            project with the BigQuery API on. Create its dataset in the US or EU
            multi-region: only there does Google also fill in the previous
            month. The first costs take hours to days to arrive. Skip this if it
            is already on.
          </StepNote>
        </Stack>
      </Step>
    </Steps>
  );
}
