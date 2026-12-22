// "Some op closed", in this process: what the usual durations are recomputed
// on. The change feed cannot say it — it moves on every write to `op_log_ops`,
// and a running op writes its row at every step.

const listeners = new Set<() => void>();

/** Hear every ingest pass that closed an op. Returns the stop. */
export function onOpsClosed(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Called by the pass that closed them, once their rows are committed. */
export function opsClosed(): void {
  for (const listener of listeners) listener();
}
