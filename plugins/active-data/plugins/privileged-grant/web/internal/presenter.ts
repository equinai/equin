import { useLive } from "@plugins/network/plugins/live/web";
import {
  paneTarget,
  type PaneTarget,
} from "@plugins/primitives/plugins/pane/web";
import { rowReferent } from "@plugins/active-data/plugins/id-chip/web";
import { privilegedGrants } from "@plugins/auth/plugins/privileged-access/core";
import { privilegedGrantPane } from "@plugins/auth/plugins/privileged-access/web";
import type { IdReferentState } from "@plugins/ids/web";

/** A grant's chip title (Write to main, Root on <server>) from the by-id row read. */
export function useGrantReferent(id: string): IdReferentState {
  return rowReferent(useLive(privilegedGrants, { id }), (grant) => grant.title);
}

/** The grant's card, beside Permissions. */
export function useGrantPane(id: string): PaneTarget {
  return paneTarget(privilegedGrantPane, { grantId: id });
}
