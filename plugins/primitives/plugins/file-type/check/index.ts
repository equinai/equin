import { join } from "path";
import type { Check } from "@plugins/framework/plugins/tooling/core";
import { formatGenerated } from "@plugins/framework/plugins/tooling/plugins/codegen/core";
import { types } from "mime-types";
import { MIME_TABLE_REL_PATH, renderMimeTable } from "../shared/mime-table";

const REGEN =
  "Run `./equin run plugins/primitives/plugins/file-type/scripts/gen-mime-table.ts` and commit the result.";

const mimeTableInSync: Check = {
  id: "file-type:mime-table-in-sync",
  description:
    "file-type's extension → MIME table was generated from the installed mime-types package",
  async run(ctx) {
    const repo = await ctx.repo();
    const committed = await repo.read(MIME_TABLE_REL_PATH);
    if (committed === null) {
      return {
        ok: false,
        message: `${MIME_TABLE_REL_PATH} is missing`,
        hint: REGEN,
      };
    }
    const expected = await formatGenerated({
      file: join(repo.root, MIME_TABLE_REL_PATH),
      content: renderMimeTable(types),
    });
    if (committed !== expected) {
      return {
        ok: false,
        message: `${MIME_TABLE_REL_PATH} does not match the installed mime-types package`,
        hint: REGEN,
      };
    }
    return { ok: true };
  },
};

export default mimeTableInSync;
