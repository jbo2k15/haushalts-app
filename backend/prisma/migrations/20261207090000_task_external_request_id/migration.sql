-- Dienstplan-Kalender: Request-ID der Quelle zum letzten Fehlversuch einer
-- Meldung, fuer die Anzeige im Admin-Bereich. Rein additiv.
ALTER TABLE "Task" ADD COLUMN "externalRequestId" TEXT;
