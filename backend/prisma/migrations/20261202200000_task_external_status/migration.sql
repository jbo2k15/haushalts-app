-- Dienstplan-Kalender: Meldestatus fuer den Admin-Bereich (routes/duty.js).
-- Rein additiv.
--   externalAttemptAt    letzter Versuch einer Meldung an die Quelle
--   externalError        Ergebnis des letzten Fehlschlags ("503", "timeout", ...)
--   externalPendingSince seit wann die aktuelle Meldung aussteht
--   externalAlertedAt    wann die Admins ueber das Haengen/Ablehnen informiert wurden
ALTER TABLE "Task" ADD COLUMN "externalAttemptAt" DATETIME;
ALTER TABLE "Task" ADD COLUMN "externalError" TEXT;
ALTER TABLE "Task" ADD COLUMN "externalPendingSince" DATETIME;
ALTER TABLE "Task" ADD COLUMN "externalAlertedAt" DATETIME;
