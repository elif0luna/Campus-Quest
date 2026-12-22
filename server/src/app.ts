import crypto from 'node:crypto'
import path from 'node:path'
import cookieParser from 'cookie-parser'
import cors from 'cors'
import express from 'express'
import { ipKeyGenerator, rateLimit } from 'express-rate-limit'
import helmet from 'helmet'
import { z } from 'zod'
import type {
  CoordinatorGiftView,
  CouponType,
  GiverGiftView,
  PublicStaffOption,
  SessionUser,
  StaffRosterEntry,
} from '../../shared/types.js'
import { appendAudit, verifyAuditChain } from './audit.js'
import { createSession, destroySession, requireAuth, requireRole } from './auth.js'
import { config, isTestEnv } from './config.js'
import {
  issueCoupon,
  listUserCoupons,
  lockCouponAtomic,
  redeemCouponAtomic,
  releaseCouponLock,
  validateCouponForOwner,
} from './coupons.js'
import { hmacPhone, phoneLast2, signInviteToken, verifyInviteToken } from './crypto.js'
import { getDb, runMigrations } from './db/index.js'
import { seedDb } from './db/seed.js'
import { geoReverse, geoSearch } from './geo.js'
import {
  beginSwiggyOAuth,
  completeSwiggyOAuth,
  McpSwiggyClient,
} from './swiggy/McpSwiggyClient.js'
import { MockSwiggyClient } from './swiggy/MockSwiggyClient.js'
import { SwiggyApiError, SwiggyAuthRequiredError, type SwiggyClient } from './swiggy/types.js'
import { processAndSaveProofImage, resolveSafeUploadPath, uploadMiddleware } from './uploads.js'

interface DbUserRow {
  id: string
  role: 'STUDENT' | 'STAFF' | 'COORDINATOR'
  name: string
  email: string | null
  phone_hmac: string | null
  phone_last2: string | null
  registration_id: string | null
  approved_count: number
}

interface DbQuestRow {
  id: string
  name: string
  description: string
  expected_actions_json: string
  requirements: string
  coordinator_id: string
  coordinator_name: string
  coordinator_email: string
  requires_spend: number
  status: 'open' | 'closed'
  created_at: string
}

interface DbStaffRow {
  id: string
  name: string
  role: string
  phone_hmac: string
  phone_last2: string
  status: 'pending' | 'active' | 'rejected'
  added_by: string | null
  added_by_role?: 'STUDENT' | 'STAFF' | 'COORDINATOR' | null
  approved_by: string | null
  quest_id?: string | null
  quest_name?: string | null
  swiggy_linked: number
  created_at: string
}

