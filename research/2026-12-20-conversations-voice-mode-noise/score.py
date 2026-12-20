"""Scores a run of e2e/turn-end-wav.ts over the noise corpus: per file, the
turns sent from sound alone (noise-*, loud-*), and per sentence under a
sound (speech-*) whether it was sent once, whole, and how long after its end.
Usage: python3 score.py <results dir>"""
import json, re, sys
from pathlib import Path
d = Path(sys.argv[1]); noise_turns = {}; rows = []
for log in sorted(d.glob("*.log")):
    text = log.read_text(); name = log.name.removesuffix(".wav.log")
    if name.startswith(("noise-", "loud-")):
        noise_turns[name] = re.findall(r"^sent at .*?: (.*)$", text, re.M)
    for m in re.finditer(r"^TURN-END (.*)$", text, re.M):
        c = json.loads(m.group(1)); c["file"] = name; rows.append(c)
print("sound alone → turns sent")
for k, v in noise_turns.items(): print(f"  {k:16} {len(v)} {v if v else ''}")
print(f"  total {sum(len(v) for v in noise_turns.values())}")
def norm(s): return re.sub(r"[^\w' ]", "", s.lower()).split()
ok = lost = clipped = extra = 0
print("speech under a sound")
for c in rows:
    want = norm(c["text"]); got = norm(" ".join(c["sent"]))
    status = "lost" if not c["sent"] else ("ok" if got == want else "differs")
    if c["turns"] > 1 or c["cut"]: status += " (split)"
    ok += status == "ok"; lost += status.startswith("lost"); clipped += status.startswith("differs")
    print(f"  {c['file']:16} {status:16} end→sent {c['endToSentMs']} ms  {c['sent']}")
print(f"  ok {ok}/{len(rows)}, lost {lost}, words differ {clipped}")
