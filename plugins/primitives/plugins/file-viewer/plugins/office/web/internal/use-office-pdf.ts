import { useEffect, useRef, useState } from "react";
import type { FileSource } from "@plugins/infra/plugins/paths/plugins/file-systems/core";
import {
  fileBytesUnavailableMessage,
  useFileBytes,
} from "@plugins/infra/plugins/paths/plugins/file-systems/web";
import { useEndpointMutation } from "@plugins/infra/plugins/endpoints/web";
import { useLive } from "@plugins/network/plugins/live/web";
import { foldResource } from "@plugins/network/plugins/live/plugins/live-state/web";
import type { PreviewFailure } from "@plugins/primitives/plugins/file-viewer/web";
import {
  OFFICE_SOURCE_MAX_BYTES,
  ensureOfficePdf,
  officePdf,
  retryOfficePdf,
  type OfficeExtension,
  type OfficePdfState,
} from "../../core";

/** Where the Slides tab is, from reading the file to its PDF. */
export type OfficePdfView =
  /** Not known yet: the bytes are read or hashed, or the state is on its way. */
  | { kind: "loading"; label: string }
  /** Nothing to convert with here, or the file cannot be read: why, in words. */
  | { kind: "cannot"; failure: PreviewFailure }
  /** The machine's state of this file's PDF; `retry` clears a failure. */
  | {
      kind: "state";
      key: string;
      state: OfficePdfState;
      retry: () => Promise<void>;
    };

/** A hash of exactly these bytes. */
type Hashed =
  | { bytes: ArrayBuffer; kind: "done"; key: string }
  | { bytes: ArrayBuffer; kind: "failed"; message: string };

async function sha256Hex(bytes: ArrayBuffer): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * The sequence behind the Slides tab, in one place: the file's bytes
 * (`useFileBytes`) → their sha256, in the page → the machine's state of that
 * key's PDF (`officePdf`, live) → when it is `missing`, the bytes sent once
 * (one upload per key per mount — never from `failed`: the user's Retry
 * clears the failure, and the `missing` after it sends them again).
 *
 * The page uploads because the server has no read of an arbitrary file
 * source (a mail attachment is its owner's to read), which also keeps the
 * renderer blind to where the file lives.
 */
export function useOfficePdf(
  file: FileSource,
  ext: OfficeExtension,
): OfficePdfView {
  const read = useFileBytes(file);
  const bytes = read.kind === "ok" ? read.bytes : null;
  // `crypto.subtle` exists only in a secure context (https, localhost): a
  // page served over plain http from another host has none.
  const canHash = typeof crypto !== "undefined" && crypto.subtle !== undefined;
  const [hashed, setHashed] = useState<Hashed | null>(null);

  useEffect(() => {
    if (bytes === null || !canHash) return;
    let current = true;
    sha256Hex(bytes).then(
      (key) => {
        if (current) setHashed({ bytes, kind: "done", key });
      },
      (err: unknown) => {
        if (current)
          setHashed({
            bytes,
            kind: "failed",
            message: err instanceof Error ? err.message : String(err),
          });
      },
    );
    return () => {
      current = false;
    };
  }, [bytes, canHash]);

  const key =
    hashed !== null && hashed.bytes === bytes && hashed.kind === "done"
      ? hashed.key
      : null;
  const live = useLive(officePdf, key === null ? null : { key });
  const ensure = useEndpointMutation(ensureOfficePdf);
  const retryMutation = useEndpointMutation(retryOfficePdf);
  const sent = useRef(new Set<string>());

  const state = foldResource(live, {
    loading: () => null,
    unavailable: () => null,
    error: () => null,
    ready: (s) => s,
  });
  const missing = state?.kind === "missing";
  useEffect(() => {
    if (!missing || key === null || bytes === null) return;
    if (ensure.kind === "unavailable" || sent.current.has(key)) return;
    sent.current.add(key);
    // eslint-disable-next-line reactive-server-io/no-reactive-server-io -- idempotent by construction: the upload is keyed by the bytes' sha256, a deck already converted or under way answers so without writing, and two tabs racing write the same bytes under the same name and fold onto one job (dedup by key).
    ensure.mutate({
      params: { key },
      query: { ext },
      body: new Blob([bytes]),
    });
  }, [missing, key, bytes, ext, ensure]);

  if (read.kind === "unavailable") {
    return {
      kind: "cannot",
      failure:
        read.reason === "too-large"
          ? {
              title: "This deck is too large to preview",
              detail: `Slides preview reads files up to ${OFFICE_SOURCE_MAX_BYTES / (1024 * 1024)} MB.`,
            }
          : {
              title: "This file could not be read",
              detail: fileBytesUnavailableMessage(read),
            },
    };
  }
  if (read.kind === "error")
    return {
      kind: "cannot",
      failure: {
        title: "This file could not be read",
        detail: "Reading it failed.",
        technical: read.message,
      },
    };
  if (!canHash)
    return {
      kind: "cannot",
      failure: {
        title: "Slides preview needs a secure page",
        detail:
          "The deck is fingerprinted in the browser before it is converted, which a browser only allows on a page served over https or from localhost — this one is neither.",
      },
    };
  if (hashed !== null && hashed.bytes === bytes && hashed.kind === "failed")
    return {
      kind: "cannot",
      failure: {
        title: "This file could not be fingerprinted",
        detail: "The browser could not hash its bytes.",
        technical: hashed.message,
      },
    };
  if (key === null) return { kind: "loading", label: "Reading the deck…" };
  return foldResource(live, {
    loading: (): OfficePdfView => ({
      kind: "loading",
      label: "Reading the deck…",
    }),
    unavailable: (message): OfficePdfView => ({
      kind: "cannot",
      failure: {
        title: "Slides preview is not available here",
        detail: message,
      },
    }),
    error: (err): OfficePdfView => ({
      kind: "cannot",
      failure: {
        title: "Slides preview failed",
        detail: "The state of this deck's conversion could not be read.",
        technical: err instanceof Error ? err.message : String(err),
      },
    }),
    ready: (s): OfficePdfView => ({
      kind: "state",
      key,
      state: s,
      retry: async () => {
        if (retryMutation.kind === "unavailable") return;
        // The `missing` the retry leads to sends the bytes again.
        sent.current.delete(key);
        await retryMutation.mutateAsync({ params: { key } });
      },
    }),
  });
}
