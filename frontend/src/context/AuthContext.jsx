import { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react'
import { setAccessToken, endSession, refreshSession, SESSION_PAUSED_EVENT, PAUSE_MAX_MS } from '../api/client.js'

const AuthContext = createContext(null)

// Wann der nächste Versuch lohnt, sagt der API-Client (`retryAt` am Fehler).
// Der Ersatzwert greift nur, wenn ein Fehler ohne diese Angabe ankommt.
const RETRY_FALLBACK_MS = 5 * 1000
const retryAtOf = err => err?.retryAt ?? Date.now() + RETRY_FALLBACK_MS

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
  // Läuft gerade ein Wiederversuch? Der Hinweis sagt das, wenn es dauert;
  // sonst wirkte er bei einer hängenden Verbindung wie eingefroren.
  const [checking, setChecking] = useState(false)
  const running = useRef(0)

  const restoreSession = useCallback(async options => {
    const data = await refreshSession(options)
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
      .catch(err => setPause({ retryAt: retryAtOf(err), reason: 'unreachable' }))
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
  // kein Ergebnis. Ohne eigenen neuen Anlauf bliebe der Hinweis für immer
  // stehen. Der Grund des Hinweises bleibt, wie er war.
  const retry = useCallback(async options => {
    running.current += 1
    setChecking(true)
    try {
      await restoreSession(options)
    } catch (err) {
      setPause(current => (current === null ? null : { ...current, retryAt: retryAtOf(err) }))
    } finally {
      running.current -= 1
      if (running.current === 0) setChecking(false)
    }
  }, [restoreSession])

  // Vom Knopf "Erneut versuchen": sofort, ohne den Abstand nach Fehlversuchen.
  const retryNow = useCallback(() => retry({ force: true }), [retry])

  // Zur genannten Zeit von selbst weitermachen. Hängt die Erneuerung dann
  // immer noch, kommt ein neues Ergebnis, und der Effekt plant neu. Die
  // Wartezeit ist nach oben begrenzt, damit eine verstellte Geräteuhr sie
  // nicht beliebig verlängert.
  useEffect(() => {
    if (pause === null) return
    const wait = Math.min(Math.max(pause.retryAt - Date.now(), 0), PAUSE_MAX_MS) + 500
    const timer = setTimeout(() => retry(), wait)
    // Im Hintergrund und im Ruhezustand laufen Timer verspätet oder gar nicht.
    // Kommt die App nach vorn, gleich nachsehen; läuft die Wartezeit noch,
    // kostet das keine Anfrage (api/client.js fragt dann nicht). Meldet das
    // Gerät, dass das Netz zurück ist, lohnt der Versuch sofort.
    const onVisible = () => { if (document.visibilityState === 'visible') retry() }
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('online', retryNow)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('online', retryNow)
    }
  }, [pause, retry, retryNow])

  function login(token, userData) {
    setAccessToken(token)
    setUser(userData)
    // Eine neue Anmeldung bringt ein frisches Token mit; gewartet wird nicht mehr,
    // auch nicht auf eine erste Sitzungserneuerung, die noch unterwegs ist.
    setPause(null)
    setLoading(false)
  }

  // Wirft, wenn es nicht klappt; dann bleibt man sichtbar angemeldet. Auf einem
  // geteilten Gerät soll niemand die Anmeldeseite für abgemeldet halten.
  async function logout() {
    if (!await endSession()) return
    // Die Pause fragte, ob noch eine Sitzung besteht. Das ist jetzt geklärt.
    setPause(null)
    setUser(null)
  }

  return (
    <AuthContext.Provider value={{ user, setUser, login, logout, loading, pausedUntil: pause?.retryAt ?? null, pauseReason: pause?.reason ?? null, pauseChecking: checking, retrySession: retryNow }}>
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth() {
  return useContext(AuthContext)
}
