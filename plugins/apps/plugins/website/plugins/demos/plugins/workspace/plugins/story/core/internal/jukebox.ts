import type {
  JukeboxFixture,
  JukeboxSongFixture,
  JukeboxTagPath,
} from "@plugins/apps/plugins/jukebox/plugins/fixtures/core";

// Demo's Jukebox: the songs they saved over the years. Real, well-known
// songs, each on a real YouTube video (the artist's or the label's own upload
// where there is one) that YouTube lets other sites embed — checked with
// oEmbed when it was added. The genres follow Demo's life elsewhere in the
// demo: the piano they practise, and the music of the trips (Lisbon's fado,
// Tokyo's city pop, Paris's chanson). Never a real user's library.

const PIANO: JukeboxTagPath = ["Classical", "Piano"];
const CONCERTOS: JukeboxTagPath = ["Classical", "Concertos"];
const MODERN: JukeboxTagPath = ["Classical", "Modern piano"];
const JAZZ_PIANO: JukeboxTagPath = ["Jazz", "Jazz piano"];
const COOL_JAZZ: JukeboxTagPath = ["Jazz", "Cool jazz"];
const VOCAL_JAZZ: JukeboxTagPath = ["Jazz", "Vocal jazz"];
const BOSSA: JukeboxTagPath = ["World", "Bossa nova"];
const FADO: JukeboxTagPath = ["World", "Fado"];
const CHANSON: JukeboxTagPath = ["World", "Chanson"];
const CITY_POP: JukeboxTagPath = ["World", "City pop"];
const SOUL: JukeboxTagPath = ["Soul & funk"];
const FRENCH_TOUCH: JukeboxTagPath = ["Electronic", "French touch"];
const DOWNTEMPO: JukeboxTagPath = ["Electronic", "Downtempo"];
const SYNTHWAVE: JukeboxTagPath = ["Electronic", "Synthwave"];
const CLASSIC_ROCK: JukeboxTagPath = ["Rock", "Classic rock"];
const INDIE: JukeboxTagPath = ["Rock", "Indie"];
const FILM: JukeboxTagPath = ["Soundtracks"];
const TO_LEARN: JukeboxTagPath = ["To learn on piano"];

/** A video's length, `m:ss`. */
type Length = `${number}:${number}`;

/** What a song may add to its row. */
interface Extras {
  /** A second tag; the first one stays the song's genre. */
  also?: JukeboxTagPath;
  /** When Demo played it, in days before now. */
  played?: readonly number[];
}

/** One row: artist, title, its video's id and length, the day it was saved. */
type Row = readonly [
  artist: string,
  title: string,
  videoId: string,
  length: Length,
  savedOn: string,
  extras?: Extras,
];

function seconds(length: Length): number {
  const [m, s] = length.split(":").map(Number) as [number, number];
  return m * 60 + s;
}

/** The songs filed under `tag`. */
function filed(
  tag: JukeboxTagPath,
  rows: readonly Row[],
): JukeboxSongFixture[] {
  return rows.map(([artist, title, id, length, savedOn, extras = {}]) => ({
    artist,
    title,
    video: { id, lengthSec: seconds(length) },
    savedOn,
    tags: extras.also === undefined ? [tag] : [tag, extras.also],
    playedDaysAgo: extras.played ?? [],
  }));
}

/** A song waiting in the Inbox: titled as its video is, its artist not said. */
function unfiled(
  title: string,
  id: string,
  length: Length,
  savedOn: string,
): JukeboxSongFixture {
  return {
    title,
    video: { id, lengthSec: seconds(length) },
    savedOn,
    tags: [],
    inbox: true,
  };
}