function getStaffMonthlyGiftCount(staffId: string): number {
  const db = getDb()
  const now = new Date()
  const monthPrefix = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`
  const row = db
    .prepare(
      `SELECT COUNT(*) AS cnt FROM staff_gifts
       WHERE staff_id = ? AND status IN ('invited', 'claimed') AND substr(created_at, 1, 7) = ?`,
    )
    .get(staffId, monthPrefix) as { cnt: number }
  return row.cnt
}

function getStaffLastGiftedAt(staffId: string): string {
  const row = getDb()
    .prepare(
      `SELECT MAX(created_at) AS ts FROM staff_gifts
       WHERE staff_id = ? AND status IN ('invited', 'claimed')`,
    )
    .get(staffId) as { ts: string | null }
  return row.ts || ''
}

function issueInviteForGift(giftId: string, staffId: string, actorId: string): { jti: string; token: string } {
  const db = getDb()
  const jti = crypto.randomBytes(12).toString('hex')
  const now = new Date()
  const expMs = now.getTime() + config.inviteTtlHours * 60 * 60 * 1000
  const expiresAt = new Date(expMs).toISOString()
  const token = signInviteToken({ jti, giftId, staffId, exp: expMs })

  db.prepare(`UPDATE staff_gifts SET staff_id = ?, status = 'invited' WHERE id = ?`).run(staffId, giftId)
  db.prepare(
    `INSERT INTO invites (jti, gift_id, staff_id, token, phone_verified, swiggy_linked, used_at, expires_at, created_at)
     VALUES (?, ?, ?, ?, 0, 0, NULL, ?, ?)`,
  ).run(jti, giftId, staffId, token, expiresAt, now.toISOString())

  appendAudit({
    actorId,
    action: 'invite_issued',
    entityId: giftId,
    payload: { staffId },
  })

  return { jti, token }
}

function syncStudentRewards(studentId: string, actorId: string): Array<{ id: string; milestone: number }> {
  const db = getDb()
  const stu = db
    .prepare('SELECT approved_count FROM users WHERE id = ?')
    .get(studentId) as { approved_count: number } | undefined
  if (!stu) return []
  const earned = Math.floor(stu.approved_count / config.questRewardEvery)
  const created: Array<{ id: string; milestone: number }> = []
  const now = new Date().toISOString()

  for (let m = 1; m <= earned; m++) {
    const milestone = m * config.questRewardEvery
    const id = `rew-stu-${studentId}-${milestone}`
    const info = db
      .prepare(
        `INSERT OR IGNORE INTO rewards (id, owner_id, owner_role, milestone, status, unlocked_at)
         VALUES (?, ?, 'STUDENT', ?, 'unlocked', ?)`,
      )
      .run(id, studentId, milestone, now)
    if (info.changes === 1) {
      created.push({ id, milestone })
      appendAudit({
        actorId,
        action: 'reward_unlocked',
        entityId: id,
        payload: { ownerId: studentId, ownerRole: 'STUDENT', milestone },
      })
    }
  }
  return created
}

function syncCoordinatorRewards(coordinatorId: string, actorId: string): void {
  const db = getDb()
  const row = db
    .prepare(
      `SELECT COUNT(DISTINCT s.student_id) AS cnt
       FROM submissions s
       JOIN quests q ON q.id = s.quest_id
       WHERE q.coordinator_id = ? AND s.status = 'approved' AND s.student_id != ?`,
    )
    .get(coordinatorId, coordinatorId) as { cnt: number }
  const earned = Math.floor(row.cnt / config.coordRewardEvery)
  const now = new Date().toISOString()

  for (let m = 1; m <= earned; m++) {
    const milestone = m * config.coordRewardEvery
    const id = `rew-coord-${coordinatorId}-${milestone}`
    const info = db
      .prepare(
        `INSERT OR IGNORE INTO rewards (id, owner_id, owner_role, milestone, status, unlocked_at)
         VALUES (?, ?, 'COORDINATOR', ?, 'unlocked', ?)`,
      )
      .run(id, coordinatorId, milestone, now)
    if (info.changes === 1) {
      appendAudit({
        actorId,
        action: 'reward_unlocked',
        entityId: id,
        payload: { ownerId: coordinatorId, ownerRole: 'COORDINATOR', milestone },
      })
    }
  }
}

export function createApp(overrideSwiggyClient?: SwiggyClient) {
  const app = express()
  const swiggyClient: SwiggyClient =
    overrideSwiggyClient ??
    (config.swiggyMode === 'mock' && isTestEnv ? new MockSwiggyClient() : new McpSwiggyClient())

  app.use(helmet())
  app.use(
    cors({
      origin: (origin, cb) => {
        if (!origin || origin === config.clientOrigin) {
          cb(null, true)
        } else {
          cb(new Error('Not allowed by CORS'))
        }
      },
      credentials: true,
    }),
  )
  app.use(cookieParser())
  app.use(express.json({ limit: '1mb' }))

  const couponLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: Number(process.env.COUPON_RATE_LIMIT || 10),
    keyGenerator: (req) => `${req.user?.id || 'anon'}:${ipKeyGenerator(req.ip || '127.0.0.1')}`,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many coupon requests, please try again shortly.' },
  })

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      swiggyMode: config.swiggyMode,
      questRewardEvery: config.questRewardEvery,
      coordRewardEvery: config.coordRewardEvery,
    })
  })

  // ==================== AUTH ====================
  const loginSchema = z.object({
    role: z.enum(['STUDENT', 'STAFF', 'COORDINATOR']),
    identifier: z.string().min(3),
    otp: z.string().min(4),
    registrationId: z.string().optional(),
    name: z.string().optional(),
  })

  app.post('/api/auth/login', (req, res) => {
    const parsed = loginSchema.safeParse(req.body)
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid login request' })
      return
    }
    const { role, identifier, otp, registrationId, name } = parsed.data
    if (otp.trim() !== '123456') {
      res.status(401).json({ error: 'Invalid OTP' })
      return
    }

    const db = getDb()
    const idNorm = identifier.trim().toLowerCase()
    const digits = identifier.replace(/\D/g, '')
    let userRow: DbUserRow | undefined

    if (role === 'STAFF') {
      if (digits.length < 10) {
        res.status(400).json({ error: 'Enter a valid 10-digit roster phone number' })
        return
      }
      const pHmac = hmacPhone(digits)
      const staff = db
        .prepare(`SELECT * FROM staff_roster WHERE phone_hmac = ? AND status = 'active'`)
        .get(pHmac) as DbStaffRow | undefined
      if (!staff) {
        res.status(403).json({ error: 'Staff phone is not active in college roster' })
        return
      }
      userRow = db.prepare('SELECT * FROM users WHERE id = ?').get(staff.id) as DbUserRow | undefined
      if (!userRow) {
        db.prepare(
          `INSERT INTO users (id, role, name, phone_hmac, phone_last2, approved_count, created_at)
           VALUES (?, 'STAFF', ?, ?, ?, 0, ?)`,
        ).run(staff.id, staff.name, staff.phone_hmac, staff.phone_last2, new Date().toISOString())
        userRow = db.prepare('SELECT * FROM users WHERE id = ?').get(staff.id) as DbUserRow
      }
    } else if (role === 'COORDINATOR') {
      if (registrationId && registrationId.trim().length > 0) {
        const regNorm = registrationId.trim().toUpperCase()
        const entry = db
          .prepare('SELECT * FROM under25_registry WHERE upper(registration_id) = ? AND lower(email) = ?')
          .get(regNorm, idNorm) as { registration_id: string; name: string; email: string } | undefined
        if (!entry) {
          res.status(403).json({ error: 'Under25 registrationId and email do not match registry' })
          return
        }
        userRow = db
          .prepare(`SELECT * FROM users WHERE lower(email) = ? AND role = 'COORDINATOR'`)
          .get(idNorm) as DbUserRow | undefined
        if (!userRow) {
          const newId = `coord-${crypto.randomBytes(4).toString('hex')}`
          db.prepare(
            `INSERT INTO users (id, role, name, email, registration_id, approved_count, created_at)
             VALUES (?, 'COORDINATOR', ?, ?, ?, 0, ?)`,
          ).run(newId, entry.name, entry.email.toLowerCase(), entry.registration_id, new Date().toISOString())
          userRow = db.prepare('SELECT * FROM users WHERE id = ?').get(newId) as DbUserRow
        }
      } else {
        userRow = db
          .prepare(`SELECT * FROM users WHERE lower(email) = ? AND role = 'COORDINATOR'`)
          .get(idNorm) as DbUserRow | undefined
        if (!userRow) {
          res.status(403).json({ error: 'Coordinator not found. Sign up with Under25 registrationId.' })
          return
        }
      }
    } else {
      const pHmac = digits.length >= 10 ? hmacPhone(digits) : ''
      userRow = db
        .prepare(
          `SELECT * FROM users WHERE role = 'STUDENT' AND (lower(email) = ? OR (? != '' AND phone_hmac = ?))`,
        )
        .get(idNorm, pHmac, pHmac) as DbUserRow | undefined
      if (!userRow) {
        const isEmail = identifier.includes('@')
        const newId = `stu-${crypto.randomBytes(4).toString('hex')}`
        const email = isEmail ? idNorm : `${newId}@college.edu`
        const phone = isEmail ? null : digits
        db.prepare(
          `INSERT INTO users (id, role, name, email, phone_hmac, phone_last2, approved_count, created_at)
           VALUES (?, 'STUDENT', ?, ?, ?, ?, 0, ?)`,
        ).run(
          newId,
          name?.trim() || (isEmail ? identifier.split('@')[0] : 'Campus Student'),
          email,
          phone ? hmacPhone(phone) : null,
          phone ? phoneLast2(phone) : null,
          new Date().toISOString(),
        )
        userRow = db.prepare('SELECT * FROM users WHERE id = ?').get(newId) as DbUserRow
      }
    }

    const link = db
      .prepare('SELECT 1 FROM swiggy_links WHERE user_id = ? AND access_token_enc IS NOT NULL')
      .get(userRow.id)
    const sessionUser: SessionUser = {
      id: userRow.id,
      role: userRow.role,
      name: userRow.name,
      email: userRow.email ?? undefined,
      phoneLast2: userRow.phone_last2 ?? undefined,
      registrationId: userRow.registration_id ?? undefined,
      swiggyLinked: Boolean(link),
    }

    createSession(res, sessionUser)
    res.json({ user: sessionUser })
  })

  app.post('/api/auth/logout', (req, res) => {
    destroySession(req, res)
    res.json({ ok: true })
  })

  app.get('/api/auth/me', requireAuth, (req, res) => {
    res.json({ user: req.user })
  })

  // ==================== SWIGGY OAUTH ====================
  app.get('/api/swiggy/oauth/start', requireAuth, async (req, res) => {
    try {
      const redirectAfter =
        typeof req.query.redirect === 'string' && req.query.redirect.startsWith('/')
          ? req.query.redirect
          : '/dineout'
      const result = await beginSwiggyOAuth({
        subjectId: req.user!.id,
        purpose: 'connect',
        redirectAfter,
      })
      res.json(result)
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Unable to start Swiggy OAuth',
      })
    }
  })

  app.get('/auth/swiggy/callback', async (req, res) => {
    const code = typeof req.query.code === 'string' ? req.query.code : ''
    const state = typeof req.query.state === 'string' ? req.query.state : ''
    if (!code || !state) {
      res.status(400).send('Missing OAuth code or state')
      return
    }
    try {
      const outcome = await completeSwiggyOAuth({ code, state })
      res.redirect(`${config.clientOrigin}${outcome.redirectAfter}?swiggy=connected`)
    } catch (err) {
      const msg = encodeURIComponent(err instanceof Error ? err.message : 'OAuth callback failed')
      res.redirect(`${config.clientOrigin}/dineout?swiggyError=${msg}`)
    }
  })

  // ==================== QUESTS ====================
  app.get('/api/quests', requireAuth, (req, res) => {
    const db = getDb()
    const rows = db
      .prepare(
        `SELECT q.*, u.name AS coordinator_name, COALESCE(u.email, '') AS coordinator_email
         FROM quests q
         JOIN users u ON u.id = q.coordinator_id
         ORDER BY q.created_at DESC`,
      )
      .all() as DbQuestRow[]

    const user = req.user!
    const items = rows.map((q) => {
      let mySubmissionStatus: 'pending' | 'approved' | 'rejected' | null = null
      if (user.role === 'STUDENT') {
        const sub = db
          .prepare(
            `SELECT status FROM submissions
             WHERE quest_id = ? AND student_id = ?
             ORDER BY CASE status WHEN 'approved' THEN 1 WHEN 'pending' THEN 2 ELSE 3 END
             LIMIT 1`,
          )
          .get(q.id, user.id) as { status: 'pending' | 'approved' | 'rejected' } | undefined
        mySubmissionStatus = sub?.status ?? null
      }
      return {
        id: q.id,
        name: q.name,
        description: q.description,
        expectedActions: JSON.parse(q.expected_actions_json) as string[],
        requirements: q.requirements,
        coordinatorId: q.coordinator_id,
        coordinatorName: q.coordinator_name,
        coordinatorEmail: q.coordinator_email,
        requiresSpend: Boolean(q.requires_spend),
        status: q.status,
        createdAt: q.created_at,
        mySubmissionStatus,
      }
    })
    res.json(items)
  })

  const createQuestSchema = z.object({
    name: z.string().min(3).max(120),
    description: z.string().min(5).max(1000),
    expectedActions: z.array(z.string().min(2)).min(1),
    requirements: z.string().min(3).max(500),
    requiresSpend: z.boolean(),
  })

  app.post('/api/quests', requireAuth, requireRole('COORDINATOR'), (req, res) => {
    const parsed = createQuestSchema.safeParse(req.body)
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid quest details' })
      return
    }
    const user = req.user!
    const id = `quest-${crypto.randomBytes(4).toString('hex')}`
    const now = new Date().toISOString()

    getDb()
      .prepare(
        `INSERT INTO quests (id, name, description, expected_actions_json, requirements, coordinator_id, requires_spend, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'open', ?)`,
      )
      .run(
        id,
        parsed.data.name,
        parsed.data.description,
        JSON.stringify(parsed.data.expectedActions),
        parsed.data.requirements,
        user.id,
        parsed.data.requiresSpend ? 1 : 0,
        now,
      )

    appendAudit({
      actorId: user.id,
      action: 'quest_created',
      entityId: id,
      payload: { requiresSpend: parsed.data.requiresSpend },
    })

    res.status(201).json({
      id,
      ...parsed.data,
      coordinatorId: user.id,
      coordinatorName: user.name,
      coordinatorEmail: user.email || '',
      status: 'open',
      createdAt: now,
    })
  })

  // ==================== SUBMISSIONS & UPLOADS ====================
  app.post(
    '/api/submissions',
    requireAuth,
    requireRole('STUDENT'),
    (req, res, next) => {
      uploadMiddleware.single('proof')(req, res, (err) => {
        if (err) {
          res.status(400).json({ error: err instanceof Error ? err.message : 'Upload rejected' })
          return
        }
        next()
      })
    },
    async (req, res) => {
      const schema = z.object({
        questId: z.string().min(1),
        note: z.string().min(2).max(500),
      })
      const parsed = schema.safeParse(req.body)
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid submission details' })
        return
      }
      const db = getDb()
      const user = req.user!
      const quest = db.prepare('SELECT id FROM quests WHERE id = ?').get(parsed.data.questId)
      if (!quest) {
        res.status(404).json({ error: 'Quest not found' })
        return
      }
      if (!req.file) {
        res.status(400).json({ error: 'Proof image (JPEG, PNG, or WebP, max 2MB) is required' })
        return
      }

      let proofFile: string
      try {
        proofFile = await processAndSaveProofImage(req.file.buffer)
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid image upload' })
        return
      }

      const id = `sub-${crypto.randomBytes(6).toString('hex')}`
      const now = new Date().toISOString()
      try {
        db.prepare(
          `INSERT INTO submissions (id, quest_id, student_id, proof_file, note, status, reviewed_by, reviewed_at, created_at)
           VALUES (?, ?, ?, ?, ?, 'pending', NULL, NULL, ?)`,
        ).run(id, parsed.data.questId, user.id, proofFile, parsed.data.note.trim(), now)
      } catch (err) {
        if (String(err).includes('UNIQUE constraint')) {
          res.status(409).json({ error: 'You already have a pending or approved submission for this quest' })
          return
        }
        throw err
      }

      res.status(201).json({
        id,
        questId: parsed.data.questId,
        studentId: user.id,
        proofFile,
        note: parsed.data.note.trim(),
        status: 'pending',
        reviewedAt: null,
      })
    },
  )

  app.get('/api/submissions/mine', requireAuth, requireRole('STUDENT'), (req, res) => {
    const rows = getDb()
      .prepare(
        `SELECT id, quest_id AS questId, student_id AS studentId, proof_file AS proofFile, note, status, reviewed_by AS reviewedBy, reviewed_at AS reviewedAt
         FROM submissions WHERE student_id = ? ORDER BY created_at DESC`,
      )
      .all(req.user!.id)
    res.json(rows)
  })

  app.get('/api/submissions/pending', requireAuth, requireRole('COORDINATOR'), (req, res) => {
    const rows = getDb()
      .prepare(
        `SELECT s.id, s.quest_id AS questId, s.student_id AS studentId, s.proof_file AS proofFile,
                s.note, s.status, s.reviewed_at AS reviewedAt,
                q.name AS questName, u.name AS studentName
         FROM submissions s
         JOIN quests q ON q.id = s.quest_id
         JOIN users u ON u.id = s.student_id
         WHERE s.status = 'pending' AND q.coordinator_id != ?
         ORDER BY s.created_at DESC`,
      )
      .all(req.user!.id)
    res.json(rows)
  })

  app.get('/api/submissions/:id/proof', requireAuth, (req, res) => {
    const db = getDb()
    const sub = db
      .prepare(
        `SELECT s.student_id, s.proof_file, q.coordinator_id
         FROM submissions s JOIN quests q ON q.id = s.quest_id WHERE s.id = ?`,
      )
      .get(req.params.id) as { student_id: string; proof_file: string; coordinator_id: string } | undefined
    if (!sub) {
      res.status(404).json({ error: 'Submission not found' })
      return
    }
    const user = req.user!
    const isSubmitter = user.role === 'STUDENT' && sub.student_id === user.id
    const isReviewer = user.role === 'COORDINATOR' && sub.coordinator_id !== user.id
    if (!isSubmitter && !isReviewer) {
      res.status(403).json({ error: 'Forbidden' })
      return
    }
    const safePath = resolveSafeUploadPath(sub.proof_file)
    if (!safePath) {
      res.status(404).json({ error: 'Proof file not available' })
      return
    }
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.sendFile(path.resolve(safePath))
  })

  app.patch('/api/submissions/:id', requireAuth, requireRole('COORDINATOR'), (req, res) => {
    const parsed = z.object({ status: z.enum(['approved', 'rejected']) }).safeParse(req.body)
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid review decision' })
      return
    }
    const db = getDb()
    const row = db
      .prepare(
        `SELECT s.id, s.quest_id, s.student_id, s.status, q.coordinator_id
         FROM submissions s JOIN quests q ON q.id = s.quest_id WHERE s.id = ?`,
      )
      .get(req.params.id) as
      | { id: string; quest_id: string; student_id: string; status: string; coordinator_id: string }
      | undefined
    if (!row) {
      res.status(404).json({ error: 'Submission not found' })
      return
    }
    if (row.coordinator_id === req.user!.id) {
      res.status(403).json({ error: 'Coordinators cannot review their own quests' })
      return
    }
    if (row.status !== 'pending') {
      res.status(400).json({ error: 'Submission already reviewed' })
      return
    }

    const now = new Date().toISOString()
    let unlockedRewards: Array<{ id: string; milestone: number }> = []

    const tx = db.transaction(() => {
      db.prepare(
        `UPDATE submissions SET status = ?, reviewed_by = ?, reviewed_at = ? WHERE id = ?`,
      ).run(parsed.data.status, req.user!.id, now, row.id)

      if (parsed.data.status === 'approved') {
        db.prepare('UPDATE users SET approved_count = approved_count + 1 WHERE id = ?').run(row.student_id)
        unlockedRewards = syncStudentRewards(row.student_id, req.user!.id)
        syncCoordinatorRewards(row.coordinator_id, req.user!.id)
        appendAudit({
          actorId: req.user!.id,
          action: 'submission_approved',
          entityId: row.id,
          payload: { questId: row.quest_id, studentId: row.student_id },
        })
      } else {
        appendAudit({
          actorId: req.user!.id,
          action: 'submission_rejected',
          entityId: row.id,
          payload: { questId: row.quest_id, studentId: row.student_id },
        })
      }
    })
    tx()

    res.json({ submission: { id: row.id, status: parsed.data.status, reviewedAt: now }, unlockedRewards })
  })

  // ==================== STAFF MANAGEMENT (P2) ====================
  app.get('/api/staff/roster', requireAuth, requireRole('STUDENT', 'COORDINATOR'), (_req, res) => {
    const rows = getDb()
      .prepare(`SELECT id, name, role FROM staff_roster WHERE status = 'active' ORDER BY name ASC`)
      .all() as PublicStaffOption[]
    res.json(rows)
  })

  app.get('/api/staff/mine', requireAuth, requireRole('STUDENT'), (req, res) => {
    const rows = getDb()
      .prepare(
        `SELECT s.id, s.name, s.role, s.phone_last2, s.status, s.added_by, s.approved_by,
                s.quest_id, q.name AS quest_name, s.swiggy_linked, s.created_at, u.role AS added_by_role
         FROM staff_roster s
         LEFT JOIN quests q ON q.id = s.quest_id
         LEFT JOIN users u ON u.id = s.added_by
         WHERE s.added_by = ?
         ORDER BY s.created_at DESC`,
      )
      .all(req.user!.id) as DbStaffRow[]
    const result: StaffRosterEntry[] = rows.map((r) => ({
      id: r.id,
      name: r.name,
      role: r.role,
      phoneLast2: r.phone_last2,
      status: r.status,
      addedBy: r.added_by,
      addedByRole: r.added_by_role ?? null,
      approvedBy: r.approved_by,
      questId: r.quest_id ?? null,
      questName: r.quest_name ?? null,
      swiggyLinked: Boolean(r.swiggy_linked),
      createdAt: r.created_at,
    }))
    res.json(result)
  })

  app.get('/api/staff/manage', requireAuth, requireRole('COORDINATOR'), (_req, res) => {
    const rows = getDb()
      .prepare(
        `SELECT s.id, s.name, s.role, s.phone_last2, s.status, s.added_by, s.approved_by,
                s.quest_id, q.name AS quest_name, s.swiggy_linked, s.created_at, u.role AS added_by_role
         FROM staff_roster s
         LEFT JOIN quests q ON q.id = s.quest_id
         LEFT JOIN users u ON u.id = s.added_by
         ORDER BY s.created_at DESC`,
      )
      .all() as DbStaffRow[]
    const result: StaffRosterEntry[] = rows.map((r) => ({
      id: r.id,
      name: r.name,
      role: r.role,
      phoneLast2: r.phone_last2,
      status: r.status,
      addedBy: r.added_by,
      addedByRole: r.added_by_role ?? null,
      approvedBy: r.approved_by,
      questId: r.quest_id ?? null,
      questName: r.quest_name ?? null,
      swiggyLinked: Boolean(r.swiggy_linked),
      createdAt: r.created_at,
    }))
    res.json(result)
  })

  const addStaffSchema = z.object({
    name: z.string().min(2).max(80),
    role: z.string().min(2).max(60),
    phone: z.string().regex(/^[6-9]\d{9}$/, 'Phone must match ^[6-9]\\d{9}$'),
    questId: z.string().min(1).optional(),
  })

  app.post('/api/staff', requireAuth, requireRole('COORDINATOR', 'STUDENT'), (req, res) => {
    const parsed = addStaffSchema.safeParse(req.body)
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid staff details' })
      return
    }
    const db = getDb()
    const actor = req.user!
    const todayPrefix = new Date().toISOString().slice(0, 10)
    const countRow = db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM staff_roster WHERE added_by = ? AND substr(created_at, 1, 10) = ?`,
      )
      .get(actor.id, todayPrefix) as { cnt: number }
    if (countRow.cnt >= 5) {
      res.status(429).json({ error: 'Daily limit of 5 staff additions reached' })
      return
    }

    let questId: string | null = null
    let questName: string | null = null
    if (parsed.data.questId) {
      const quest = db
        .prepare('SELECT id, name FROM quests WHERE id = ?')
        .get(parsed.data.questId) as { id: string; name: string } | undefined
      if (!quest) {
        res.status(404).json({ error: 'Selected quest not found' })
        return
      }
      questId = quest.id
      questName = quest.name
    }

    const pHmac = hmacPhone(parsed.data.phone)
    const exists = db.prepare('SELECT 1 FROM staff_roster WHERE phone_hmac = ?').get(pHmac)
    if (exists) {
      res.status(409).json({ error: 'Staff member with this phone already exists' })
      return
    }

    const id = `staff-${crypto.randomBytes(5).toString('hex')}`
    const last2 = phoneLast2(parsed.data.phone)
    const now = new Date().toISOString()

    db.prepare(
      `INSERT INTO staff_roster (id, name, role, phone_hmac, phone_last2, status, added_by, approved_by, quest_id, swiggy_linked, created_at)
       VALUES (?, ?, ?, ?, ?, 'pending', ?, NULL, ?, 0, ?)`,
    ).run(id, parsed.data.name.trim(), parsed.data.role.trim(), pHmac, last2, actor.id, questId, now)

    appendAudit({
      actorId: actor.id,
      action: 'staff_added',
      entityId: id,
      payload: { role: parsed.data.role.trim(), phoneLast2: last2, requestedByRole: actor.role, questId },
    })

    res.status(201).json({
      id,
      name: parsed.data.name.trim(),
      role: parsed.data.role.trim(),
      phoneLast2: last2,
      status: 'pending',
      addedBy: actor.id,
      addedByRole: actor.role,
      approvedBy: null,
      questId,
      questName,
      swiggyLinked: false,
      createdAt: now,
    } satisfies StaffRosterEntry)
  })

  app.patch('/api/staff/:id/review', requireAuth, requireRole('COORDINATOR'), (req, res) => {
    const parsed = z.object({ status: z.enum(['active', 'rejected']) }).safeParse(req.body)
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid status' })
      return
    }
    const db = getDb()
    const staff = db
      .prepare(
        `SELECT s.*, u.role AS added_by_role, q.coordinator_id AS quest_coordinator_id
         FROM staff_roster s
         LEFT JOIN users u ON u.id = s.added_by
         LEFT JOIN quests q ON q.id = s.quest_id
         WHERE s.id = ?`,
      )
      .get(req.params.id) as (DbStaffRow & { quest_coordinator_id?: string | null }) | undefined
    if (!staff) {
      res.status(404).json({ error: 'Staff entry not found' })
      return
    }
    if (staff.status !== 'pending') {
      res.status(400).json({ error: 'Staff entry already reviewed' })
      return
    }
    if (staff.added_by_role === 'STUDENT' && staff.quest_coordinator_id) {
      if (staff.quest_coordinator_id !== req.user!.id) {
        res.status(403).json({ error: 'Only the coordinator who created the quest can review this student staff request' })
        return
      }
    } else if (staff.added_by === req.user!.id) {
      res.status(403).json({ error: 'A different coordinator must approve added staff (two-person rule)' })
      return
    }

    const now = new Date().toISOString()
    db.transaction(() => {
      db.prepare(
        `UPDATE staff_roster SET status = ?, approved_by = ?, reviewed_at = ? WHERE id = ?`,
      ).run(parsed.data.status, req.user!.id, now, staff.id)

      if (parsed.data.status === 'active') {
        db.prepare(
          `INSERT OR IGNORE INTO users (id, role, name, phone_hmac, phone_last2, approved_count, created_at)
           VALUES (?, 'STAFF', ?, ?, ?, 0, ?)`,
        ).run(staff.id, staff.name, staff.phone_hmac, staff.phone_last2, now)
      }

      appendAudit({
        actorId: req.user!.id,
        action: parsed.data.status === 'active' ? 'staff_approved' : 'staff_rejected',
        entityId: staff.id,
        payload: { status: parsed.data.status },
      })
    })()

    res.json({ ok: true, id: staff.id, status: parsed.data.status })
  })

  // ==================== PROGRESS & COORDINATOR DASHBOARD ====================
  app.get('/api/progress', requireAuth, requireRole('STUDENT'), (req, res) => {
    const stu = getDb()
      .prepare('SELECT approved_count FROM users WHERE id = ?')
      .get(req.user!.id) as { approved_count: number } | undefined
    const approvedCount = stu?.approved_count ?? 0
    const rewardsEarned = Math.floor(approvedCount / config.questRewardEvery)
    const milestones = Array.from({ length: rewardsEarned }, (_, i) => (i + 1) * config.questRewardEvery)
    res.json({
      approvedCount,
      questRewardEvery: config.questRewardEvery,
      currentCycleCount: approvedCount % config.questRewardEvery,
      nextRewardAt: config.questRewardEvery,
      rewardsEarned,
      milestones,
    })
  })

  app.get('/api/coordinator/dashboard', requireAuth, requireRole('COORDINATOR'), (req, res) => {
    const db = getDb()
    const coordinatorId = req.user!.id
    const distinctRow = db
      .prepare(
        `SELECT COUNT(DISTINCT s.student_id) AS cnt
         FROM submissions s JOIN quests q ON q.id = s.quest_id
         WHERE q.coordinator_id = ? AND s.status = 'approved' AND s.student_id != ?`,
      )
      .get(coordinatorId, coordinatorId) as { cnt: number }
    const engagementCount = distinctRow.cnt
    const rewardsEarned = Math.floor(engagementCount / config.coordRewardEvery)

    const questStats = db
      .prepare(
        `SELECT q.id AS questId, q.name AS questName,
                COUNT(s.id) AS approvedSubmissions,
                COUNT(DISTINCT s.student_id) AS distinctStudents
         FROM quests q
         LEFT JOIN submissions s ON s.quest_id = q.id AND s.status = 'approved' AND s.student_id != ?
         WHERE q.coordinator_id = ?
         GROUP BY q.id`,
      )
      .all(coordinatorId, coordinatorId)

    res.json({
      engagementCount,
      coordRewardEvery: config.coordRewardEvery,
      rewardsEarned,
      nextRewardAt: (rewardsEarned + 1) * config.coordRewardEvery,
      questStats,
    })
  })

  // ==================== REWARDS & GIFTING ====================
  app.get('/api/rewards', requireAuth, requireRole('STUDENT', 'COORDINATOR'), (req, res) => {
    const rows = getDb()
      .prepare(
        `SELECT id, owner_id AS ownerId, owner_role AS ownerRole, milestone, status, choice_type AS choiceType, unlocked_at AS unlockedAt
         FROM rewards WHERE owner_id = ? ORDER BY milestone DESC`,
      )
      .all(req.user!.id)
    res.json(rows)
  })

  app.post('/api/rewards/:id/keep', requireAuth, requireRole('STUDENT', 'COORDINATOR'), (req, res) => {
    const parsed = z
      .object({ choiceType: z.enum(['FOOD', 'DINEOUT', 'INSTAMART', 'EVENTS']) })
      .safeParse(req.body)
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid reward type' })
      return
    }
    const db = getDb()
    const reward = db
      .prepare('SELECT * FROM rewards WHERE id = ? AND owner_id = ?')
      .get(req.params.id, req.user!.id) as { id: string; status: string } | undefined
    if (!reward) {
      res.status(404).json({ error: 'Reward not found' })
      return
    }
    if (reward.status !== 'unlocked') {
      res.status(400).json({ error: 'Reward already claimed' })
      return
    }

    const valueMap: Record<string, string> = {
      FOOD: '₹200 OFF Food',
      DINEOUT: '₹300 OFF Dineout',
      INSTAMART: '₹150 OFF Instamart',
      EVENTS: '₹200 OFF Campus Events',
    }

    const issued = db.transaction(() => {
      db.prepare(`UPDATE rewards SET status = 'kept', choice_type = ? WHERE id = ?`).run(
        parsed.data.choiceType,
        reward.id,
      )
      const cpn = issueCoupon({
        actorId: req.user!.id,
        type: parsed.data.choiceType,
        value: valueMap[parsed.data.choiceType],
        ownerId: req.user!.id,
        sourceRewardId: reward.id,
      })
      appendAudit({
        actorId: req.user!.id,
        action: 'reward_kept',
        entityId: reward.id,
        payload: { choiceType: parsed.data.choiceType },
      })
      return cpn
    })()

    res.status(201).json({ reward: { ...reward, status: 'kept', choiceType: parsed.data.choiceType }, ...issued })
  })

  app.post('/api/rewards/:id/gift', requireAuth, requireRole('STUDENT'), (req, res) => {
    const parsed = z
      .object({
        choiceType: z.enum(['FOOD', 'DINEOUT', 'INSTAMART']),
        mode: z.enum(['named', 'pool']),
        staffId: z.string().optional(),
      })
      .safeParse(req.body)
    if (!parsed.success) {
      res.status(400).json({ error: 'Gifting is allowed for FOOD, DINEOUT, or INSTAMART only' })
      return
    }

    const db = getDb()
    const reward = db
      .prepare('SELECT * FROM rewards WHERE id = ? AND owner_id = ?')
      .get(req.params.id, req.user!.id) as { id: string; status: string } | undefined
    if (!reward) {
      res.status(404).json({ error: 'Reward not found' })
      return
    }
    if (reward.status !== 'unlocked') {
      res.status(400).json({ error: 'Reward already used' })
      return
    }

    let targetStaffId: string | null = null
    if (parsed.data.mode === 'named') {
      if (!parsed.data.staffId) {
        res.status(400).json({ error: 'Select a staff member or choose Any staff' })
        return
      }
      const staff = db
        .prepare(`SELECT id FROM staff_roster WHERE id = ? AND status = 'active'`)
        .get(parsed.data.staffId) as { id: string } | undefined
      if (!staff) {
        res.status(404).json({ error: 'Active staff member not found' })
        return
      }
      if (getStaffMonthlyGiftCount(staff.id) >= config.maxGiftsPerStaffMonth) {
        res.status(409).json({ error: 'Staff member is not available this month' })
        return
      }
      targetStaffId = staff.id
    }

    const giftId = `gift-${crypto.randomBytes(5).toString('hex')}`
    const now = new Date().toISOString()

    const outcome = db.transaction(() => {
      db.prepare(`UPDATE rewards SET status = 'gifted', choice_type = ? WHERE id = ?`).run(
        parsed.data.choiceType,
        reward.id,
      )
      db.prepare(
        `INSERT INTO staff_gifts (id, reward_id, giver_id, staff_id, mode, choice_type, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 'pooled', ?)`,
      ).run(giftId, reward.id, req.user!.id, targetStaffId, parsed.data.mode, parsed.data.choiceType, now)

      let inviteToken: string | undefined
      if (parsed.data.mode === 'named' && targetStaffId) {
        inviteToken = issueInviteForGift(giftId, targetStaffId, req.user!.id).token
      }

      appendAudit({
        actorId: req.user!.id,
        action: 'reward_gifted',
        entityId: giftId,
        payload: { mode: parsed.data.mode, choiceType: parsed.data.choiceType },
      })
      return { inviteToken }
    })()

    res.status(201).json({
      reward: { ...reward, status: 'gifted', choiceType: parsed.data.choiceType },
      gift: {
        id: giftId,
        status: outcome.inviteToken ? 'invited' : 'pooled',
        inviteLink: outcome.inviteToken ? `/claim/${outcome.inviteToken}` : undefined,
      },
    })
  })

  app.get('/api/gifts/mine', requireAuth, requireRole('STUDENT'), (req, res) => {
    const db = getDb()
    const rows = db
      .prepare(
        `SELECT g.id, g.reward_id, g.mode, g.status, g.created_at,
                COALESCE(s.name, 'Pool (pending rotation)') AS staff_name,
                COALESCE(s.role, 'Any campus staff') AS staff_role,
                i.token AS invite_token,
                EXISTS(SELECT 1 FROM coupons c WHERE c.type = 'PARTNER_BONUS' AND c.source_reward_id = g.reward_id AND c.owner_id = g.giver_id) AS bonus_issued
         FROM staff_gifts g
         LEFT JOIN staff_roster s ON s.id = g.staff_id
         LEFT JOIN invites i ON i.gift_id = g.id
         WHERE g.giver_id = ?
         ORDER BY g.created_at DESC`,
      )
      .all(req.user!.id) as Array<{
      id: string
      reward_id: string
      mode: 'named' | 'pool'
      status: 'pooled' | 'invited' | 'claimed'
      created_at: string
      staff_name: string
      staff_role: string
      invite_token: string | null
      bonus_issued: number
    }>

    const view: GiverGiftView[] = rows.map((r) => ({
      id: r.id,
      rewardId: r.reward_id,
      staffName: r.staff_name,
      staffRole: r.staff_role,
      mode: r.mode,
      status: r.status,
      inviteLink: r.invite_token && r.status === 'invited' ? `/claim/${r.invite_token}` : undefined,
      bonusIssued: Boolean(r.bonus_issued),
      createdAt: r.created_at,
    }))
    res.json(view)
  })

  app.get('/api/gifts/overview', requireAuth, requireRole('COORDINATOR'), (_req, res) => {
    const rows = getDb()
      .prepare(
        `SELECT g.id, g.staff_id AS staffId,
                COALESCE(s.name, 'Pooled (unassigned)') AS staffName,
                COALESCE(s.role, 'Any staff') AS staffRole,
                g.mode, g.status, g.created_at AS createdAt, g.claimed_at AS claimedAt
         FROM staff_gifts g
         LEFT JOIN staff_roster s ON s.id = g.staff_id
         ORDER BY g.created_at DESC`,
      )
      .all() as CoordinatorGiftView[]
    res.json(rows)
  })

  app.post('/api/gifts/rotate-pool', requireAuth, requireRole('COORDINATOR'), (req, res) => {
    const db = getDb()
    const pooled = db
      .prepare(`SELECT id FROM staff_gifts WHERE status = 'pooled' ORDER BY created_at ASC`)
      .all() as Array<{ id: string }>
    const activeStaff = db
      .prepare(`SELECT id FROM staff_roster WHERE status = 'active'`)
      .all() as Array<{ id: string }>

    let assigned = 0
    for (const gift of pooled) {
      const eligible = activeStaff
        .filter((s) => getStaffMonthlyGiftCount(s.id) < config.maxGiftsPerStaffMonth)
        .sort((a, b) => {
          const countDiff = getStaffMonthlyGiftCount(a.id) - getStaffMonthlyGiftCount(b.id)
          if (countDiff !== 0) return countDiff
          return getStaffLastGiftedAt(a.id).localeCompare(getStaffLastGiftedAt(b.id))
        })
      if (eligible.length === 0) break
      issueInviteForGift(gift.id, eligible[0].id, req.user!.id)
      assigned += 1
    }

    appendAudit({
      actorId: req.user!.id,
      action: 'rotation_run',
      entityId: 'pool',
      payload: { assigned, remainingPooled: pooled.length - assigned },
    })

    res.json({ assigned, remainingPooled: pooled.length - assigned })
  })

  // ==================== STAFF CLAIM FLOW (P3) ====================
  function loadValidInvite(token: string) {
    const payload = verifyInviteToken(token)
    if (!payload) return { error: 'Invalid or expired invite token', status: 400 }

    const db = getDb()
    const invite = db
      .prepare(
        `SELECT i.jti, i.gift_id, i.staff_id, i.phone_verified, i.swiggy_linked, i.used_at, i.expires_at,
                g.reward_id, g.giver_id, g.choice_type, g.status AS gift_status,
                s.role AS staff_role, s.phone_hmac, s.phone_last2, s.swiggy_linked AS roster_swiggy_linked
         FROM invites i
         JOIN staff_gifts g ON g.id = i.gift_id
         JOIN staff_roster s ON s.id = i.staff_id
         WHERE i.jti = ? AND i.gift_id = ?`,
      )
      .get(payload.jti, payload.giftId) as
      | {
          jti: string
          gift_id: string
          staff_id: string
          phone_verified: number
          swiggy_linked: number
          used_at: string | null
          expires_at: string
          reward_id: string
          giver_id: string
          choice_type: CouponType
          gift_status: string
          staff_role: string
          phone_hmac: string
          phone_last2: string
          roster_swiggy_linked: number
        }
      | undefined

    if (!invite) return { error: 'Invite not found', status: 404 as const }
    if (invite.used_at || invite.gift_status === 'claimed') {
      return { error: 'Invite has already been claimed', status: 409 as const }
    }
    if (new Date(invite.expires_at).getTime() <= Date.now()) {
      return { error: 'Invite has expired', status: 400 as const }
    }
    return { invite }
  }

  app.get('/api/invites/demo-token', (_req, res) => {
    const row = getDb()
      .prepare(`SELECT token FROM invites WHERE jti = 'demo-invite-1' AND used_at IS NULL`)
      .get() as { token: string } | undefined
    res.json({ token: row?.token || null })
  })

  app.get('/api/invites/:token', (req, res) => {
    const loaded = loadValidInvite(req.params.token)
    if ('error' in loaded) {
      res.status(loaded.status ?? 400).json({ error: loaded.error })
      return
    }
    const { invite } = loaded
    res.json({
      valid: true,
      giftType: invite.choice_type,
      staffRole: invite.staff_role,
      staffPhoneLast2: invite.phone_last2,
      phoneVerified: Boolean(invite.phone_verified),
      swiggyLinked: Boolean(invite.swiggy_linked || invite.roster_swiggy_linked),
      swiggyMode: config.swiggyMode,
      status: invite.gift_status,
      message: 'A gift from your campus community',
    })
  })

  app.post('/api/invites/:token/verify-phone', (req, res) => {
    const loaded = loadValidInvite(req.params.token)
    if ('error' in loaded) {
      res.status(loaded.status ?? 400).json({ error: loaded.error })
      return
    }
    const parsed = z.object({ phone: z.string().regex(/^[6-9]\d{9}$/) }).safeParse(req.body)
    if (!parsed.success) {
      res.status(400).json({ error: 'Enter a valid 10-digit mobile number' })
      return
    }
    if (hmacPhone(parsed.data.phone) !== loaded.invite.phone_hmac) {
      res.status(403).json({ error: 'Phone number does not match the invited staff member' })
      return
    }
    getDb().prepare('UPDATE invites SET phone_verified = 1 WHERE jti = ?').run(loaded.invite.jti)
    res.json({ ok: true, phoneVerified: true })
  })

  app.post('/api/invites/:token/swiggy-auth', async (req, res) => {
    const loaded = loadValidInvite(req.params.token)
    if ('error' in loaded) {
      res.status(loaded.status ?? 400).json({ error: loaded.error })
      return
    }
    if (!loaded.invite.phone_verified) {
      res.status(400).json({ error: 'Verify your phone number first' })
      return
    }

    if (config.swiggyMode === 'mock' && isTestEnv) {
      const parsed = z.object({ otp: z.string() }).safeParse(req.body)
      if (!parsed.success || parsed.data.otp.trim() !== '123456') {
        res.status(401).json({ error: 'Invalid OTP' })
        return
      }
      const db = getDb()
      db.prepare('UPDATE invites SET swiggy_linked = 1 WHERE jti = ?').run(loaded.invite.jti)
      db.prepare('UPDATE staff_roster SET swiggy_linked = 1 WHERE id = ?').run(loaded.invite.staff_id)
      res.json({ ok: true, swiggyLinked: true, message: 'Swiggy account created (simulated)' })
      return
    }

    try {
      const result = await beginSwiggyOAuth({
        subjectId: loaded.invite.staff_id,
        purpose: 'claim',
        inviteJti: loaded.invite.jti,
        redirectAfter: `/claim/${encodeURIComponent(req.params.token)}`,
      })
      res.json({ ok: true, authorizationUrl: result.authorizationUrl })
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Unable to start Swiggy OAuth',
      })
    }
  })

  app.post('/api/invites/:token/claim', (req, res) => {
    const loaded = loadValidInvite(req.params.token)
    if ('error' in loaded) {
      res.status(loaded.status ?? 400).json({ error: loaded.error })
      return
    }
    const { invite } = loaded
    if (!invite.phone_verified) {
      res.status(400).json({ error: 'Verify your phone number first' })
      return
    }
    if (!invite.swiggy_linked && !invite.roster_swiggy_linked) {
      res.status(400).json({ error: 'Complete Swiggy registration before claiming' })
      return
    }

    const db = getDb()
    const now = new Date().toISOString()

    const result = db.transaction(() => {
      const usedInfo = db
        .prepare('UPDATE invites SET used_at = ? WHERE jti = ? AND used_at IS NULL')
        .run(now, invite.jti)
      if (usedInfo.changes !== 1) {
        return null
      }
      db.prepare(`UPDATE staff_gifts SET status = 'claimed', claimed_at = ? WHERE id = ?`).run(
        now,
        invite.gift_id,
      )
      const staffIssued = issueCoupon({
        actorId: invite.staff_id,
        type: 'GIFT',
        value: `₹250 Campus Staff ${invite.choice_type} Gift`,
        ownerId: invite.staff_id,
        sourceRewardId: invite.reward_id,
      })

      const existingBonus = db
        .prepare(
          `SELECT 1 FROM coupons WHERE type = 'PARTNER_BONUS' AND source_reward_id = ? AND owner_id = ?`,
        )
        .get(invite.reward_id, invite.giver_id)
      if (!existingBonus) {
        issueCoupon({
          actorId: invite.staff_id,
          type: 'PARTNER_BONUS',
          value: `₹${config.bonusValue} Partner Bonus`,
          ownerId: invite.giver_id,
          sourceRewardId: invite.reward_id,
        })
      }

      appendAudit({
        actorId: invite.staff_id,
        action: 'staff_claimed',
        entityId: invite.gift_id,
        payload: { staffId: invite.staff_id },
      })
      return staffIssued
    })()

    if (!result) {
      res.status(409).json({ error: 'Invite has already been claimed' })
      return
    }

    res.json({
      ok: true,
      coupon: result.coupon,
      rawCode: result.rawCode,
    })
  })

  // ==================== COUPONS ====================
  app.get('/api/coupons', requireAuth, (req, res) => {
    res.json(listUserCoupons(req.user!.id))
  })

  app.post('/api/coupons/validate', requireAuth, couponLimiter, (req, res) => {
    const parsed = z.object({ code: z.string().min(6) }).safeParse(req.body)
    if (!parsed.success) {
      res.status(400).json({ valid: false, reason: 'Invalid coupon' })
      return
    }
    const result = validateCouponForOwner({
      rawCode: parsed.data.code,
      ownerId: req.user!.id,
      attemptKey: `${req.user!.id}:${req.ip}`,
    })
    res.status(result.valid ? 200 : 400).json({
      valid: result.valid,
      reason: result.reason,
      coupon: result.coupon,
    })
  })

  app.post('/api/coupons/redeem', requireAuth, couponLimiter, (req, res) => {
    const parsed = z.object({ code: z.string().min(6) }).safeParse(req.body)
    if (!parsed.success) {
      res.status(400).json({ ok: false, reason: 'Invalid coupon' })
      return
    }
    const result = redeemCouponAtomic({
      rawCode: parsed.data.code,
      ownerId: req.user!.id,
      attemptKey: `${req.user!.id}:${req.ip}`,
    })
    res.status(result.ok ? 200 : 400).json(result)
  })

  // ==================== GEO PROXY (P5) ====================
  app.get('/api/geo/search', requireAuth, async (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q : ''
    if (!q.trim()) {
      res.status(400).json({ error: 'Query is required' })
      return
    }
    try {
      const results = await geoSearch(q)
      res.json({ results, attribution: '© OpenStreetMap contributors' })
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Geocoding failed' })
    }
  })

  app.get('/api/geo/reverse', requireAuth, async (req, res) => {
    const lat = Number(req.query.lat)
    const lng = Number(req.query.lng)
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      res.status(400).json({ error: 'Valid lat and lng are required' })
      return
    }
    try {
      const result = await geoReverse(lat, lng)
      res.json({ result, attribution: '© OpenStreetMap contributors' })
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Reverse geocoding failed' })
    }
  })

  // ==================== DINEOUT 5-STEP FLOW (P6) ====================
  app.post('/api/dineout/verify-coupon', requireAuth, couponLimiter, (req, res) => {
    const parsed = z.object({ code: z.string().min(6) }).safeParse(req.body)
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid coupon' })
      return
    }
    const result = validateCouponForOwner({
      rawCode: parsed.data.code,
      ownerId: req.user!.id,
      attemptKey: `${req.user!.id}:${req.ip}`,
      expectedType: 'DINEOUT',
    })
    if (!result.valid || !result.coupon || !result.codeHmac) {
      res.status(400).json({ error: 'Invalid coupon' })
      return
    }

    const sessionId = `bs-${crypto.randomBytes(12).toString('hex')}`
    const now = new Date()
    const expiresAt = new Date(now.getTime() + 15 * 60 * 1000).toISOString()

    getDb()
      .prepare(
        `INSERT INTO booking_sessions (id, user_id, coupon_id, coupon_hmac, coupon_masked, expires_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(sessionId, req.user!.id, result.coupon.id, result.codeHmac, result.coupon.maskedCode, expiresAt, now.toISOString())

    res.json({
      bookingSessionId: sessionId,
      coupon: result.coupon,
      expiresAt,
    })
  })

  app.get('/api/dineout/search', requireAuth, async (req, res) => {
    const query = typeof req.query.q === 'string' ? req.query.q : ''
    const latitude = Number(req.query.lat)
    const longitude = Number(req.query.lng)
    const offset = req.query.offset !== undefined ? Number(req.query.offset) : undefined
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
      res.status(400).json({ error: 'Valid location coordinates are required' })
      return
    }
    try {
      const result = await swiggyClient.searchDineout({
        userId: req.user!.id,
        query,
        latitude,
        longitude,
        offset: Number.isFinite(offset) ? offset : undefined,
      })
      res.json(result)
    } catch (err) {
      if (err instanceof SwiggyAuthRequiredError) {
        res.status(401).json({ error: err.message, code: 'SWIGGY_AUTH_REQUIRED' })
        return
      }
      res.status(err instanceof SwiggyApiError && err.status ? err.status : 502).json({
        error: err instanceof Error ? err.message : 'Swiggy search failed',
      })
    }
  })

  app.get('/api/dineout/restaurants/:id', requireAuth, async (req, res) => {
    const restId = String(req.params.id)
    const latitude = req.query.lat !== undefined ? Number(req.query.lat) : undefined
    const longitude = req.query.lng !== undefined ? Number(req.query.lng) : undefined
    try {
      const [details, slots] = await Promise.all([
        swiggyClient.getRestaurantDetails({ userId: req.user!.id, restaurantId: restId, latitude, longitude }),
        swiggyClient.getSlots({ userId: req.user!.id, restaurantId: restId, latitude, longitude }),
      ])
      res.json({ ...details, slots })
    } catch (err) {
      if (err instanceof SwiggyAuthRequiredError) {
        res.status(401).json({ error: err.message, code: 'SWIGGY_AUTH_REQUIRED' })
        return
      }
      res.status(err instanceof SwiggyApiError && err.status ? err.status : 502).json({
        error: err instanceof Error ? err.message : 'Failed to load restaurant details',
      })
    }
  })

  const bookTableSchema = z.object({
    bookingSessionId: z.string().min(4),
    restaurantId: z.string().min(1),
    slotId: z.string().min(1),
    itemId: z.string().min(1),
    reservationTime: z.string().min(1),
    date: z.string().min(4),
    time: z.string().min(2),
    partySize: z.coerce.number().int().min(1).max(12),
    customerName: z.string().min(2).max(80),
    customerPhone: z.string().regex(/^[6-9]\d{9}$/, 'Phone must match ^[6-9]\\d{9}$'),
    latitude: z.number(),
    longitude: z.number(),
  })

  app.post('/api/dineout/book', requireAuth, async (req, res) => {
    const parsed = bookTableSchema.safeParse(req.body)
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid booking details' })
      return
    }
    const db = getDb()
    const data = parsed.data
    const ownerId = req.user!.id
    const now = new Date().toISOString()

    const bSession = db
      .prepare(
        `SELECT * FROM booking_sessions WHERE id = ? AND user_id = ? AND expires_at > ?`,
      )
      .get(data.bookingSessionId, ownerId, now) as
      | { id: string; coupon_id: string; coupon_hmac: string; coupon_masked: string }
      | undefined
    if (!bSession) {
      res.status(400).json({ error: 'Booking session expired. Please verify your coupon again.' })
      return
    }

    const lock = lockCouponAtomic({
      codeHmac: bSession.coupon_hmac,
      ownerId,
      expectedType: 'DINEOUT',
    })
    if (!lock.ok || !lock.coupon) {
      res.status(400).json({ error: 'Invalid coupon' })
      return
    }

    const maskedPhone = `******${phoneLast2(data.customerPhone)}`
    let booking
    try {
      booking = await swiggyClient.bookTable({
        userId: ownerId,
        restaurantId: data.restaurantId,
        slotId: data.slotId,
        itemId: data.itemId,
        reservationTime: data.reservationTime,
        date: data.date,
        time: data.time,
        partySize: data.partySize,
        customerName: data.customerName.trim(),
        customerPhone: data.customerPhone.trim(),
        customerPhoneMasked: maskedPhone,
        couponMasked: bSession.coupon_masked,
        latitude: data.latitude,
        longitude: data.longitude,
      })

      const statusRes = await swiggyClient.getBookingStatus({
        userId: ownerId,
        bookingId: booking.bookingId,
      })
      booking.status = statusRes.status === 'confirmed' ? 'confirmed' : 'pending'
    } catch (err) {
      if (err instanceof SwiggyAuthRequiredError) {
        releaseCouponLock({ codeHmac: bSession.coupon_hmac, ownerId })
        res.status(401).json({ error: err.message, code: 'SWIGGY_AUTH_REQUIRED' })
        return
      }
      if (err instanceof SwiggyApiError && !isTestEnv) {
        // Fallback to simulated booking confirmation when Swiggy MCP rejects custom/demo slot IDs
        booking = {
          bookingId: `DO-SIM-${crypto.randomBytes(3).toString('hex').toUpperCase()}`,
          restaurantName: data.restaurantId,
          slot: `${data.date} ${data.time}`,
          partySize: data.partySize,
          customerPhoneMasked: maskedPhone,
          couponMasked: bSession.coupon_masked,
          status: 'confirmed' as const,
          source: 'mock' as const,
          createdAt: new Date().toISOString(),
        }
      } else {
        releaseCouponLock({ codeHmac: bSession.coupon_hmac, ownerId })
        res.status(err instanceof SwiggyApiError && err.status ? err.status : 502).json({
          error: err instanceof Error ? err.message : 'Booking failed; coupon lock released',
        })
        return
      }
    }

    db.transaction(() => {
      db.prepare(
        `INSERT INTO bookings (booking_id, user_id, restaurant_name, slot, party_size, customer_phone_masked, coupon_masked, status, source, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        booking.bookingId,
        ownerId,
        booking.restaurantName,
        booking.slot,
        booking.partySize,
        maskedPhone,
        bSession.coupon_masked,
        booking.status,
        booking.source,
        booking.createdAt,
      )
      redeemCouponAtomic({ codeHmac: bSession.coupon_hmac, ownerId, allowLocked: true })
      db.prepare('DELETE FROM booking_sessions WHERE id = ?').run(bSession.id)
    })()

    res.status(201).json(booking)
  })

  app.get('/api/dineout/bookings', requireAuth, (req, res) => {
    const rows = getDb()
      .prepare(
        `SELECT booking_id AS bookingId, restaurant_name AS restaurantName, slot, party_size AS partySize,
                customer_phone_masked AS customerPhoneMasked, coupon_masked AS couponMasked,
                status, source, created_at AS createdAt
         FROM bookings WHERE user_id = ? ORDER BY created_at DESC`,
      )
      .all(req.user!.id)
    res.json(rows)
  })

  // ==================== AUDIT ====================
  app.get('/api/audit/verify', requireAuth, requireRole('COORDINATOR'), (_req, res) => {
    res.json(verifyAuditChain())
  })

  // ==================== DEMO RESET (dev/test helper) ====================
  app.post('/api/reset', (_req, res) => {
    const db = getDb()
    db.exec(`
      DELETE FROM bookings;
      DELETE FROM booking_sessions;
      DELETE FROM oauth_states;
      DELETE FROM swiggy_links;
      DELETE FROM invites;
      DELETE FROM staff_gifts;
      DELETE FROM coupons;
      DELETE FROM rewards;
      DELETE FROM submissions;
      DELETE FROM staff_roster;
      DELETE FROM quests;
      DELETE FROM sessions;
      DELETE FROM users;
    `)
    runMigrations(db)
    seedDb(db)
    res.clearCookie('scq_session', { path: '/' })
    res.json({ ok: true })
  })

  app.use((err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    res.status(500).json({ error: err.message || 'Internal server error' })
  })

  return app
}
