#!/usr/bin/env bash
# Makes a take for the website from a screen recording: tools/film.sh RECORDING CROP(w:h:x:y, 16:9) START END NAME(dark|paper)
# One piece of the recording at real speed, without sound. The still is its last picture.
set -euo pipefail
cd "$(dirname "$0")/../../.." && mkdir -p website/film && out=website/film/$5
ffmpeg -v error -y -ss "$3" -to "$4" -i "$1" -an -map_metadata -1 -vf "crop=$2,fps=30,scale=1280:720:flags=lanczos,format=yuv420p" -c:v libx264 -preset veryslow -crf 22 -profile:v high -g 60 -movflags +faststart "$out.mp4"
ffmpeg -v error -y -sseof -0.2 -i "$out.mp4" -frames:v 1 -q:v 3 -update 1 "$out.jpg"
echo "end: $(ffprobe -v error -show_entries format=duration -of csv=p=0 "$out.mp4")"; ls -l "$out".*
