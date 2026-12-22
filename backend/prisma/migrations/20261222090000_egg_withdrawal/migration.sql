-- Entnahmen aus dem Eierbestand über die Hühner-App (services/egg-withdraw.js).
-- Rein additiv.
CREATE TABLE "EggWithdrawal" (
    "vorgang" TEXT NOT NULL PRIMARY KEY,
    "status" TEXT NOT NULL,
    "menge" INTEGER,
    "bestandNach" INTEGER,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "cancelledAt" DATETIME,
    "purgedAt" DATETIME
);

CREATE INDEX "EggWithdrawal_createdAt_idx" ON "EggWithdrawal"("createdAt");
