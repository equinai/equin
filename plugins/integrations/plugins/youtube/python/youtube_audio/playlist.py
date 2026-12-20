"""List a YouTube playlist's videos (an album is one), without opening any.

The runPython contract: ONE JSON document on stdin, ONE on stdout, anything
else (progress, warnings) on stderr.

    stdin   {"listId": "…", "limit": 200, "bunPath": "…"}
    stdout  {"kind": "read", "title", "channel", "truncated",
             "items": [{"videoId", "title", "channel", "durationSec"}…],
             "ytDlpVersion"}
          | {"kind": "unavailable", "reason", "ytDlpVersion"}

- The playlist's own page with `extract_flat`: one request per 100 entries,
  no video page is opened, nothing is downloaded. Each item carries what the
  playlist page shows: id, title, channel, length.
- At most `limit` items, in the playlist's order; `truncated` says the
  playlist holds more.
- Entries that are no video (a deleted or private one has no title to give
  and is listed as "[Deleted video]" / "[Private video]") are dropped.
- `unavailable`: YouTube itself says there is no such list to read (it does
  not exist, it is private) — an error yt-dlp expects, worded by YouTube.
- Anything that is about YouTube rather than the list fails the run (exit 1):
  a network error, a bot check, a session YouTube asks to try again later.
"""

import contextlib
import json
import re
import sys

import yt_dlp

from youtube_audio._common import StderrLogger

LIST_ID = re.compile(r"[A-Za-z0-9_-]{10,64}")
VIDEO_ID = re.compile(r"[A-Za-z0-9_-]{11}")
MAX_LIMIT = 500
GONE_TITLES = ("[Deleted video]", "[Private video]")
# What YouTube says when it refuses this session rather than the list.
REFUSED_SESSION = re.compile(
    r"not a bot|confirm you.re not|captcha|try again later|rate.limit",
    re.IGNORECASE,
)
NETWORK_ERRORS = (
    yt_dlp.networking.exceptions.TransportError,
    yt_dlp.networking.exceptions.HTTPError,
)


def read(list_id: str, limit: int, bun_path: str) -> dict:
    options = {
        "extract_flat": "in_playlist",
        "skip_download": True,
        # One more than asked: says whether the playlist holds more.
        "playlistend": limit + 1,
        "js_runtimes": {"bun": {"path": bun_path}},
        # No ~/.cache/yt-dlp: the machine's data dirs are declared, and this is not one.
        "cachedir": False,
        "logger": StderrLogger(),
        "noprogress": True,
    }
    try:
        with yt_dlp.YoutubeDL(options) as ydl:
            info = ydl.extract_info(
                f"https://www.youtube.com/playlist?list={list_id}", download=False
            )
    except yt_dlp.utils.DownloadError as err:
        cause = err.exc_info[1] if err.exc_info else None
        message = str(err)
        if REFUSED_SESSION.search(message):
            raise
        if isinstance(cause, NETWORK_ERRORS) or isinstance(
            getattr(cause, "orig_msg", None), NETWORK_ERRORS
        ):
            raise
        if isinstance(cause, yt_dlp.utils.ExtractorError) and cause.expected:
            return {"kind": "unavailable", "reason": message.removeprefix("ERROR: ")}
        raise

    items = []
    for entry in info.get("entries") or []:
        if entry is None:
            continue
        video_id = entry.get("id") or ""
        title = entry.get("title") or ""
        if not VIDEO_ID.fullmatch(video_id) or title == "" or title in GONE_TITLES:
            continue
        duration = entry.get("duration")
        items.append(
            {
                "videoId": video_id,
                "title": title,
                "channel": entry.get("channel") or entry.get("uploader") or "",
                "durationSec": float(duration) if duration else None,
            }
        )
    return {
        "kind": "read",
        "title": info.get("title") or "",
        "channel": info.get("channel") or info.get("uploader") or "",
        "truncated": len(items) > limit,
        "items": items[:limit],
    }


def main() -> None:
    request = json.load(sys.stdin)
    list_id: str = request["listId"]
    limit: int = int(request["limit"])
    bun_path: str = request["bunPath"]
    if not LIST_ID.fullmatch(list_id):
        raise ValueError(f"not a YouTube playlist id: {list_id!r}")
    if not 1 <= limit <= MAX_LIMIT:
        raise ValueError(f"limit must be within 1–{MAX_LIMIT}, got {limit}")

    # Belt and braces: whatever yt-dlp prints must not reach our stdout.
    with contextlib.redirect_stdout(sys.stderr):
        answer = read(list_id, limit, bun_path)

    json.dump({**answer, "ytDlpVersion": yt_dlp.version.__version__}, sys.stdout)


if __name__ == "__main__":
    main()
