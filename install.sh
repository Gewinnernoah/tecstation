#!/usr/bin/env sh
set -eu

cd "$(dirname "$0")"

BUN="${BUN:-}"
if [ -z "$BUN" ]; then
  BUN="$(command -v bun 2>/dev/null || true)"
fi
if [ -z "$BUN" ] && [ -x "$HOME/.bun/bin/bun" ]; then
  BUN="$HOME/.bun/bin/bun"
fi
if [ -z "$BUN" ]; then
  echo "Bun 1.2 oder neuer wurde nicht gefunden." >&2
  echo "Bitte zuerst installieren: https://bun.sh/docs/installation" >&2
  exit 1
fi

exec "$BUN" run setup -- "$@"
