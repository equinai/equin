import {
  ancestor,
  descendants,
  elements,
  removeNode,
  replaceNode,
  type XmlNode,
} from "./xml";

// Leaving staves out of a score, in its MEI: the staves kept keep their
// numbers, and every note printed on them stays, whichever staff its voice
// belongs to.

/**
 * Marks said once, over the top staff, for every staff of the line. A chord
 * symbol is one: the left hand alone still plays over it.
 */
const FOR_EVERY_STAFF = new Set(["tempo", "reh", "repeatMark", "harm"]);

/** What a voice holds that takes time of its own. */
const TIMED = new Set(["note", "chord", "tabGrp", "rest"]);

let spaces = 0;

/** An invisible element as long as `e`. */
function spaceFor(e: XmlNode): XmlNode {
  const attrs: Record<string, string> = { "xml:id": `hidden${++spaces}` };
  for (const a of ["dur", "dots", "dur.ppq"])
    if (e.attrs[a] !== undefined) attrs[a] = e.attrs[a];
  return { name: "space", attrs, children: [], parent: null };
}

const staffOf = (e: XmlNode, inherited: string): string =>
  e.attrs.staff ?? inherited;

/** Whether anything under `node` is still printed. */
const prints = (node: XmlNode): boolean =>
  elements(node).some(
    (c) => c.name !== "space" && (TIMED.has(c.name) || prints(c)),
  );

/**
 * Replace by silence what `layer`, a voice of staff `home`, prints on a staff
 * `keep` refuses. Time passes as before.
 */
function silence(
  layer: XmlNode,
  home: string,
  keep: (staff: string) => boolean,
): void {
  const walk = (node: XmlNode): void => {
    for (const e of elements(node)) {
      if (TIMED.has(e.name)) {
        const own = staffOf(e, home);
        if (e.name === "chord" || e.name === "tabGrp") {
          for (const n of elements(e))
            if (n.name === "note" && !keep(staffOf(n, own))) removeNode(n);
          if (elements(e).some((n) => n.name === "note")) continue;
        } else if (keep(own)) continue;
        // A grace note takes no time: nothing stands in for it.
        if (e.attrs.grace !== undefined) removeNode(e);
        else replaceNode(e, [spaceFor(e)]);
        continue;
      }
      if (elements(e).length === 0) continue;
      walk(e);
      if (prints(e)) continue;
      switch (e.name) {
        case "graceGrp":
          removeNode(e);
          break;
        case "beam":
        case "bTrem":
          replaceNode(e, elements(e));
          break;
        case "fTrem":
          // Each of its two notes is written with the length of both.
          replaceNode(e, elements(e).slice(0, 1));
          break;
        case "tuplet":
          e.attrs["num.visible"] = "false";
          e.attrs["bracket.visible"] = "false";
      }
    }
  };
  walk(layer);
}

function cloneNode(node: XmlNode, parent: XmlNode | null = null): XmlNode {
  const copy: XmlNode = {
    name: node.name,
    attrs: { ...node.attrs },
    children: [],
    parent,
  };
  copy.children = node.children.map((c) =>
    typeof c === "string" ? c : cloneNode(c, copy),
  );
  return copy;
}

/** The staves the notes of `layer` are printed on. */
function stavesPrintedOn(layer: XmlNode, home: string): Set<string> {
  return new Set(
    descendants(layer, "note").map((n) => {
      const chord = n.parent?.name === "chord" ? n.parent : null;
      return staffOf(n, chord === null ? home : staffOf(chord, home));
    }),
  );
}

/** Take the hidden staves out of one bar. */
function hideInMeasure(measure: XmlNode, hidden: ReadonlySet<string>): void {
  const staves = new Map(
    elements(measure)
      .filter((e) => e.name === "staff")
      .map((s) => [s.attrs.n ?? "", s]),
  );
  // The notes a voice of a hidden staff prints on a staff that stays move to a
  // voice of that staff.
  const moved: { to: XmlNode; layer: XmlNode }[] = [];
  for (const [n, staff] of staves) {
    for (const layer of elements(staff).filter((e) => e.name === "layer")) {
      if (!hidden.has(n)) {
        silence(layer, n, (s) => !hidden.has(s));
        continue;
      }
      let first = true;
      for (const s of stavesPrintedOn(layer, n)) {
        const to = staves.get(s);
        if (hidden.has(s) || to === undefined) continue;
        const copy = cloneNode(layer);
        silence(copy, n, (at) => at === s);
        descendants(copy, "clef").forEach(removeNode);
        for (const e of descendants(copy, "note", "chord"))
          if (e.attrs.staff === s) delete e.attrs.staff;
        // One element per id: a chord shared by two staves is named once.
        delete copy.attrs["xml:id"];
        if (!first)
          for (const e of descendants(copy, "chord", "beam", "tuplet"))
            delete e.attrs["xml:id"];
        first = false;
        moved.push({ to, layer: copy });
      }
    }
  }
  for (const { to, layer } of moved) {
    const used = elements(to).map((l) => Number(l.attrs.n) || 0);
    layer.attrs.n = String(Math.max(0, ...used) + 1);
    layer.parent = to;
    to.children.push(layer);
  }
  for (const [n, staff] of staves) if (hidden.has(n)) removeNode(staff);
}

