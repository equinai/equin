/** A gallery app the homepage's live demo carries. */
export interface AppDemoPlace {
  /**
   * The app's home — its base path (`/sonata`): the card's "Try it live"
   * opens the demo page there (`/about/demo/at/<home>`), where a
   * visitor starts using it. Text, not the app's descriptor: importing an
   * app's shell would pull it into the website composition's bundle.
   */
  readonly home: string;
  /**
   * The staged frame the card's picture is taken at — an app-rooted location
   * inside the demo (`/sonata/song/<id>;bar=12`), photographed by the
   * website's `e2e/app-screenshots.ts`. Never where the card opens: a frame
   * picked for a picture is not where someone trying the app begins.
   */
  readonly shot: string;
}

/**
 * Every gallery app the homepage's live demo carries
 * (`website/demos/workspace`), keyed by the catalog's app id.
 *
 * Every `shot` lies under its `home`. The ids in `shot` are the demo's seeded ones (its story, `story/core`),
 * written as text because the site never bundles the story. A frame worth
 * publishing is a real use of the app — a song in the piano roll, a page with
 * every block — not its empty landing.
 */
export const APP_DEMO_PLACES: Readonly<Record<string, AppDemoPlace>> = {
  // The practice-timer agent, waiting for review.
  agents: { home: "/agents", shot: "/agents/c/conv-1760000000-demo02" },
  prototypes: { home: "/prototypes", shot: "/prototypes" },
  // "Block tour": one of every block.
  pages: { home: "/pages", shot: "/pages/page/block-1760000000-demo30" },
  // Chopin's Nocturne Op. 48 No. 1 in the piano roll, a few bars in.
  sonata: {
    home: "/sonata",
    shot: "/sonata/song/song-1792900000-demo04;bar=12",
  },
  // Demo's home folder, a note previewed beside it.
  files: {
    home: "/files",
    shot: "/files/browse/~;fs=browser/preview/This%20week.md;fs=browser",
  },
  maps: { home: "/places", shot: "/places" },
  // The concert hall's newsletter open beside Demo's Inbox: an HTML body
  // with its inline picture, the Lisbon and Tokyo labels in the list.
  mail: { home: "/mail", shot: "/mail/thread/thread-0000000000000d01" },
  // Demo's gallery: the Lisbon posters, the piano at the window, the Paris
  // café compared across two models, the recipes agent's photos.
  images: { home: "/images", shot: "/images" },
  // The two ways to use equin as a whole surface. The desktop is shot with
  // Sonata's window open on the nocturne (two more windows join it in the
  // screenshot script's setup); the island at its home, Start pressed by the
  // same setup, the buildings around the square in view.
  desktop: {
    home: "/desktop",
    shot: "/desktop/sonata/song/song-1792900000-demo04;bar=12",
  },
  isle: { home: "/isle", shot: "/isle" },
  // The stage, a key pressed by the screenshot script's setup (it shows
  // nothing until used).
  party: { home: "/keyboard-party", shot: "/keyboard-party" },
  // Demo's decks: Toki Pona a few rounds in, Portuguese for the Lisbon trip,
  // World flags (a real flag per country).
  flashcards: { home: "/flashcards", shot: "/flashcards" },
  // Listen, Jukebox's home: the genres' stations and the first shelf.
  jukebox: { home: "/jukebox", shot: "/jukebox" },
};
