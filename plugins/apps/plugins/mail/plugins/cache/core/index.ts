export {
  MAIL_DERIVED_COLUMNS,
  MAIL_DERIVED_OPS,
  MAIL_ROW_ATTACHMENTS_MAX,
  MAIL_THREADS_MAX_LIMIT,
  MAIL_THREADS_REFUSALS,
  compareMailThreadPlaces,
  mailThreads,
  type MailDerivedRow,
  type MailFoldSummary,
  type MailRowAttachment,
  type MailThreadPlace,
  type MailThreadRow,
  type MailThreadsRefusal,
} from "./internal/threads";
export {
  mailThreadEnrichment,
  MailThreadEnrichmentStateSchema,
  type MailThreadEnrichmentState,
} from "./internal/thread-enrichment";
export { mailMailboxes, type MailMailboxRow } from "./internal/mailboxes";
export {
  mailCoverage,
  MailCoverageSchema,
  type MailCoverage,
} from "./internal/coverage";
export {
  mailboxViewFilter,
  mailboxViewIds,
  mailInboxView,
  PARENT_VIEW_INCLUDES_SUB_LABELS,
} from "./internal/mailbox-view";
export {
  mailAccountStatus,
  MailAccountStatusSchema,
  type MailAccountStatus,
  type MailPushStatus,
} from "./internal/account-status";
export { mailAccountConfig, mailCacheConfig } from "./internal/config";
export {
  applyMailOp,
  inMailTrash,
  isMailRole,
  mailOpColumns,
  mailOpLocked,
  mailOpMoves,
  MailOpAppliedSchema,
  MailOpUndoSchema,
  MailThreadOpSchema,
  primaryMailAction,
  undoMailOp,
  type MailOpApplied,
  type MailOpFacts,
  type MailOpUndo,
  type MailPrimaryAction,
  type MailThreadOp,
} from "./internal/ops";
export {
  applyMailThreadOp,
  createMailLabel,
  deleteMailLabel,
  MailLabelChangeSchema,
  updateMailLabel,
  type MailLabelChange,
} from "./internal/endpoints";
export {
  correspondentPrefix,
  MAIL_CORRESPONDENTS_MAX,
  mailCorrespondents,
  MailCorrespondentsSchema,
  type MailCorrespondent,
  type MailCorrespondents,
} from "./internal/correspondents";
