# Shelf on a Raspberry Pi

Imports your Crunchyroll watch history into Shelf every 3 hours, whether or not your computer is on.
Progress only goes up, finished seasons are marked completed, and shows you watch that are not in Shelf yet
are added (found on MyAnimeList). It writes to `shelf.json` in your private repo, so Shelf on every device
picks it up at its next sync. Shelf's **Settings → Crunchyroll** shows when the Pi last checked, or what is wrong.

## What you need

- A Raspberry Pi with Raspberry Pi OS (Bookworm or later), on the internet. Any Pi 3, 4, 5 or Zero 2 W is enough.
- A GitHub token: github.com/settings/personal-access-tokens/new → name it `Shelf Pi` → Only select
  repositories → `manga-tracker-` → Permissions → Contents → **Read and write**.
- Your Crunchyroll `etp_rt` cookie: in Chrome on crunchyroll.com (signed in) press F12 → Application →
  Cookies → `https://www.crunchyroll.com` → `etp_rt` → copy the Value.

## Install (and update)

On the Pi, in a terminal (or over SSH):

    curl -fsSL https://gabe8540.github.io/shelf/pi/install.sh | bash

It asks for the repo, token and cookie once (typing is hidden), runs a first import, and adds a timer.
Run the same line again to update; your settings are kept. `bash install.sh --reconfigure` asks again.

## Checking on it

    tail -n 30 ~/shelf-pi/shelf-pi.log     # recent runs
    node ~/shelf-pi/shelf-pi.js --status   # the last run
    node ~/shelf-pi/shelf-pi.js --preview  # what it would change, changing nothing

## If it stops

- **"Crunchyroll did not accept the sign-in cookie"**: the cookie expired. Copy a fresh `etp_rt` and run
  the installer with `--reconfigure`.
- **"Crunchyroll blocked the request (403)"**: Crunchyroll's site protection turned the Pi away. It tries again
  at the next run; if it keeps happening, the import from Chrome (Settings → Crunchyroll) still works.
- **GitHub errors**: the token expired or lost access. Make a new one and run with `--reconfigure`.

Your token and cookie stay on the Pi in `~/shelf-pi/config.json` (readable only by you). The program itself has
no personal data; it is served from the public Shelf site.
