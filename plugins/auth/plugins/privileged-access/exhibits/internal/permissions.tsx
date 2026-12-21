import type { PermissionInfo } from "../../core";
import { PermissionsList } from "../../web/components/permissions-view";
import { APPROVED, BOX, MAIN_OPEN, permissionOf } from "./fixtures";
import type { PrivilegedGrantRow } from "../../core";

function info(
  g: PrivilegedGrantRow,
  over: Partial<PermissionInfo> = {},
): PermissionInfo {
  const read = permissionOf(g);
  if (read.kind !== "declared") throw new Error(read.kind);
  return { ...read.info, ...over };
}

const ROWS: PermissionInfo[] = [
  info(MAIN_OPEN, { summary: "Change main, your own instance" }),
  info(BOX, { summary: "Run commands that change one of your servers" }),
  info(APPROVED, { summary: "Copy files out of its folder" }),
  info(APPROVED, {
    id: "exhibit.folder",
    summary: "Write in a folder outside its own",
    declared: "by-scope",
  }),
  info(APPROVED, {
    id: "exhibit.raised",
    summary: "One the user raised",
    raised: "signed",
  }),
  info(APPROVED, {
    id: "guard.exhibit",
    summary: "Pass a guard on its own word",
    declared: "noted",
    raisable: false,
  }),
];

/** The declared permissions at every level, one raised by the user. */
export default function PermissionsExhibit() {
  return <PermissionsList rows={ROWS} />;
}
