import { defineAssetMirrorSource } from "@plugins/infra/plugins/asset-mirror/core";
import { EMOJIBASE_MIRROR_ID } from "./mirror";
import { EMOJIBASE_PINS } from "./pins";

/**
 * The emojibase mirror's source: each file the picker reads, its bytes pinned
 * by sha256 (`./pins.ts`), so the mirrored files (cached once per machine,
 * served immutable) never change under a version bump nobody reviewed — the
 * release itself is pinned in the mirror's remote (`server/internal/mirror.ts`). frimousse fetches `<base>/<locale>/data.json` and
 * `<base>/<locale>/messages.json` — the two files pinned for `en`. Kept apart
 * from `./mirror.ts` so the picker's bundle never carries the pins.
 */
export const emojibaseSource = defineAssetMirrorSource({
  id: EMOJIBASE_MIRROR_ID,
  files: EMOJIBASE_PINS,
});
