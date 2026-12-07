#!/usr/bin/env bash
set -euo pipefail

static_bytes=$(du -sb .next/static | cut -f1)
standalone_bytes=$(du -sb .next/standalone | cut -f1)

echo '## Frontend bundle sizes'
echo
echo '| Path | Size |'
echo '|------|------|'
find .next/static -type f -printf '%s\t%P\n' \
  | sort -rn \
  | awk -F '\t' 'NR <= 20 { printf "| %s | %.1f KB |\n", $2, $1/1024 }'

echo
echo '### Totals'
echo
awk -v static="$static_bytes" -v standalone="$standalone_bytes" 'BEGIN {
  printf "- .next/static: **%.1f MB**\n", int(static * 10 / 1048576) / 10
  printf "- .next/standalone: **%.1f MB**\n", int(standalone * 10 / 1048576) / 10
}'
