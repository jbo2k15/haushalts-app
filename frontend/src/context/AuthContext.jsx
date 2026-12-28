import { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react'
import { api, setAccessToken, clearAccessToken, refreshSession, SESSION_PAUSED_EVENT, PAUSE_MAX_MS } from '../api/client.js'

const AuthContext = createContext(null)

// Abstand der Wiederversuche, wenn die Erneuerung am Netz scheitert (Handy
// wacht auf, WLAN steht noch nicht): erst kurz, dann seltener.
const RETRY_FIRST_MS = 5 * 1000
const RETRY_LONGEST_MS = 60 * 1000

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null)
  const [loading, setLoading] = useState(true)
  // `{ retryAt, reason }`, solange offen ist, ob eine Sitzung besteht, sonst
  // null. `reason` ist 'limit' (der Server nimmt die Sitzungserneuerung wegen
  // der Anfragegrenze gerade nicht an, siehe api/client.js) oder 'unreachable'
  // (der Server war beim Öffnen der App nicht zu erreichen). Bewusst ein
  // Objekt: Jedes Ergebnis setzt ein neues, damit der Wiederversuch auch dann
  // neu geplant wird, wenn die Zeit dieselbe geblieben ist.
  const [pause, setPause] = useState(null)
  const failures = useRef(0)

  const restoreSession = useCallback(async () => {
    const data = await refreshSession()
    // Inzwischen an- oder abgemeldet: Das Ergebnis gehört zur alten Sitzung.
    if (data?.superseded) return
    if (data?.paused) {
      setPause({ retryAt: data.retryAt, reason: 'limit' })
      return
    }
    setPause(null)
    if (data) {
      // Das Token hat der API-Client schon selbst übernommen.
      setUser(data.user)
    } else {
      setUser(null)
    }
  }, [])

  // Scheitert schon der erste Versuch am Netz oder an einem Serverfehler, ist
  // niemand abgemeldet: Die App weiß es nur nicht. Statt der Anmeldeseite, auf
  // der ohne Server auch nichts ginge, steht dann ein Hinweis, und die App
  // versucht es von selbst wieder.
  useEffect(() => {
    restoreSession()
      .catch(() => {
        failures.current = 1
        setPause({ retryAt: Date.now() + RETRY_FIRST_MS, reason: 'unreachable' })
      })
      .finally(() => setLoading(false))
  }, [restoreSession])

  // Die Pause kann auch mitten in der Nutzung eintreten (Token abgelaufen,
  // Erneuerung an der Grenze); dann meldet sie der API-Client.
  useEffect(() => {
    const onPaused = e => setPause({ retryAt: e.detail.retryAt, reason: 'limit' })
    window.addEventListener(SESSION_PAUSED_EVENT, onPaused)
    return () => window.removeEventListener(SESSION_PAUSED_EVENT, onPaused)
  }, [])

  // Scheitert der Wiederversuch am Netz oder an einem Serverfehler, gibt es
  // kein Ergebnis und damit keine neue Zeit. Ohne eigenen neuen Anlauf bliebe
  // der Hinweis für immer stehen. Der Grund des Hinweises bleibt, wie er war.
  const retry = useCallback(() => {
    return restoreSession().then(
      () => { failures.current = 0 },
      () => {
        failures.current += 1
        const wait = Math.min(RETRY_FIRST_MS * 2 ** (failures.current - 1), RETRY_LONGEST_MS)
        setPause(current => (current === null ? null : { ...current, retryAt: Date.now() + wait }))
      },
    )
  }, [restoreSession])

  // Zur genannten Zeit von selbst weitermachen. Hängt die Erneuerung dann
  // immer noch, kommt ein neues Ergebnis, und der Effekt plant neu. Die
  // Wartezeit ist nach oben begrenzt, damit eine verstellte Geräteuhr sie
  // nicht beliebig verlängert.
  useEffect(() => {
    if (pause === null) return
    const wait = Math.min(Math.max(pause.retryAt - Date.now(), 0), PAUSE_MAX_MS) + 500
    const timer = setTimeout(retry, wait)
    // Im Hintergrund und im Ruhezustand laufen Timer verspätet oder gar nicht.
    // Kommt die App nach vorn oder das Netz zurück, gleich nachsehen; läuft
    // die Pause noch, kostet das keine Anfrage (api/client.js fragt dann nicht).
    const onVisible = () => { if (document.visibilityState === 'visible') retry() }
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('online', retry)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('online', retry)
    }
  }, [pause, retry])

  function login(token, userData) {
    setAccessToken(token)
    setUser(userData)
    // Eine neue Anmeldung bringt ein frisches Token mit; gewartet wird nicht mehr.
    setPause(null)
  }

  async function logout() {
    try { await api.post('/auth/logout') } catch {}
    clearAccessToken()
    setUser(null)
  }

  return (
    <AuthContext.Provider value={{ user, setUser, login, logout, loading, pausedUntil: pause?.retryAt ?? null, pauseReason: pause?.reason ?? null, retrySession: retry }}>
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth() {
  return useContext(AuthContext)
}
