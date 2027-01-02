// The words printed in scores. Only what is listed here is explained: a word
// that is not says nothing, rather than a guess.

/**
 * The word in full, its other spellings and abbreviations after bars, and what
 * it asks for. Accents, capitals and full stops do not count when matching, but
 * a spelling listed with a full stop is the word only when printed with one.
 */
const GLOSSARY: readonly (readonly [words: string, means: string])[] = [
  // How fast.
  ["grave", "Very slow and solemn."],
  ["largo", "Very slow and broad."],
  ["larghetto", "Slow, a little less so than largo."],
  ["lento|lent|langsam", "Slow."],
  ["lentement", "Slowly."],
  ["adagio", "Slow and calm."],
  ["adagietto", "Rather slow, a little faster than adagio."],
  ["andante", "At a walking pace: calm, but moving along."],
  [
    "andantino",
    "Close to a walking pace, usually a little faster than andante.",
  ],
  ["moderato|modéré|mässig|massig", "At a moderate speed."],
  ["allegretto", "Fairly fast and light, slower than allegro."],
  ["allegro", "Fast and lively."],
  ["allegro moderato", "Fairly fast, a little less so than allegro."],
  ["vivace", "Lively and fast."],
  ["vivo|vif", "Lively, brisk."],
  ["presto", "Very fast."],
  ["prestissimo", "As fast as possible."],
  ["tempo", "The speed of the music."],
  [
    "tempo primo|tempo i|a tempo i|a tempo primo|tempo 1|1er mouvement|1er mouvt",
    "Go back to the speed of the beginning.",
  ],
  [
    "a tempo|au mouvement|au mouvt",
    "Go back to the normal speed, after slowing down or speeding up.",
  ],
  [
    "l'istesso tempo|lo stesso tempo|listesso tempo",
    "Keep the same speed, even if the notes look different.",
  ],
  ["tempo giusto", "At a strict, steady speed."],
  ["tempo di valse|tempo di valzer", "At the speed of a waltz."],
  ["tempo di minuetto|tempo di menuetto", "At the speed of a minuet."],
  ["alla marcia", "Like a march."],
  ["alla breve", "Count in half notes, two to a bar."],
  ["senza tempo", "Without a steady beat: take the time you need."],
  ["senza misura", "Without a steady beat or bars: play freely."],
  ["moto", "Movement."],
  ["con moto", "With movement: keep it flowing forward."],
  ["poco moto", "With a little movement: do not let it drag."],
  ["mosso", "Moving, lively."],
  ["più mosso", "Faster."],
  ["poco più mosso|un poco più mosso", "A little faster."],
  ["meno mosso", "Slower."],
  ["poco meno mosso|un poco meno mosso", "A little slower."],
  ["poco mosso|un poco mosso", "With a little movement."],
  // Getting slower or faster.
  ["ritardando|ritard|ritar", "Slow down little by little."],
  [
    "rit",
    "Slow down. Short for ritardando (little by little) or ritenuto (at once).",
  ],
  ["ritenuto|riten|retenu", "Hold the speed back at once."],
  ["rallentando|rallent|rall", "Slow down little by little."],
  ["allargando|allarg", "Get slower and broader, often louder too."],
  ["slargando", "Get slower and broader."],
  ["calando", "Get softer, and usually slower."],
  ["morendo|en mourant", "Dying away: softer and slower until almost nothing."],
  ["smorzando|smorz", "Fade away: softer, and often slower."],
  ["perdendosi|perdendo", "Lose yourself: fade to nothing."],
  ["accelerando|accel", "Speed up little by little."],
  ["stringendo|string.", "Press forward: faster and more intense."],
  ["stretto", "Press forward: faster and tighter."],
  ["affrettando|affrett", "Hurry."],
  ["en animant", "Getting livelier and faster."],
  ["animando", "Getting livelier."],
  ["cédez|cedez", "Give way: slow down a little."],
  ["serrez|en serrant", "Press forward, faster."],
  ["en dehors", "Bring this part out above the rest."],
  [
    "rubato|tempo rubato",
    "Stretch and squeeze the time freely, for expression.",
  ],
  ["ad libitum|ad lib", "As you like: play it freely."],
  ["a piacere", "As you like: take your own time."],
  ["senza rallentare|sans ralentir", "Without slowing down."],
  // How loud.
  ["crescendo|cresc", "Get louder little by little."],
  ["decrescendo|decresc|decres", "Get softer little by little."],
  ["diminuendo|dimin|dim", "Get softer little by little."],
  ["pianissimo", "Very soft."],
  ["forte", "Loud."],
  ["fortissimo", "Very loud."],
  ["mezzo forte", "Medium loud."],
  ["mezzo piano", "Medium soft."],
  [
    "rinforzando|rinforz|rinf",
    "Suddenly stronger, on a note or a short group.",
  ],
  ["sforzando|sforzato|sforz", "A sudden strong accent."],
  ["sotto voce", "In an undertone: very quietly, as if whispered."],
  ["mezza voce", "At half voice: quiet and held back."],
  ["a mezza voce", "At half voice: quiet and held back."],
  // The touch.
  ["legato|leg|lié", "Connect the notes smoothly, with no gap between them."],
  ["legatissimo", "As connected as possible."],
  ["non legato", "Slightly separate the notes."],
  ["staccato|stacc", "Short, separated notes: let go of each key at once."],
  ["staccatissimo", "As short as possible."],
  ["tenuto|ten.", "Hold the note for its full length."],
  ["sostenuto|sost", "Sustained: hold the notes well, without hurrying."],
  ["marcato|marc|marqué", "Mark each note: clear and accented."],
  ["ben marcato", "Well marked: bring these notes out clearly."],
  ["pesante", "Heavy, weighty."],
  [
    "portato|portamento",
    "Between legato and staccato: gently separate each note.",
  ],
  ["leggiero|leggero|legg|léger|légèrement", "Lightly."],
  ["leggierissimo", "Very lightly."],
  ["martellato|martellé", "Hammered: strong, short strokes."],
  [
    "arpeggio|arpeggiato|arpegg",
    "Roll the chord: its notes one after the other.",
  ],
  [
    "glissando|gliss",
    "Slide quickly over the keys from one note to the other.",
  ],
  [
    "tremolo|trem",
    "Repeat the note, or alternate two notes, as fast as you can.",
  ],
  ["trillo|trill", "Alternate quickly with the note just above."],
  // The pedals.
  [
    "con pedale|con ped|col pedale|avec pédale|avec la pédale",
    "Use the sustain pedal (the right one), changing it as the harmony changes.",
  ],
  [
    "pedale|pedal|pédale|ped",
    "Press the sustain pedal (the right one): the notes keep sounding after you let go of the keys.",
  ],
  ["senza pedale|senza ped|sans pédale", "Without the sustain pedal."],
  ["una corda|uc", "Press the left pedal, for a softer, veiled sound."],
  ["tre corde|tc", "Let go of the left pedal."],
  ["tutte le corde", "Let go of the left pedal."],
  [
    "con sordina|con sordino|con sordini|con sord",
    "Muted: on the piano, usually with the left (soft) pedal.",
  ],
  [
    "senza sordina|senza sordino|senza sordini|senza sord",
    "Without mutes. In Beethoven's time: with the sustain pedal (the right one) down. In later music: let go of the left (soft) pedal.",
  ],
  [
    "sostenuto pedal|sost pedal|sost ped|pedale sostenuto",
    "Press the middle pedal: only the notes held at that moment keep sounding.",
  ],
  // The character.
  ["agitato", "Restless, agitated."],
  ["animato|animé", "Lively, animated."],
  ["appassionato", "With passion."],
  ["brillante", "Sparkling, showy."],
  ["calmato", "Calmed: quieter and more peaceful."],
  ["calmo|calme", "Calm."],
  ["cantabile|cantando", "Singing: make the melody sing."],
  ["capriccioso", "Playful, free."],
  ["con anima", "With soul, with feeling."],
  ["con brio", "With energy and spirit."],
  ["con espressione|con espress", "With expression."],
  ["con forza", "With force."],
  ["con fuoco", "With fire: fast and passionate."],
  ["con grazia", "With grace."],
  ["con spirito", "With spirit."],
  ["con dolore", "With sorrow."],
  ["delicato", "Delicately."],
  ["dolce|doux", "Sweetly and softly."],
  ["dolcissimo|dolciss|très doux", "Very sweetly and softly."],
  ["dolente", "Sorrowful."],
  ["doloroso|douloureux", "Sorrowful, full of pain."],
  ["energico", "With energy."],
  [
    "espressivo|espress|espr|expressivo|expressif",
    "With expression: shape the melody with feeling.",
  ],
  ["giocoso", "Playful, merry."],
  ["grandioso", "Grand, majestic."],
  ["grazioso", "Graceful."],
  ["lacrimoso|lagrimoso", "Tearful."],
  ["lamentoso", "Like a lament, mournful."],
  ["maestoso", "Majestic, stately."],
  ["mesto|triste", "Sad."],
  ["misterioso", "Mysterious."],
  ["risoluto", "Firm, determined."],
  ["scherzando|scherzoso", "Playful, joking."],
  ["semplice|simplement", "Simply, without showing off."],
  ["spiritoso", "With spirit."],
  ["teneramente|tendrement", "Tenderly."],
  ["tranquillo|tranquille", "Calm, peaceful."],
  ["vigoroso", "With vigour."],
  // How much, how long.
  ["poco|un poco|peu|un peu", "A little."],
  ["poco a poco|peu à peu", "Little by little."],
  ["molto|très|sehr", "Very, much."],
  ["di molto", "Very, a lot."],
  ["assai", "Very."],
  ["più|plus", "More."],
  ["meno|moins", "Less."],
  ["mezzo", "Half, medium."],
  ["quasi", "Almost, as if."],
  ["non troppo|ma non troppo", "But not too much."],
  ["non tanto|ma non tanto", "But not so much."],
  ["sempre|toujours", "Always: keep playing this way until told otherwise."],
  ["simile|sim", "In the same way: go on as in the bars before."],
  ["subito|sub", "At once, suddenly."],
  ["ancora", "Again, or still."],
  ["al fine", "To the end."],
  ["jusqu'à la fin", "Until the end."],
  ["ben|bene", "Well, clearly."],
  ["tanto", "So much."],
  // Hands and parts.
  ["mano sinistra|ms", "Play this with the left hand."],
  ["main gauche|mg", "Play this with the left hand."],
  ["left hand|lh", "Play this with the left hand."],
  ["mano destra|md", "Play this with the right hand."],
  ["main droite", "Play this with the right hand."],
  ["right hand|rh", "Play this with the right hand."],
  ["il tema", "The theme: the main melody."],
  ["tema", "The theme: the main melody."],
  ["melodia|il canto|canto", "The melody."],
  [
    "marcato il tema|ben marcato il tema",
    "Bring the theme out clearly above the rest.",
  ],
  [
    "marcato il canto|ben marcato il canto|marcata la melodia",
    "Bring the melody out clearly above the rest.",
  ],
  ["ossia", "Another way to play this passage: choose one."],
  ["solo", "This part is alone, or leads."],
  ["tutti", "Everyone plays."],
  // Finding the way.
  ["da capo|dc", "Go back to the beginning."],
  [
    "da capo al fine|dc al fine",
    "Go back to the beginning, and stop at the word Fine.",
  ],
  [
    "da capo al coda|dc al coda",
    "Go back to the beginning, play up to the coda sign (a crossed circle), then jump to the coda.",
  ],
  ["dal segno|ds", "Go back to the segno sign (a slashed S)."],
  [
    "dal segno al fine|ds al fine",
    "Go back to the segno sign (a slashed S), and stop at the word Fine.",
  ],
  [
    "dal segno al coda|ds al coda",
    "Go back to the segno sign (a slashed S), play up to the coda sign (a crossed circle), then jump to the coda.",
  ],
  ["fine", "The end: stop here after going back."],
  ["to coda|al coda", "Jump to the coda, once you have gone back."],
  ["coda", "The ending section: jump here when told to."],
  ["attacca", "Go on to the next piece without a pause."],
  ["senza repetizione|senza replica", "Without the repeats."],
  ["general pause|gp", "Everyone is silent."],
  ["volti subito|vs", "Turn the page quickly."],
  // Names of things the sheet shows.
  [
    "accidentals|accidental",
    "The signs that change a note: sharps (♯) raise it by one key, flats (♭) lower it, naturals (♮) cancel them. They last until the end of the bar.",
  ],
  [
    "articulation|articulations",
    "How each note is struck and let go: short, held, accented.",
  ],
  [
    "ornaments|ornament",
    "Small decorations around a note: trills, turns, mordents.",
  ],
  [
    "grace notes|grace note",
    "Small quick notes played just before the main one, without a place in the count.",
  ],
  ["dynamics", "How loud or soft to play."],
];

