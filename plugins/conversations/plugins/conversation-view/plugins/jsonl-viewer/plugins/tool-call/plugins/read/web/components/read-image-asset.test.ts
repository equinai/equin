import { describe, expect, test } from "bun:test";
import { fileUrl } from "@plugins/infra/plugins/paths/plugins/file-systems/core";
import { transcriptImage } from "@plugins/conversations/plugins/conversation-view/plugins/jsonl-viewer/core";
import { readImageAsset } from "./read-image-asset";

const at = { worktree: "att-1", worktreePath: "/repo/wt" };

describe("readImageAsset", () => {
  test("a result that kept its image draws the transcript's copy, never the file", () => {
    // report-1797870810-8lqwgp: a scratch screenshot swept since must still show.
    const asset = readImageAsset({
      ...at,
      filePath: "/tmp/equin-scratch/conv-1/shots/r7-before.png",
      image: { key: "line-42-0", mime: "image/png" },
    });
    expect(asset).toEqual(transcriptImage("line-42-0"));
  });

  test("a result without one (a backup-restored transcript) reads the file from the disk", () => {
    const filePath = "/tmp/equin-scratch/conv-1/shots/r7-before.png";
    expect(readImageAsset({ ...at, filePath, image: undefined })).toEqual(
      fileUrl({ fs: "computer", path: filePath }),
    );
  });
});