const idsIn = (list: string): string[] =>
  list.split(/\s+/).filter((i) => i !== "");

/** Drop or re-home the marks that hung on what is gone. */
function hideMarks(
  mei: XmlNode,
  hidden: ReadonlySet<string>,
  top: string,
): void {
  const ids = new Set<string>();
  const marks: XmlNode[] = [];
  const walk = (node: XmlNode): void => {
    for (const e of elements(node)) {
      const id = e.attrs["xml:id"];
      if (id !== undefined) ids.add(`#${id}`);
      if (node.name === "measure" && e.name !== "staff") marks.push(e);
      walk(e);
    }
  };
  walk(mei);

  const shown = (mark: XmlNode): boolean =>
    mark.attrs.staff === undefined ||
    idsIn(mark.attrs.staff).some((s) => !hidden.has(s));
  const at = (mark: XmlNode): string =>
    `${ancestor(mark, "measure")?.attrs["xml:id"]} ${mark.attrs.tstamp}`;
  // Another part may write the same chords: they are said once.
  const chords = new Set(
    marks.filter((m) => m.name === "harm" && shown(m)).map(at),
  );

  for (const mark of marks) {
    if (mark.name === "harm" && !shown(mark)) {
      if (chords.has(at(mark))) {
        removeNode(mark);
        continue;
      }
      chords.add(at(mark));
    }
    const { startid, endid, plist, staff } = mark.attrs;
    const on = staff === undefined ? [] : idsIn(staff);
    const left = on.filter((s) => !hidden.has(s));
    const gone = on.length > 0 && left.length === 0;
    if (FOR_EVERY_STAFF.has(mark.name)) {
      if (gone) mark.attrs.staff = top;
      if (startid !== undefined && !ids.has(startid)) {
        // Its beat is still said by its time in the bar, or it opens the bar.
        delete mark.attrs.startid;
        mark.attrs.tstamp ??= "1";
      }
      continue;
    }
    if (
      (startid !== undefined && !ids.has(startid)) ||
      (endid !== undefined && !ids.has(endid)) ||
      (startid === undefined && plist === undefined && gone)
    ) {
      removeNode(mark);
      continue;
    }
    if (plist !== undefined) {
      const still = idsIn(plist).filter((i) => ids.has(i));
      if (still.length === 0) {
        removeNode(mark);
        continue;
      }
      mark.attrs.plist = still.join(" ");
    }
    if (gone) delete mark.attrs.staff;
    else if (left.length < on.length) mark.attrs.staff = left.join(" ");
  }
}

/** Take the hidden staves out of the definitions, and the groups they empty. */
function hideDefinitions(mei: XmlNode, hidden: ReadonlySet<string>): void {
  for (const def of descendants(mei, "staffDef"))
    if (hidden.has(def.attrs.n ?? "")) removeNode(def);
  // Inner groups first, so one emptied empties the one around it.
  for (const group of descendants(mei, "staffGrp").reverse()) {
    const count = descendants(group, "staffDef").length;
    if (count === 0) removeNode(group);
    if (count !== 1) continue;
    // One staff is joined to nothing: no brace, no bracket.
    delete group.attrs.symbol;
    for (const sign of elements(group))
      if (sign.name === "grpSym") removeNode(sign);
  }
}

/** Leave the staves numbered `staves` out of the score, in place. */
export function hideStaves(mei: XmlNode, staves: readonly number[]): void {
  const hidden = new Set(staves.map(String));
  const kept = descendants(mei, "staffDef")
    .map((d) => d.attrs.n ?? "")
    .filter((n) => !hidden.has(n));
  const top = kept[0];
  if (top === undefined) throw new Error("[engraver] every staff is hidden");
  for (const measure of descendants(mei, "measure"))
    hideInMeasure(measure, hidden);
  hideDefinitions(mei, hidden);
  hideMarks(mei, hidden, top);
}
