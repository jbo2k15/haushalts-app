#!/bin/bash
# Vergleicht die echten Kalender (Abfall, Dienstplan) in der laufenden und einer
# neuen Version von node-ical, bevor diese eingespielt wird. Auf dem Server
# aufrufen, dort liegen die Adressen der Kalender.
#
#   cd /opt/haushalts-app
#   bash scripts/kalender-vergleich.sh 0.28.0
#
# Liegt das Skript erst auf einem Zweig, dessen Namen als zweite Angabe:
#
#   git fetch origin
#   git show origin/<zweig>:scripts/kalender-vergleich.sh | bash -s -- 0.28.0 origin/<zweig>
#
# Ändert nichts an App und Datenbank: Die neue Version liegt nur in /tmp des
# Backend-Containers und wird am Ende gelöscht. Installiert wird sie außerhalb
# des Containers, weil es dort kein npm gibt, und ohne Installationsskripte.
# Der Dienstplan wird dabei einmal zusätzlich abgerufen.
set -euo pipefail

VERSION="${1:-}"
REF="${2:-}"
if ! [[ "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
  echo "Aufruf: bash scripts/kalender-vergleich.sh <version, z. B. 0.28.0> [git-stand]" >&2
  exit 2
fi

SCRIPT=backend/scripts/node-ical-vergleich.mjs
TMP="$(mktemp -d)"
# </dev/null: Beim Aufruf über "git show … | bash" liest sonst der Befehl im
# Container den Rest dieses Skripts als seine Eingabe.
cleanup() {
  rm -rf "$TMP"
  docker compose exec -T backend rm -rf /tmp/ical-new /tmp/vergleich.mjs </dev/null || true
}
trap cleanup EXIT

# Stichtag: Mitgezogene Pakete, die jünger als drei Tage sind, bleiben draußen.
# Liegt das Einspielen länger zurück, kann hier trotzdem eine neuere Version
# stehen als in der package-lock.json; die Ausgabe nennt deshalb beide.
BEFORE="$(date -u -d '3 days ago' +%Y-%m-%dT%H:%M:%SZ)"
npm install --prefix "$TMP" --before "$BEFORE" --ignore-scripts --no-audit --no-fund --loglevel=error "node-ical@$VERSION" </dev/null >/dev/null
docker compose exec -T backend mkdir -p /tmp/ical-new </dev/null
tar -C "$TMP" -cf - node_modules | docker compose exec -T backend tar -C /tmp/ical-new -xf -
if [ -n "$REF" ]; then git show "$REF:$SCRIPT"; else cat "$SCRIPT"; fi |
  docker compose exec -T backend sh -c 'cat > /tmp/vergleich.mjs'
docker compose exec -T backend node /tmp/vergleich.mjs </dev/null
