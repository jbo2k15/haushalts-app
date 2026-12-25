import { Router } from 'express'
import { requireAuth, requireAdmin } from '../middleware/auth.js'
import { getWeatherStatus, setRainThresholdMM } from '../services/weather.js'

const router = Router()

router.get('/status', requireAuth, requireAdmin, async (req, res) => {
  res.json(await getWeatherStatus())
})

// Regenmenge, ab der wetterabhängige Aufgaben entfallen. Gilt ab der nächsten
// Prüfung (alle 15 Minuten); was heute schon entfallen ist, bleibt entfallen.
router.put('/threshold', requireAuth, requireAdmin, async (req, res) => {
  const { thresholdMM } = req.body ?? {}
  const saved = await setRainThresholdMM(thresholdMM)
  console.info(`[Weather] Regenschwelle auf ${saved} mm gesetzt von userId=${req.user.id}`)
  res.json({ thresholdMM: saved })
})

export default router