/* prettier-ignore */
export const DEMO_JUKEBOX: JukeboxFixture = {
  songs: [
    ...filed(PIANO, [
      ["Frédéric Chopin", "Nocturne Op. 9 No. 2", "tV5U8kVYS88", "4:03", "2010-03-14", { also: TO_LEARN, played: [2, 9, 16, 40] }],
      ["Frédéric Chopin", "Ballade No. 1 in G minor", "mxx_WcjV5U8", "9:36", "2011-11-06", { played: [12, 55] }],
      ["Claude Debussy", "Clair de lune", "-Bxpm0EmOMU", "5:27", "2010-09-21", { also: TO_LEARN, played: [1, 5, 20] }],
      ["Erik Satie", "Gymnopédie No. 1", "TL0xzp4zzBE", "3:25", "2012-02-12", { also: TO_LEARN, played: [3, 33] }],
      ["Ludwig van Beethoven", "Moonlight Sonata", "VHwoypAY52k", "16:33", "2009-12-05", { played: [70] }],
      ["Maurice Ravel", "Jeux d'eau", "nSNGK6dJ0qs", "5:27", "2014-05-18"],
      ["Glenn Gould", "Goldberg Variations: Aria", "43sTxRVpRBM", "3:05", "2013-01-27", { played: [8] }],
      ["Franz Liszt", "La Campanella", "H1Dvg2MxQn8", "5:18", "2018-07-09"],
    ]),
    ...filed(CONCERTOS, [
      ["Sergei Rachmaninoff", "Piano Concerto No. 2: I. Moderato", "CcdCVNbGxqI", "11:28", "2015-10-02", { played: [4, 25] }],
    ]),
    ...filed(MODERN, [
      ["Ludovico Einaudi", "Nuvole Bianche", "sR2W2scFS4Y", "6:03", "2016-04-23", { played: [6, 45] }],
      ["Ludovico Einaudi", "Una Mattina", "IukERq7ROO4", "3:26", "2016-04-23"],
      ["Nils Frahm", "Says", "dIwwjy4slI8", "8:20", "2017-02-16", { played: [2, 7, 11] }],
      ["Nils Frahm", "Ambre", "GFbkF_fsW24", "3:49", "2017-02-19", { also: TO_LEARN }],
      ["Ólafur Arnalds", "saman", "jzcWhWrDnAY", "2:55", "2019-08-30", { played: [15] }],
      ["Joep Beving", "Ab Ovo", "FmvjijJA4i0", "4:49", "2018-11-11"],
    ]),
    ...filed(JAZZ_PIANO, [
      ["Bill Evans", "Waltz for Debby", "wCINvavqFXk", "6:54", "2013-06-08", { played: [1, 13, 30] }],
      ["Bill Evans", "Peace Piece", "F9DUokL_85w", "6:46", "2013-06-08", { also: TO_LEARN, played: [10] }],
      ["Oscar Peterson", "Hymn to Freedom", "Uy25C_s288g", "5:34", "2015-01-19"],
      ["Herbie Hancock", "Cantaloupe Island", "K5-yUUE6_oo", "5:35", "2014-08-03", { played: [60] }],
    ]),
    ...filed(COOL_JAZZ, [
      ["Dave Brubeck", "Take Five", "-DHuW1h1wHw", "5:26", "2009-10-17", { played: [3, 18, 48] }],
      ["Miles Davis", "So What", "zqNTltOGh5c", "9:07", "2011-04-10", { played: [90] }],
      ["Miles Davis", "Blue in Green", "TLDflhhdPCg", "5:39", "2011-04-10"],
    ]),
    ...filed(VOCAL_JAZZ, [
      ["Chet Baker", "I Fall in Love Too Easily", "y6qfgwy77ms", "3:17", "2012-12-15", { played: [22] }],
      ["Nina Simone", "Feeling Good", "oHRNrgDIJfo", "3:03", "2010-06-26", { played: [5, 14, 28, 50] }],
      ["Nina Simone", "My Baby Just Cares for Me", "u5wj0iWyjhk", "3:38", "2012-07-22"],
    ]),
    ...filed(BOSSA, [
      ["Stan Getz & João Gilberto", "The Girl from Ipanema", "N-TKOh0zsvU", "5:25", "2014-07-13", { played: [35] }],
      ["Elis Regina & Tom Jobim", "Águas de Março", "g2P_OupxkB8", "3:36", "2019-03-20", { played: [4, 19] }],
      ["Astrud Gilberto", "Água de Beber", "AcoKBiei5mQ", "2:19", "2020-05-24"],
    ]),
    ...filed(FADO, [
      ["Amália Rodrigues", "Estranha Forma de Vida", "JgezqwBkT2Y", "3:21", "2025-10-12", { played: [6] }],
      ["Mariza", "Ó Gente da Minha Terra", "zFbkBh6oKmU", "4:03", "2025-10-12", { played: [6, 21] }],
      ["Ana Moura", "Desfado", "V3Nv93m20nI", "2:36", "2025-11-02"],
      ["Madredeus", "O Pastor", "kIbzGDPdeog", "4:00", "2025-11-09"],
    ]),
    ...filed(CHANSON, [
      ["Édith Piaf", "Non, je ne regrette rien", "4r454dad7tc", "2:23", "2010-01-30"],
      ["Jacques Brel", "Ne me quitte pas", "e0esAGxzP6Y", "4:10", "2012-10-28", { played: [80] }],
      ["Françoise Hardy", "Tous les garçons et les filles", "lKPpTufIcN4", "3:10", "2016-08-14"],
      ["Charles Trenet", "La Mer", "0QUOR_KPf34", "3:22", "2017-06-17"],
      ["Zaz", "Je veux", "0TFNGRYMz1U", "3:37", "2011-02-20"],
    ]),
    ...filed(CITY_POP, [
      ["Mariya Takeuchi", "Plastic Love", "T_lC2O1oIew", "5:09", "2020-01-11", { played: [1, 2, 8, 17, 26] }],
      ["Miki Matsubara", "Mayonaka no Door / Stay With Me", "nuU2YHtxMik", "5:11", "2021-01-23", { played: [3, 24] }],
      ["Anri", "Last Summer Whisper", "uWqnsVMc8CQ", "4:09", "2022-08-06"],
      ["Casiopea", "Asayake", "GyHP636Ur4o", "5:06", "2023-09-16"],
    ]),
    ...filed(SOUL, [
      ["Stevie Wonder", "Superstition", "ftdZ363R9kQ", "4:27", "2009-05-09", { played: [9, 38] }],
      ["Stevie Wonder", "Sir Duke", "ETFvmkIA6S4", "3:53", "2013-03-30"],
      ["Bill Withers", "Ain't No Sunshine", "YuKfiH0Scao", "2:07", "2011-09-04", { played: [16] }],
      ["Marvin Gaye", "What's Going On", "o5TmORitlKk", "4:00", "2019-12-08"],
      ["Aretha Franklin", "I Say a Little Prayer", "scngEjdKhb4", "3:33", "2015-02-14"],
      ["Al Green", "Let's Stay Together", "XXx6RDzR6eM", "3:20", "2018-04-29"],
    ]),
    ...filed(FRENCH_TOUCH, [
      ["Daft Punk", "Around the World", "K0HSD_i2DvA", "4:02", "2009-07-18", { played: [7, 29] }],
      ["Daft Punk", "Something About Us", "sOS9aOIXPEk", "3:49", "2021-02-22", { played: [2, 11, 23] }],
    ]),
    ...filed(DOWNTEMPO, [
      ["Air", "La femme d'argent", "YUX8fUrKRNU", "7:07", "2012-05-20", { also: FRENCH_TOUCH }],
      ["Bonobo", "Kerala", "S0Q4gqBUs7c", "4:04", "2017-10-07", { played: [13] }],
      ["Tycho", "Awake", "VZBrZV3nHAA", "4:44", "2015-06-21"],
      ["Moby", "Porcelain", "13EifDb4GYs", "3:10", "2010-11-13", { played: [65] }],
    ]),
    ...filed(SYNTHWAVE, [
      ["Kavinsky", "Nightcall", "46qo_V1zcOM", "4:21", "2012-01-08", { played: [10, 31] }],
      ["M83", "Midnight City", "dX3k_QDnzHE", "4:04", "2011-12-18", { played: [4] }],
    ]),
    ...filed(CLASSIC_ROCK, [
      ["Queen", "Bohemian Rhapsody", "fJ9rUzIMcZQ", "6:00", "2009-02-21", { played: [27] }],
      ["Fleetwood Mac", "Dreams", "Y3ywicffOj4", "4:24", "2020-10-10", { played: [5, 12] }],
      ["David Bowie", "Life on Mars?", "AZKcl4-tcuo", "4:10", "2016-01-11", { played: [42] }],
    ]),
    ...filed(INDIE, [
      ["Radiohead", "Everything in Its Right Place", "NUnXxh5U25Y", "4:12", "2014-03-09", { played: [8, 36] }],
      ["Tame Impala", "The Less I Know the Better", "sBzrzS1Ag_g", "5:43", "2022-04-16", { played: [1] }],
      ["Beirut", "Nantes", "dPRYEZx01qU", "3:51", "2013-09-01"],
      ["Arcade Fire", "Wake Up", "sJRPPUr1yic", "5:34", "2010-08-07"],
    ]),
    ...filed(FILM, [
      ["Ryuichi Sakamoto", "Merry Christmas Mr. Lawrence", "1OZDaRhHHyM", "4:49", "2023-04-02", { also: TO_LEARN, played: [2, 6, 14] }],
      ["Hans Zimmer", "Time", "c56t7upa8Bk", "4:36", "2018-02-03"],
      ["Joe Hisaishi", "One Summer's Day", "TK1Ij_-mank", "4:06", "2021-07-31", { also: TO_LEARN, played: [9] }],
      ["Ennio Morricone", "The Ecstasy of Gold", "cCEwUFtjAr4", "3:24", "2020-07-06"],
      ["Justin Hurwitz", "Mia & Sebastian's Theme", "Wk7RrtEGDyo", "1:37", "2024-02-10", { played: [18] }],
    ]),
    // Saved lately, not filed yet. The first two name an artist the library
    // knows, which the Inbox suggests; the third names one it does not.
    unfiled("Radiohead - No Surprises", "u5CVsCnxyXg", "3:48", "2026-12-20"),
    unfiled("Joe Hisaishi - Merry-Go-Round of Life (from Howl’s Moving Castle)", "f7SS57LFPco", "5:12", "2026-12-23"),
    unfiled("Cannonball Adderley - Waltz For Debby", "buP-737sIQY", "5:18", "2026-12-26"),
  ],
};
