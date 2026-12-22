import { describe, expect, it } from "bun:test";
import { CoursesResponseSchema, readCourses } from "./rows";

// Pinned against what the school's API really serves, not against what its field
// names suggest it serves.

describe("CoursesResponseSchema", () => {
  it("accepts a live course row", () => {
    const parsed = CoursesResponseSchema.parse({
      success: true,
      statusCode: 200,
      code: "schedules_found",
      message: "Schedules found",
      data: [
        {
          start: "2026-08-31T19:00:00+0200",
          type: "Adulte",
          image: "https://salsanueva.fr/wp-content/uploads/2026/06/dh.jpg",
          activity: "Dancehall",
          description: "<p>Le Dancehall est une danse jamaïcaine</p>",
          sub_activity: "DanceHall Mix",
          coachs: [
            { name: "Elsa", profile: "https://salsanueva.fr/professeur/elsa/" },
          ],
          course_level: "Ts niveaux",
          course_date: "2026-08-31",
          course_start: "19:00",
          course_duration: 60,
          course_end: "20:00",
          course_schedule_id: 125448,
          classroom_id: 496,
          classroom: "SalsaNueva 12è  - PAVLOVA",
          course_purchase: "https://salsanueva.fr/commande/?gym_id=146",
          location: {
            name: "SalsaNueva 12è",
            phone: "+33 7 82 61 31 25",
            address: "10 rue Erard 75012 PARIS",
            color: "#e76f51",
          },
        },
      ],
    });
    const { rows, unreadable } = readCourses(parsed.data!);
    expect(unreadable).toEqual([]);
    expect(rows[0]!.location.name).toBe("SalsaNueva 12è");
  });

  it("accepts a window with no courses at all — the API omits `data` entirely", () => {
    // How the school says "the published term does not reach that far". Not an
    // error, and the reason `data` is optional rather than defaulted.
    const parsed = CoursesResponseSchema.parse({
      success: true,
      statusCode: 200,
      code: "schedules_found",
      message: "Schedules found",
    });
    expect(parsed.data).toBeUndefined();
  });

  it("rejects a changed envelope", () => {
    expect(() =>
      CoursesResponseSchema.parse({ success: true, code: "x", data: {} }),
    ).toThrow();
  });
});

// Copied from the live API on 2026-12-22, minus the teachers' biographies.
const UNCLASSIFIED = {
  start: "2027-01-05T21:30:00+0100",
  type: "Adulte",
  sub_activity: "INTER (SalsaNueva 20",
  coachs: [{ name: "Maéva" }, { name: "Guillem" }],
  course_level: null,
  course_date: "2027-01-05",
  course_start: "21:30",
  course_duration: 60,
  course_end: "22:30",
  course_schedule_id: 704000,
  classroom_id: 498,
  classroom: "SalsaNueva 20è - HALL 3",
  location: {
    name: "SalsaNueva 20è",
    address: "32 Rue du Capitaine Marchal, 75020 Paris, France",
  },
};
const NO_PICTURE = {
  start: "2027-01-22T20:00:00+0100",
  type: "Adulte",
  image: false,
  activity: "Atelier Heels",
  description: "",
  sub_activity: "Heels",
  coachs: [],
  course_level: "Déb-Inter",
  course_date: "2027-01-22",
  course_start: "20:00",
  course_duration: 60,
  classroom: "SalsaNueva 12è  -  PATRICK DUPOND",
  location: { name: "SalsaNueva 12è", address: "10 rue Erard 75012 PARIS" },
};

describe("readCourses", () => {
  it("reads a course with no dance and no level as saying neither", () => {
    const { rows, unreadable } = readCourses([UNCLASSIFIED, NO_PICTURE]);
    expect(unreadable).toEqual([]);
    expect(rows[0]).toMatchObject({ activity: null, course_level: null });
    expect(rows[0]!.image).toBeUndefined();
  });

  it("reads a `false` or null picture as no picture", () => {
    const { rows } = readCourses([NO_PICTURE, { ...NO_PICTURE, image: null }]);
    expect(rows.map((r) => r.image)).toEqual([undefined, undefined]);
  });

  it("sets an unreadable entry aside, named, and keeps the others", () => {
    const { rows, unreadable } = readCourses([
      UNCLASSIFIED,
      NO_PICTURE,
      NO_PICTURE,
      { ...NO_PICTURE, start: "vendredi 20h" },
      { ...NO_PICTURE, location: undefined },
      null,
    ]);
    expect(rows).toHaveLength(3);
    expect(unreadable).toHaveLength(3);
    expect(unreadable[0]!.label).toContain("Atelier Heels · Heels");
    expect(unreadable[0]!.problem).toContain('"vendredi 20h"');
    expect(unreadable[1]!.problem).toContain("location");
    expect(unreadable[2]!.label).toBe("an entry with no name");
  });

  it("reads other fields given as `false` or null as absent too", () => {
    const { rows, unreadable } = readCourses([
      { ...NO_PICTURE, description: null, coachs: false },
    ]);
    expect(unreadable).toEqual([]);
    expect(rows[0]!.coachs).toBeUndefined();
  });

  it("throws when no course at all states a dance, or a level", () => {
    // What a renamed field looks like: every entry still reads.
    for (const field of ["activity", "course_level"]) {
      const renamed = { ...NO_PICTURE, [field]: undefined, renamed: "x" };
      expect(() => readCourses([renamed, renamed])).toThrow(
        `states "${field}"`,
      );
    }
  });

  it("throws when most entries cannot be read", () => {
    const broken = { ...NO_PICTURE, start: "vendredi 20h" };
    expect(() => readCourses([NO_PICTURE, broken, broken])).toThrow(
      "2 of its 3 entries",
    );
  });

  it("throws when no entry can be read — a new format, not a bad course", () => {
    expect(() =>
      readCourses([{ start: "2026-08-31T19:00:00+0200", type: "Adulte" }]),
    ).toThrow("did not match the expected shape");
  });

  it("reads an empty window as no courses", () => {
    expect(readCourses([])).toEqual({ rows: [], unreadable: [] });
  });
});
