// The download service of public GitHub repositories' files (release assets,
// a pinned commit's raw files), shared by every download from GitHub. Web-safe
// data (a catalogue entry), so the barrel listing it loads no deps engine.
export { githubDownloadsService } from "./internal/github-service";
