import { readEnv } from "@plugins/infra/plugins/launcher/plugins/env-names/core";
import { hostDataPath } from "@plugins/infra/plugins/paths/core/testing";
import { pgClusterDir } from "../../data-dirs";

/**
 * The running durable cluster's socket directory, for a suite below
 * `database`'s config reader that dials the cluster itself. A test's
 * `PG_SOCKET_DIR` is on its own data root, where no cluster runs; every other
 * suite takes a database from `db-test-fixture`.
 */
export function runningClusterSocketDir(): string {
  return readEnv("PG_SOCKET_DIR") ?? hostDataPath(pgClusterDir, "socket");
}
