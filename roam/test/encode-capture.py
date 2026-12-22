#!/usr/bin/env python3
"""Encode recorded Chromium PNGs at native capture resolution, preserving elapsed time."""
import hashlib
import pathlib
import subprocess
import sys
import tempfile

source, output = map(pathlib.Path, sys.argv[1:])
frames = sorted(source.glob("[0-9]*.png"))
if not frames:
    raise SystemExit("No recorded frames")
unique = []
for path in frames:
    digest = hashlib.sha256(path.read_bytes()).digest()
    if not unique or unique[-1][2] != digest:
        unique.append((path.resolve(), int(path.stem), digest))
with tempfile.TemporaryDirectory() as tmp:
    manifest = pathlib.Path(tmp, "frames.txt")
    lines = ["ffconcat version 1.0"]
    for i, (path, at, _) in enumerate(unique):
        end = unique[i + 1][1] if i + 1 < len(unique) else int(frames[-1].stem) + 100
        duration = min(1.5, max(.04, (end - at) / 1000))
        escaped = str(path).replace("'", "'\\''")
        lines.extend([f"file '{escaped}'", f"duration {duration:.3f}"])
    lines.append(lines[-2])
    manifest.write_text("\n".join(lines) + "\n")
    subprocess.run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-y",
                    "-f", "concat", "-safe", "0", "-i", str(manifest),
                    "-filter_complex", "[0:v]split[a][b];[a]palettegen[p];[b][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle",
                    "-fps_mode", "vfr", "-loop", "0", str(output)], check=True)