/** Words in the longest entry. */
const LONGEST = 5;

const normal = (word: string): string =>
  word
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[’`]/g, "'")
    .replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "")
    .replaceAll(".", "");

interface Entry {
  /** Another word without its full stop: "string.", "ten.". */
  readonly stopped: boolean;
  readonly full: string;
  readonly means: string;
}
const ENTRIES = new Map<string, Entry>();
for (const [words, means] of GLOSSARY) {
  const spellings = words.split("|");
  for (const s of spellings)
    ENTRIES.set(s.split(" ").map(normal).join(" "), {
      stopped: s.endsWith("."),
      full: spellings[0]!,
      means,
    });
}

/** Words that only join others, and turn none round. */
const JOINING = new Set(
  "a ad al alla and avec but con e ed et il la le ma mais mit und with".split(
    " ",
  ),
);

/** One word, or a few that go together, and what it asks for. */
export interface Term {
  /** As printed. */
  readonly printed: string;
  /** The word in full, when what is printed is short for it. */
  readonly full: string | null;
  readonly means: string;
}

/**
 * The terms of a text that have a known meaning, the longest first taken, up to
 * the first word that has none: it may turn the next round ("no rit.").
 */
export function termsOf(text: string): readonly Term[] {
  // "dim.molto" is two words, "D.S." one.
  const words = text
    .replace(/(\p{L}{2,}\.)(?=\p{L})/gu, "$1 ")
    .split(/[\s\u00a0]+/u)
    .filter((w) => normal(w) !== "");
  const terms: Term[] = [];
  for (let i = 0; i < words.length;) {
    let taken = 0;
    for (let n = Math.min(LONGEST, words.length - i); n > 0; n--) {
      const some = words.slice(i, i + n);
      const key = some.map(normal).join(" ");
      const entry = ENTRIES.get(key);
      if (entry === undefined || (entry.stopped && !some.at(-1)!.includes(".")))
        continue;
      terms.push({
        printed: some.join(" ").replace(/^[("]+|[)",;:]+$/g, ""),
        full: isShort(some, entry.full) ? entry.full : null,
        means: entry.means,
      });
      taken = n;
      break;
    }
    if (taken === 0 && !JOINING.has(normal(words[i]!))) break;
    i += taken || 1;
  }
  return terms;
}

/** Printed as an abbreviation of `full`, not as its twin in another language. */
function isShort(printed: readonly string[], full: string): boolean {
  const letters = (words: readonly string[]) => words.map(normal).join("");
  const [own, whole] = [letters(printed), letters(full.split(" "))];
  if (own.length >= whole.length || !printed.some((w) => w.includes(".")))
    return false;
  let at = 0;
  for (const c of whole) if (c === own[at]) at++;
  return at === own.length;
}
