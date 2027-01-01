export {
  addressDomainOf,
  MAIL_AVATAR_SOURCES,
  MAIL_AVATARS_WANT_MAX,
  mailAvatarAttachmentLinks,
  mailAvatarAttachmentLinksEntityRef,
  mailAvatarFields,
  mailAvatarKey,
  mailAvatars,
  MailAvatarSchema,
  mailAvatarsEntityRef,
  wantMailAvatars,
} from "./internal/avatars";
export type { MailAvatar, MailAvatarSource } from "./internal/avatars";
export { contactPhotosPermission } from "./internal/permission";
export { avatarColor, initials, nameWords } from "./internal/initials";
export {
  MAIL_CONTACTS_MAX,
  mailContacts,
  MailContactSchema,
  type MailContact,
} from "./internal/contacts";
