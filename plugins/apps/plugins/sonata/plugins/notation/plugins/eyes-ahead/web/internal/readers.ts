/** How far ahead readers look, in notes: the stops named under the slider. */
export const READERS = [
  { ahead: 2, label: "Amateur" },
  { ahead: 4, label: "Pro" },
  { ahead: 7, label: "Expert" },
] as const;

/** What the aid is for, read from the button beside its name. */
export const EYES_AHEAD_WHY =
  "How far a pianist's eyes run ahead of the hands is steady in notes, not beats: about 2 notes for amateurs, 4 for professionals, 7 for strong sight-readers. Hiding that many forces you to read past them.";
