-- Regenschwelle für wetterabhängige Aufgaben wird in der Verwaltung
-- einstellbar (services/weather.js). NULL = noch nie gesetzt, dann gilt
-- weiter WEATHER_RAIN_THRESHOLD_MM bzw. der Standard von 5 mm.
-- Rein additiv.
ALTER TABLE "AppSettings" ADD COLUMN "weatherRainThresholdMM" REAL;
