"""The speech host's memory bound: MLX's buffer cache capped at
BUFFER_CACHE_BYTES.

MLX keeps every Metal buffer an array frees in its own cache, for the next
allocation of that size, and by default lets that cache grow to the memory
limit (1.5x the GPU's recommended working set: 60.8 GB on a 64 GB Mac).
Parakeet encodes a window of a different length every 300 ms step, so freed
sizes rarely match and the cache only grows. Measured 2026-12-20 (one
Parakeet stream, 22 s turns: speech, 5 s of silence, a settle): the live
arrays stay at 1.2 GB (peak 2.2 GB) while the cache reached 5.3 GB after the
first turn and 8.25 GB after 3 min of audio. A voice-mode host on a worktree
reached 10.3 GB of physical footprint in 18 min (10 GB of it Metal buffers),
which is what squeezed main on 2026-12-20 13:16-13:30 (task-1797773143-ytvy0p).
Nothing leaked: `mx.clear_cache()` returned it all.

What the cap costs, same stream, Parakeet step time (feed of 300 ms of audio),
host load 19-37:

| cache limit | cache held | step p50 | p95 |
| --- | --- | --- | --- |
| default (60.8 GB) | 7.1 GB | 100 ms | 451 ms |
| 0 | 0 | 301 ms | 1572 ms |
| 256 MB | 0.25 GB | 98 ms | 147 ms |
| 1 GB | 0.97 GB | 80 ms | 177 ms |

512 MB sits between the two; measured on the real server (6 selftest
sessions in a row), the host's footprint stayed at 1.87-1.91 GB, against
6.8 GB after ONE session uncapped.

Phonon (12 sentences) holds 0.1 GB live and 0.2 GB cached with or without a
512 MB cap, frame p50 7-8 ms either way. So a cache of a few hundred MB keeps
every reuse that matters; none at all re-allocates every buffer and triples
the step.
"""

import mlx.core as mx

#: Freed Metal buffers MLX may keep for reuse, process-wide (every engine).
BUFFER_CACHE_BYTES = 512 * 2**20


def bound_buffer_cache() -> str:
    """Caps MLX's buffer cache; answers what was set, for the start log."""
    mx.set_cache_limit(BUFFER_CACHE_BYTES)
    return f"buffer cache {BUFFER_CACHE_BYTES // 2**20} MB"
