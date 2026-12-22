import crypto from 'node:crypto'
import type {
  CouponStatus,
  CouponType,
  CouponView,
  IssuedCouponResult,
} from '../../shared/types.js'
import { appendAudit } from './audit.js'
import { config } from './config.js'
import { getDb } from './db/index.js'

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
const MAX_FAILED_ATTEMPTS = 5
const LOCKOUT_MS = 15 * 60 * 1000

const failedAttempts = new Map<string, { count: number; lockedUntil: number }>()

interface CouponDbRow {
  id: string
  code_hmac: string
  masked_code: string
  owner_id: string
  type: CouponType
  value: string
  status: CouponStatus
  source_reward_id: string
  expires_at: string
  created_at: string
}

export function resetCouponLockouts(): void {
  failedAttempts.clear()
}

export function hashCouponCode(rawCode: string): string {
  const normalized = rawCode.trim().toUpperCase()
  return crypto.createHmac('sha256', config.couponPepper).update(normalized).digest('hex')
}

function randomBase32Segment(length: number): string {
  const bytes = crypto.randomBytes(length)
  let out = ''
  for (let i = 0; i < length; i++) {
    out += BASE32_ALPHABET[bytes[i] % BASE32_ALPHABET.length]
  }
  return out
}

function toView(row: CouponDbRow): CouponView {
  return {
    id: row.id,
    maskedCode: row.masked_code,
    type: row.type,
    value: row.value,
    ownerId: row.owner_id,
    status: row.status,
    expiresAt: row.expires_at,
    sourceRewardId: row.source_reward_id,
    simulated: true,
  }
}

export function listUserCoupons(ownerId: string): CouponView[] {
  const db = getDb()
  const rows = db
    .prepare('SELECT * FROM coupons WHERE owner_id = ? ORDER BY created_at DESC')
    .all(ownerId) as CouponDbRow[]
  return rows.map(toView)
}

export function issueCoupon(params: {
  actorId: string
  type: CouponType
  value: string
  ownerId: string
  sourceRewardId: string
}): IssuedCouponResult {
  const db = getDb()
  const expiresAt = new Date(Date.now() + config.couponTtlDays * 24 * 60 * 60 * 1000).toISOString()
  const now = new Date().toISOString()

  for (let attempt = 0; attempt < 100; attempt++) {
    const seg1 = randomBase32Segment(4)
    const seg2 = randomBase32Segment(4)
    const seg3 = randomBase32Segment(4)
    const rawCode = `CQ-${seg1}-${seg2}-${seg3}`
    const codeHmac = hashCouponCode(rawCode)
    const maskedCode = `CQ-****-****-${seg3}`

    const existing = db.prepare('SELECT 1 FROM coupons WHERE code_hmac = ?').get(codeHmac)
    if (existing) continue

    const id = `cpn-${crypto.randomBytes(6).toString('hex')}`
    db.prepare(`
      INSERT INTO coupons (id, code_hmac, masked_code, owner_id, type, value, status, source_reward_id, expires_at, created_at)
      VALUES (?, ?, ?, ?, ?, ?, 'issued', ?, ?, ?)
    `).run(id, codeHmac, maskedCode, params.ownerId, params.type, params.value, params.sourceRewardId, expiresAt, now)

    appendAudit({
      actorId: params.actorId,
      action: 'coupon_issued',
      entityId: id,
      payload: { type: params.type, ownerId: params.ownerId, sourceRewardId: params.sourceRewardId },
    })

    return {
      rawCode,
      coupon: {
        id,
        maskedCode,
        type: params.type,
        value: params.value,
        ownerId: params.ownerId,
        status: 'issued',
        expiresAt,
        sourceRewardId: params.sourceRewardId,
        simulated: true,
      },
    }
  }
  throw new Error('Unable to generate unique coupon code')
}

export function checkAttemptLockout(key: string): boolean {
  const state = failedAttempts.get(key)
  if (!state) return false
  if (state.lockedUntil > Date.now()) return true
  if (state.lockedUntil !== 0 && state.lockedUntil <= Date.now()) {
    failedAttempts.delete(key)
  }
  return false
}

function recordFailure(key: string): void {
  const current = failedAttempts.get(key) ?? { count: 0, lockedUntil: 0 }
  const count = current.count + 1
  failedAttempts.set(key, {
    count,
    lockedUntil: count >= MAX_FAILED_ATTEMPTS ? Date.now() + LOCKOUT_MS : 0,
  })
}

function clearFailures(key: string): void {
  failedAttempts.delete(key)
}

