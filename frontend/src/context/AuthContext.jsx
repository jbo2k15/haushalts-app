import { createContext, useContext, useState, useEffect, useCallback } from 'react'
import { api, setAccessToken, clearAccessToken, refreshSession, SESSION_PAUSED_EVENT } from '../api/client.js'

const AuthContext = createContext(null)

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null)
  const [loading, setLoading] = useState(true)
  // Zeitpunkt, zu dem der Server die Sitzungserneuerung wieder annimmt, oder
  // null. Gesetzt, wenn die Erneuerung an der Anfragegrenze hängt (siehe
  // api/client.js): Die Sitzung besteht dann weiter, die App wartet nur.
  const [pausedUntil, setPausedUntil] = useState(null)

  const restoreSession = useCallback(async () => {
    const data = await refreshSession()
    if (data?.paused) {
      setPausedUntil(data.retryAt)
      return
    }
    setPausedUntil(null)
    if (data) {
      setAccessToken(data.token)
      setUser(data.user)
    } else {
      setUser(null)
    }
  }, [])

  useEffect(() => {
    restoreSession().catch(() => {}).finally(() => setLoading(false))
  }, [restoreSession])

  // Die Pause kann auch mitten in der Nutzung eintreten (Token abgelaufen,
  // Erneuerung an der Grenze); dann meldet sie der API-Client.
  useEffect(() => {
    const onPaused = e => setPausedUntil(e.detail.retryAt)
    window.addEventListener(SESSION_PAUSED_EVENT, onPaused)
    return () => window.removeEventListener(SESSION_PAUSED_EVENT, onPaused)
  }, [])

  // Zur genannten Zeit von selbst weitermachen. Hängt die Erneuerung dann
  // immer noch, kommt eine neue Zeit, und der Effekt plant neu.
  useEffect(() => {
    if (pausedUntil === null) return
    const timer = setTimeout(() => { restoreSession().catch(() => {}) }, Math.max(pausedUntil - Date.now(), 0) + 500)
    return () => clearTimeout(timer)
  }, [pausedUntil, restoreSession])

  function login(token, userData) {
    setAccessToken(token)
    setUser(userData)
    // Eine neue Anmeldung bringt ein frisches Token mit; gewartet wird nicht mehr.
    setPausedUntil(null)
  }

  async function logout() {
    try { await api.post('/auth/logout') } catch {}
    clearAccessToken()
    setUser(null)
  }

  return (
    <AuthContext.Provider value={{ user, setUser, login, logout, loading, pausedUntil }}>
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth() {
  return useContext(AuthContext)
}
