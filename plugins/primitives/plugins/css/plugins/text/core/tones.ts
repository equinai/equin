/**
 * The foreground tones a `<Text tone>` picks, each with the class that draws
 * it. `default` inherits the surface. The palette's role steps around body
 * text: `strong` above it (default = body text), `subtle` between it and
 * muted (default = muted).
 */
export const TEXT_TONE_CLASS = {
  default: "",
  strong: "text-strong-foreground",
  subtle: "text-subtle-foreground",
  muted: "text-muted-foreground",
  faint: "text-faint-foreground",
  primary: "text-primary-text",
  destructive: "text-destructive",
} as const;
