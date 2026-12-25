#!/usr/bin/env bash
# Runs every minute from julequiz-update.timer: fetches a new version, waits while a game is being
# played, and goes back to the previous version if the new one does not start.
set -euo pipefail
cd "$(dirname "$0")"
image=ghcr.io/andreasarnholm/julequiz:latest

docker compose pull --quiet
new=$(docker image inspect --format '{{.Id}}' "$image")
container=$(docker compose ps --quiet julequiz)
old=$([ -n "$container" ] && docker inspect --format '{{.Image}}' "$container" || true)

[ "$new" = "$old" ] && exit 0
[ "$new" = "$(cat .failed 2>/dev/null || true)" ] && exit 0
if [ -n "$container" ] && docker compose exec -T julequiz \
  node -e "fetch('http://127.0.0.1:3000/healthz').then(r => r.json()).then(d => process.exit(d.busy ? 0 : 1), () => process.exit(1))"; then
  echo "A game is being played. The new version waits."
  exit 0
fi

echo "Updating to $new"
if docker compose up --detach --wait --wait-timeout 60; then
  rm -f .failed
  docker image prune --force >/dev/null
  echo "Updated."
  exit 0
fi

echo "The new version did not start:" >&2
docker compose logs --tail 20 >&2 || true
echo "$new" > .failed
if [ -n "$old" ]; then
  docker tag "$old" "$image"
  docker compose up --detach --wait --wait-timeout 60
  echo "Went back to the previous version." >&2
fi
exit 1
