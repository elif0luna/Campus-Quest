import React, { createContext, useCallback, useContext, useEffect, useState } from 'react'
import type { Role, SessionUser } from '../../../shared/types'
import { api } from '../services/api'

interface AuthContextValue {
  user: SessionUser | null
  loading: boolean
  revision: number
  bumpRevision: () => void
  login: (payload: {
    role: Role
    identifier: string
    otp: string
    registrationId?: string
    name?: string
  }) => Promise<SessionUser>
  logout: () => Promise<void>
  resetDemo: () => Promise<void>
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined)

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<SessionUser | null>(null)
  const [loading, setLoading] = useState(true)
  const [revision, setRevision] = useState(0)

  const bumpRevision = useCallback(() => {
    setRevision((r) => r + 1)
  }, [])

  useEffect(() => {
    api
      .me()
      .then((res) => setUser(res.user))
      .catch(() => setUser(null))
      .finally(() => setLoading(false))
  }, [])

  const login = useCallback(
    async (payload: {
      role: Role
      identifier: string
      otp: string
      registrationId?: string
      name?: string
    }) => {
      const res = await api.login(payload)
      setUser(res.user)
      bumpRevision()
      return res.user
    },
    [bumpRevision],
  )

  const logout = useCallback(async () => {
    await api.logout()
    setUser(null)
    bumpRevision()
  }, [bumpRevision])

  const resetDemo = useCallback(async () => {
    await api.resetDemo()
    setUser(null)
    bumpRevision()
  }, [bumpRevision])

  return (
    <AuthContext.Provider value={{ user, loading, revision, bumpRevision, login, logout, resetDemo }}>
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used within AuthProvider')
  return ctx
}
