import { Router } from 'express'
import { requireAuth, requireAdmin } from '../middleware/auth.js'
import { getDutyStatus } from '../services/duty-status.js'
import { resendDutyState } from '../services/duty-done.js'
import { broadcastTasksUpdated } from '../lib/sse.js'

// Dienstplan-Kalender: Meldestatus für den Admin-Bereich (services/duty-status.js).
const router = Router()

router.get('/status', requireAuth, requireAdmin, async (req, res) => {
  res.set('Cache-Control', 'no-cache')
  res.json(await getDutyStatus())
})

// "Jetzt erneut senden": versucht die ausstehende oder abgelehnte Meldung
// eines Dienstes sofort noch einmal. result: ok | retry | rejected | paused |
// skipped | off (siehe services/duty-done.js).
router.post('/:id/resend', requireAuth, requireAdmin, async (req, res) => {
  const result = await resendDutyState(req.params.id)
  if (result === 'skipped') return res.status(404).json({ error: 'Für diesen Dienst steht keine Meldung aus.' })
  broadcastTasksUpdated()
  res.json({ result, status: await getDutyStatus() })
})

export default router
