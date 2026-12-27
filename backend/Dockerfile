# Node 26 (Active LTS seit Oktober 2026). better-sqlite3 liefert seit 12.10.0
# Prebuilds für Node 26 (geprüft 2026-12-02); keine Abhängigkeit des Projekts
# hat eine Obergrenze für die Node-Version.
#
# Zwei Stufen: Die erste installiert die Abhängigkeiten und braucht dafür npm
# und Bauwerkzeuge. Die zweite ist das Image, das läuft, und enthält beides
# nicht mehr. Grund: Im laufenden Container installiert nie jemand ein Paket;
# npm brachte aber eigene Abhängigkeiten mit (tar, undici), deren Lücken Trivy
# über Wochen meldete, ohne dass ein Update der App sie hätte schließen können.
FROM node:26-alpine AS deps

# OS-Pakete auf den aktuellen Alpine-Stand heben und das gebündelte npm
# aktualisieren. Mit npm@latest gilt hier dieselbe npm-Version wie in der CI,
# damit fehlende allowScripts-Freigaben schon dort auffallen.
# hadolint DL3018 (Paketversionen pinnen) bewusst ignoriert: ein Pin würde
# genau der Absicht dieser Zeile widersprechen (immer die neuesten Patches),
# und koennte bei einem spaeteren Rebuild sogar fehlschlagen, wenn Alpines
# Paket-Repo die gepinnte, mittlerweile alte Version bereits entfernt hat.
# CACHE_BUST (von scripts/deploy.sh mit dem Tagesdatum gesetzt) invalidiert
# diesen Layer taeglich - sonst kaeme er bei unveraendertem Base-Image aus dem
# Build-Cache und die Patches wuerden nie eingespielt.
ARG CACHE_BUST=unset
# hadolint ignore=DL3018
RUN echo "cache-bust: ${CACHE_BUST}" \
 && apk upgrade --no-cache \
 && apk add --no-cache openssl python3 make g++ \
 && npm install -g npm@latest

WORKDIR /app
ENV NPM_CONFIG_UPDATE_NOTIFIER=false
# Prisma ruft sonst bei jedem CLI-Aufruf (generate, migrate deploy) einen
# synchronen Update-/Telemetrie-Check gegen checkpoint.prisma.io auf - bei
# langsamem/haengendem Netzwerk kann das den Build bzw. den Container-Start
# spuerbar verzoegern, ohne dass eine Fehlermeldung erscheint (beobachtet
# waehrend der E2E-Entwicklung, siehe playwright.config.js).
ENV CHECKPOINT_DISABLE=1

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY prisma ./prisma
COPY prisma.config.js ./
# Direkter Aufruf statt "npx prisma": npx lädt ein fehlendes Paket aus dem
# Netz nach, und "prisma" ohne Versionsangabe ist dort inzwischen Prisma 8,
# das die Befehle von Prisma 7 nicht mehr kennt. Fehlt das Werkzeug je in
# node_modules, soll der Bau hier scheitern, statt still etwas anderes zu holen.
RUN node node_modules/prisma/build/index.js generate


FROM node:26-alpine

# Dieselben Patches wie oben, dazu nur, was zur Laufzeit gebraucht wird:
# openssl (Prisma beim Einspielen der Migrationen) und tzdata (TZ unten).
# Paketverwaltungen aus dem Basis-Image entfernen: npm samt npx, dazu yarn
# und corepack, falls das Basis-Image sie mitbringt. Der Container läuft
# ohnehin nur lesbar, installiert wird in ihm nichts.
ARG CACHE_BUST=unset
# hadolint ignore=DL3018
RUN echo "cache-bust: ${CACHE_BUST}" \
 && apk upgrade --no-cache \
 && apk add --no-cache openssl tzdata \
 && rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack /opt/yarn-v* \
 && rm -f /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /usr/local/bin/yarn /usr/local/bin/yarnpkg

WORKDIR /app
ENV CHECKPOINT_DISABLE=1
# Nur für lesbare Log-Zeitstempel (siehe ts() in src/index.js, nutzt lokale
# Date-Methoden) - die eigentliche Anwendungslogik rechnet ohnehin überall
# explizit mit Europe/Berlin via Intl (unabhängig von der System-TZ).
ENV TZ=Europe/Berlin

# node_modules samt erzeugtem Prisma-Client (node_modules/.prisma) aus der
# ersten Stufe. package.json wird zur Laufzeit gebraucht ("type": "module").
COPY --from=deps /app/node_modules ./node_modules
COPY package.json ./
COPY prisma ./prisma
COPY prisma.config.js ./
COPY src ./src

# Numerische UID/GID statt "node" (hadolint DL3066) - der offizielle Node-
# Alpine-User "node" hat stabil UID/GID 1000, eine Zahl ist aber auch dort
# auflösbar, wo der Name selbst es nicht wäre (z.B. minimale Host-Kontexte
# ohne /etc/passwd-Eintrag für "node").
USER 1000:1000

EXPOSE 3001

# Prisma direkt aufrufen, nicht über npx (siehe oben; npx gibt es hier nicht mehr).
CMD ["sh", "-c", "node node_modules/prisma/build/index.js migrate deploy && node prisma/seed.js && node src/index.js"]
