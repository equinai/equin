import { describe, expect, it } from "bun:test";
import { extractDmdaVisits } from "./extract";
import { fingerprintVisits } from "./probe";
import { readVisits, VisitPageSchema } from "./rows";

// Pinned against a byte-faithful capture of what the site actually serves, not
// against what its field names suggest it serves. The first live run failed on
// exactly this: `page` arrives as the STRING "1".

const LIVE_PAGE = {
  visits: [
    {
      id: 12543,
      city: 1,
      kind: 13,
      title: "Le cimetière du Père Lachaise",
      date: "Dimanche 09 Août à 10h00",
      location: "Paris 20ème",
      picture:
        "https://www.desmotsetdesarts.com/rails/active_storage/blobs/abc/OK1.jpg",
      url: "/visites-guidees/visites-guidees-paris/le-cimetiere-du-pere-lachaise-2",
    },
  ],
  done: false,
  page: "1",
};

describe("VisitPageSchema", () => {
  it("accepts the string-encoded page the site really sends", () => {
    const parsed = VisitPageSchema.parse(LIVE_PAGE);
    expect(parsed.page).toBe(1);
    expect(parsed.done).toBe(false);
    expect(parsed.visits).toHaveLength(1);
  });

  it("rejects a payload missing the end-of-list signal", () => {
    const { done: _done, ...withoutDone } = LIVE_PAGE;
    expect(() => VisitPageSchema.parse(withoutDone)).toThrow();
  });

  it("rejects a listing that is not a list", () => {
    expect(() => VisitPageSchema.parse({ ...LIVE_PAGE, visits: {} })).toThrow();
  });
});

const TODAY = new Date("2026-08-08T12:00:00Z");
const VISIT = LIVE_PAGE.visits[0]!;
/** The one live row that genuinely has no date. */
const UNDATED = {
  id: 1394,
  city: 1,
  kind: 11,
  title: "Bourse de Commerce - Pinault Collection",
  location: "Bourse de Commerce - Pinault Collection",
  picture: "https://www.desmotsetdesarts.com/x.jpg",
  url: "/visites-guidees/musee/bourse-de-commerce",
};
const BROKEN = { ...VISIT, id: 7, title: "Le Marais", date: "Bientôt" };

describe("readVisits", () => {
  it("reads a visit with no date as having none, not as unreadable", () => {
    const { rows, unreadable } = readVisits(
      [VISIT, UNDATED, { ...UNDATED, date: null, picture: null }],
      TODAY,
    );
    expect(unreadable).toEqual([]);
    expect(rows.map((visit) => visit.date !== null)).toEqual([
      true,
      false,
      false,
    ]);
  });

  it("sets odd entries aside, named, and keeps the others", () => {
    const { rows, unreadable } = readVisits(
      [
        VISIT,
        VISIT,
        VISIT,
        BROKEN,
        { id: 1, url: "/x" },
        { ...VISIT, url: "http://" },
      ],
      TODAY,
    );
    expect(rows).toHaveLength(3);
    expect(unreadable[0]).toEqual({
      label: "Le Marais · Bientôt",
      problem: 'Unreadable visit date: "Bientôt"',
    });
    expect(unreadable[1]!.problem).toContain("title");
    expect(unreadable[2]!.problem).toContain("url");
  });

  it("throws when most entries cannot be read — a new format", () => {
    expect(() => readVisits([VISIT, BROKEN, BROKEN], TODAY)).toThrow(
      "Visits API did not match the expected shape: 2 of its 3 entries",
    );
  });

  it("throws when none of several visits states a date — a renamed field", () => {
    expect(() => readVisits([UNDATED, UNDATED], TODAY)).toThrow(
      'states "date"',
    );
  });
});

describe("the rest of the pipeline", () => {
  const read = readVisits([VISIT, UNDATED, BROKEN], TODAY);

  it("publishes the dated visits and hands the odd one on", async () => {
    const { events, unreadable } = await extractDmdaVisits({
      visits: read.rows,
      unreadable: read.unreadable,
    });
    expect(events.map((event) => event.externalId)).toEqual(["12543"]);
    expect(unreadable).toEqual(read.unreadable);
  });

  it("fingerprints an entry that arrives broken", () => {
    expect(fingerprintVisits(read)).not.toBe(
      fingerprintVisits(readVisits([VISIT, UNDATED], TODAY)),
    );
  });
});
