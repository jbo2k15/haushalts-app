-- Eierbestand an die Hühner-App melden (services/egg-stock.js): Stand der
-- letzten Meldung als Singleton. Rein additiv.
CREATE TABLE "EggStockSync" (
    "id" TEXT NOT NULL PRIMARY KEY DEFAULT 'singleton',
    "bestand" INTEGER,
    "stand" DATETIME,
    "status" TEXT NOT NULL DEFAULT 'idle',
    "pendingSince" DATETIME,
    "lastSuccessAt" DATETIME,
    "attemptAt" DATETIME,
    "error" TEXT,
    "requestId" TEXT,
    "alertedAt" DATETIME
);
