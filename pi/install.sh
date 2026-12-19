#!/usr/bin/env bash
# Shelf on a Raspberry Pi: install or update.   curl -fsSL https://gabe8540.github.io/shelf/pi/install.sh | bash
# Re-run it any time to update; it keeps your settings. Add --reconfigure to enter them again.
set -euo pipefail
DIR="$HOME/shelf-pi"
BASE="${SHELF_BASE:-https://gabe8540.github.io/shelf}"
say() { printf '\n\033[1m%s\033[0m\n' "$*"; }

# 1. Node.js 18 or newer
need_node=1
if command -v node >/dev/null 2>&1; then
  major=$(node -p 'process.versions.node.split(".")[0]')
  [ "$major" -ge 18 ] && need_node=0
fi
if [ "$need_node" = 1 ]; then
  say "Installing Node.js (needs your password once)..."
  sudo apt-get update -qq && sudo apt-get install -y -qq nodejs
  major=$(node -p 'process.versions.node.split(".")[0]')
  if [ "$major" -lt 18 ]; then echo "Node.js $major is too old; Shelf needs 18 or newer. Update Raspberry Pi OS (Bookworm or later) and run this again."; exit 1; fi
fi

# 2. The program (app code only; your list stays in your private repo)
say "Downloading Shelf for the Pi..."
mkdir -p "$DIR/lib"
for f in shelf-pi.js cr.js shelf.js net.js; do curl -fsSL "$BASE/pi/$f" -o "$DIR/$f"; done
for f in core.js gh.js; do curl -fsSL "$BASE/lib/$f" -o "$DIR/lib/$f"; done

# 3. Settings, asked once (typed answers are not shown on screen)
if [ ! -f "$DIR/config.json" ] || [ "${1:-}" = "--reconfigure" ]; then
  say "Settings"
  exec 3</dev/tty
  read -r -u 3 -p "Shelf repo [Gabe8540/manga-tracker-]: " repo; repo=${repo:-Gabe8540/manga-tracker-}
  echo "GitHub token: a fine-grained token with Contents: Read and write on that repo only."
  read -r -s -u 3 -p "Paste it (hidden): " token; echo
  echo "Crunchyroll: in Chrome on crunchyroll.com (signed in), press F12 > Application > Cookies > www.crunchyroll.com > etp_rt, and copy its Value."
  read -r -s -u 3 -p "Paste it (hidden): " cookie; echo
  exec 3<&-
  [ -n "$token" ] && [ -n "$cookie" ] || { echo "Both the token and the cookie are needed. Run this again."; exit 1; }
  ( umask 077; REPO="$repo" TOKEN="$token" COOKIE="$cookie" node -e '
    require("fs").writeFileSync(process.argv[1], JSON.stringify({ repo: process.env.REPO, token: process.env.TOKEN, crunchyroll: process.env.COOKIE, addMissing: true }, null, 2));' "$DIR/config.json" )
  rm -f "$DIR/last-run.json" "$DIR/state.json"
fi
chmod 600 "$DIR/config.json"

# 4. A first run now, then every 3 hours
say "First import (the first one reads your whole history and can take a minute)..."
( cd "$DIR" && node shelf-pi.js ) || echo "The first run did not finish. The log above says why; see README for fixes."
NODE=$(command -v node)
LINE="23 */3 * * * cd \"$DIR\" && \"$NODE\" shelf-pi.js >> shelf-pi.log 2>&1; tail -n 1000 shelf-pi.log > .log.tmp && mv .log.tmp shelf-pi.log"
( crontab -l 2>/dev/null | grep -v 'shelf-pi.js' || true; echo "$LINE" ) | crontab -
say "Done. Shelf checks Crunchyroll every 3 hours from this Pi."
echo "  Log:        tail -n 30 $DIR/shelf-pi.log"
echo "  Last run:   node $DIR/shelf-pi.js --status"
echo "  Update:     run the same install command again"
