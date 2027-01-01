// BigQuery, read only: list the user's projects, datasets and tables, and run
// queries that read them. It cannot change data. Google's method reference
// lists it on every call this needs (projects / datasets / tables list,
// jobs.query); its discovery document (revision 20261203) names only the wider
// `cloud-platform.read-only`, which reads every Google Cloud service.
// A grant keeps the scopes held before it: auth/central asks for them again.
export const BIGQUERY_SCOPES = [
  "https://www.googleapis.com/auth/bigquery.readonly",
] as const;

export type BigQueryScope = (typeof BIGQUERY_SCOPES)[number];
