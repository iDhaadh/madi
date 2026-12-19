#!/usr/bin/env bash
# Nightly backup of the Madi database and uploads. Keeps 14 days.
set -euo pipefail
DATA=/var/lib/madi
OUT=/var/backups/madi
STAMP=$(date +%F)
mkdir -p "$OUT"
sqlite3 "$DATA/madi.db" ".backup '$OUT/madi-$STAMP.db'"
tar -czf "$OUT/uploads-$STAMP.tar.gz" -C "$DATA" uploads
find "$OUT" -type f -mtime +14 -delete
