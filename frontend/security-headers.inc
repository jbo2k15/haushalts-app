# Gemeinsame Security-Header fuer alle Antworten des Frontend-Containers.
# Wird in nginx.conf auf Server-Ebene UND in jedem location-Block mit eigenem
# add_header eingebunden: nginx vererbt add_header nicht in Bloecke, die selbst
# add_header setzen (sonst kamen u.a. index.html und Assets ohne diese Header -
# Security-Scan 2026-10-30).
add_header Strict-Transport-Security "max-age=31536000" always;
add_header Content-Security-Policy "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; manifest-src 'self'; worker-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'self'" always;
add_header X-Frame-Options "SAMEORIGIN" always;
# Trennt die App von einem Fenster, das sie geöffnet hat. Ohne diese Zeile
# konnte eine fremde Seite die App nach einem einzigen Klick in einem Fenster
# öffnen und dieses Fenster danach beliebig oft neu laden; jedes Laden stellt
# echte Anfragen der App, bis die Anfragegrenzen (je IP, also für den ganzen
# Haushalt) erreicht sind. Mit der Zeile verliert die fremde Seite den Zugriff
# auf das Fenster. Die App selbst öffnet keine Fenster und braucht ihn nicht.
# Browser beachten die Kopfzeile nur über https.
add_header Cross-Origin-Opener-Policy "same-origin" always;
add_header X-Content-Type-Options "nosniff" always;
add_header Referrer-Policy "strict-origin-when-cross-origin" always;
add_header Permissions-Policy "camera=(), microphone=(), geolocation=(), payment=(), usb=(), bluetooth=()" always;
