import crypto from 'node:crypto'
import type { NextFunction, Request, Response } from 'express'
import jwt from 'jsonwebtoken'
import type { Role, SessionUser } from '../../shared/types.js'
import { config } from './config.js'
import { getDb } from './db/index.js'

export const SESSION_COOKIE_NAME = 'scq_session'

declare global {
  namespace Express {
    interface Request {
      user?: SessionUser
      sessionId?: string
    }
  }
}

interface SessionJwt {
  sid: string
  uid: string
  role: Role
}

export function createSession(res: Response, user: SessionUser): string {
  const db = getDb()
  const sid = crypto.randomBytes(24).toString('hex')
  const now = new Date()
  const expiresAt = new Date(now.getTime() + 12 * 60 * 60 * 1000).toISOString()

  db.prepare(`
    INSERT INTO sessions (id, user_id, expires_at, created_at)
    VALUES (?, ?, ?, ?)
  `).run(sid, user.id, expiresAt, now.toISOString())

  const token = jwt.sign({ sid, uid: user.id, role: user.role } satisfies SessionJwt, config.sessionSecret, {
    expiresIn: '12h',
  })

  res.cookie(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    maxAge: 12 * 60 * 60 * 1000,
    path: '/',
  })
  return sid
}

export function destroySession(req: Request, res: Response): void {
  const token = req.cookies?.[SESSION_COOKIE_NAME]
  if (typeof token === 'string' && token) {
    try {
      const payload = jwt.verify(token, config.sessionSecret) as SessionJwt
      getDb().prepare('DELETE FROM sessions WHERE id = ?').run(payload.sid)
    } catch {
      // ignore invalid token on logout
    }
  }
  res.clearCookie(SESSION_COOKIE_NAME, { path: '/' })
}

export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  const token = req.cookies?.[SESSION_COOKIE_NAME]
  if (typeof token !== 'string' || !token) {
    res.status(401).json({ error: 'Authentication required' })
    return
  }
  try {
    const payload = jwt.verify(token, config.sessionSecret) as SessionJwt
    const db = getDb()
    const now = new Date().toISOString()
    const sessionRow = db
      .prepare('SELECT id, user_id FROM sessions WHERE id = ? AND expires_at > ?')
      .get(payload.sid, now) as { id: string; user_id: string } | undefined

    if (!sessionRow || sessionRow.user_id !== payload.uid) {
      res.status(401).json({ error: 'Session expired' })
      return
    }

    const userRow = db
      .prepare('SELECT id, role, name, email, phone_last2, registration_id FROM users WHERE id = ?')
      .get(sessionRow.user_id) as
      | {
          id: string
          role: Role
          name: string
          email: string | null
          phone_last2: string | null
          registration_id: string | null
        }
      | undefined

    if (!userRow) {
      res.status(401).json({ error: 'User not found' })
      return
    }

    const link = db
      .prepare('SELECT 1 FROM swiggy_links WHERE user_id = ? AND access_token_enc IS NOT NULL')
      .get(userRow.id)

    req.sessionId = sessionRow.id
    req.user = {
      id: userRow.id,
      role: userRow.role,
      name: userRow.name,
      email: userRow.email ?? undefined,
      phoneLast2: userRow.phone_last2 ?? undefined,
      registrationId: userRow.registration_id ?? undefined,
      swiggyLinked: Boolean(link),
    }
    next()
  } catch {
    res.status(401).json({ error: 'Invalid or expired session' })
  }
}

export function requireRole(...allowed: Role[]) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required' })
      return
    }
    if (!allowed.includes(req.user.role)) {
      res.status(403).json({ error: 'Forbidden' })
      return
    }
    next()
  }
}