export function validateCouponForOwner(params: {
  rawCode: string
  ownerId: string
  attemptKey?: string
  expectedType?: CouponType
}): { valid: boolean; reason?: string; coupon?: CouponView; codeHmac?: string } {
  if (params.attemptKey && checkAttemptLockout(params.attemptKey)) {
    return { valid: false, reason: 'Invalid coupon' }
  }

  const db = getDb()
  const codeHmac = hashCouponCode(params.rawCode)
  const now = new Date().toISOString()

  const row = db
    .prepare(
      `SELECT * FROM coupons
       WHERE code_hmac = ? AND owner_id = ? AND status = 'issued' AND expires_at > ?`,
    )
    .get(codeHmac, params.ownerId, now) as CouponDbRow | undefined

  if (!row || (params.expectedType && row.type !== params.expectedType)) {
    if (params.attemptKey) recordFailure(params.attemptKey)
    return { valid: false, reason: 'Invalid coupon' }
  }

  if (params.attemptKey) clearFailures(params.attemptKey)
  return { valid: true, coupon: toView(row), codeHmac }
}

/**
 * Atomic transactional coupon redemption via single conditional UPDATE.
 */
export function redeemCouponAtomic(params: {
  rawCode?: string
  codeHmac?: string
  ownerId: string
  attemptKey?: string
  allowLocked?: boolean
}): { ok: boolean; reason?: string; coupon?: CouponView } {
  if (params.attemptKey && checkAttemptLockout(params.attemptKey)) {
    return { ok: false, reason: 'Invalid coupon' }
  }

  const codeHmac = params.codeHmac ?? (params.rawCode ? hashCouponCode(params.rawCode) : '')
  if (!codeHmac) {
    if (params.attemptKey) recordFailure(params.attemptKey)
    return { ok: false, reason: 'Invalid coupon' }
  }

  const db = getDb()
  const now = new Date().toISOString()

  const tx = db.transaction(() => {
    const info = params.allowLocked
      ? db
          .prepare(
            `UPDATE coupons SET status = 'redeemed'
             WHERE code_hmac = ? AND owner_id = ? AND status IN ('issued', 'locked') AND expires_at > ?`,
          )
          .run(codeHmac, params.ownerId, now)
      : db
          .prepare(
            `UPDATE coupons SET status = 'redeemed'
             WHERE code_hmac = ? AND owner_id = ? AND status = 'issued' AND expires_at > ?`,
          )
          .run(codeHmac, params.ownerId, now)

    if (info.changes !== 1) {
      return null
    }
    const row = db
      .prepare('SELECT * FROM coupons WHERE code_hmac = ?')
      .get(codeHmac) as CouponDbRow
    appendAudit({
      actorId: params.ownerId,
      action: 'coupon_redeemed',
      entityId: row.id,
      payload: { type: row.type },
    })
    return row
  })

  const updated = tx()
  if (!updated) {
    if (params.attemptKey) recordFailure(params.attemptKey)
    return { ok: false, reason: 'Invalid coupon' }
  }
  if (params.attemptKey) clearFailures(params.attemptKey)
  return { ok: true, coupon: toView(updated) }
}

export function lockCouponAtomic(params: {
  codeHmac: string
  ownerId: string
  expectedType?: CouponType
}): { ok: boolean; reason?: string; coupon?: CouponView } {
  const db = getDb()
  const now = new Date().toISOString()

  const tx = db.transaction(() => {
    const info = params.expectedType
      ? db
          .prepare(
            `UPDATE coupons SET status = 'locked'
             WHERE code_hmac = ? AND owner_id = ? AND type = ? AND status = 'issued' AND expires_at > ?`,
          )
          .run(params.codeHmac, params.ownerId, params.expectedType, now)
      : db
          .prepare(
            `UPDATE coupons SET status = 'locked'
             WHERE code_hmac = ? AND owner_id = ? AND status = 'issued' AND expires_at > ?`,
          )
          .run(params.codeHmac, params.ownerId, now)

    if (info.changes !== 1) {
      return null
    }
    const row = db
      .prepare('SELECT * FROM coupons WHERE code_hmac = ?')
      .get(params.codeHmac) as CouponDbRow
    appendAudit({
      actorId: params.ownerId,
      action: 'coupon_locked',
      entityId: row.id,
      payload: { type: row.type },
    })
    return row
  })

  const locked = tx()
  if (!locked) {
    return { ok: false, reason: 'Invalid coupon' }
  }
  return { ok: true, coupon: toView(locked) }
}

export function releaseCouponLock(params: { codeHmac: string; ownerId: string }): void {
  const db = getDb()
  db.prepare(
    `UPDATE coupons SET status = 'issued' WHERE code_hmac = ? AND owner_id = ? AND status = 'locked'`,
  ).run(params.codeHmac, params.ownerId)
}
