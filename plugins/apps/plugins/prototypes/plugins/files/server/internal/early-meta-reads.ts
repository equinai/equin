/**
 * The prototypes whose own meta (`prototypes.meta`) was read before the
 * records' first load succeeded — and so must be read again once it did.
 *
 * Such a read waits for neither the watch nor the records, as the list's does:
 * a tab on one prototype asks in the restart's busiest seconds, and its answer
 * is one folder read now. But nothing compares that answer with what comes
 * later: an edit landing before the subscribe is heard by nobody, and one (an
 * edit, a mint, a removal) the first load already lists is no change to the
 * refresh that hears of it. So each name is read again as the watch comes up —
 * the records may stay unloaded for long after — and once more when the first
 * load succeeds, from when on every change moves a record. An unchanged answer
 * moves nothing on screen.
 */
export class EarlyMetaReads {
  private readonly names = new Set<string>();
  private loaded = false;

  /** A per-prototype read is starting. */
  note(name: string): void {
    if (!this.loaded) this.names.add(name);
  }

  /** The watch is live: what to read again now (and again on {@link onLoaded}). */
  onWatchLive(): string[] {
    return [...this.names];
  }

  /** The first load succeeded: what to read again, for the last time. */
  onLoaded(): string[] {
    this.loaded = true;
    const names = [...this.names];
    this.names.clear();
    return names;
  }

  /** The records are forgotten: reads are early again until the next load. */
  reset(): void {
    this.loaded = false;
  }
}
