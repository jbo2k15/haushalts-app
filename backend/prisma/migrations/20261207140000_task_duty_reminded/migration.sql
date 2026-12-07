-- Dienstplan-Kalender: Zeitpunkt der Push-Erinnerung vor einem Dienst
-- (services/duty-reminder.js), damit sie nur einmal verschickt wird.
-- Rein additiv.
ALTER TABLE "Task" ADD COLUMN "dutyRemindedAt" DATETIME;
