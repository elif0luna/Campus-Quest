import crypto from 'node:crypto'
import type { AuditVerifyResult } from '../../shared/types.js'
import { getDb } from './db/index.js'

export type AuditAction =
  | 'quest_created'
  | 'submission_approved'
  | 'submission_rejected'
  | 'reward_unlocked'
  | 'reward_kept'
  | 'reward_gifted'
  | 'invite_issued'
  | 'staff_claimed'
  | 'staff_added'
  | 'staff_approved'
  | 'staff_rejected'
  | 'coupon_issued'
  | 'coupon_locked'
  | 'coupon_redeemed'
  | 'rotation_run'

interface AuditRow {
  seq: number
  ts: string
  actor_id: string
  action: string
  entity_id: string
  payload_hash: string
  prev_hash: string
  hash: string
}

function computeHash(
  prevHash: string,
  body: { ts: string; actorId: string; action: string; entityId: string; payloadHash: string },
): string {
  return crypto
    .createHash('sha256')
    .update(prevHash + JSON.stringify(body))
    .digest('hex')
}

export function appendAudit(params: {
  actorId: string
  action: AuditAction
  entityId: string
  payload: Record<string, unknown>
}): void {
  const db = getDb()
  const last = db
    .prepare('SELECT hash FROM audit_log ORDER BY seq DESC LIMIT 1')
    .get() as { hash: string } | undefined

  const prevHash = last ? last.hash : 'GENESIS'
  const ts = new Date().toISOString()
  const payloadHash = crypto
    .createHash('sha256')
    .update(JSON.stringify(params.payload))
    .digest('hex')

  const body = {
    ts,
    actorId: params.actorId,
    action: params.action,
    entityId: params.entityId,
    payloadHash,
  }
  const hash = computeHash(prevHash, body)

  db.prepare(`
    INSERT INTO audit_log (ts, actor_id, action, entity_id, payload_hash, prev_hash, hash)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(ts, params.actorId, params.action, params.entityId, payloadHash, prevHash, hash)
}

export function verifyAuditChain(): AuditVerifyResult {
  const db = getDb()
  const rows = db
    .prepare('SELECT seq, ts, actor_id, action, entity_id, payload_hash, prev_hash, hash FROM audit_log ORDER BY seq ASC')
    .all() as AuditRow[]

  let expectedPrev = 'GENESIS'
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]
    if (row.prev_hash !== expectedPrev) {
      return { valid: false, count: rows.length, brokenAt: row.seq }
    }
    const expectedHash = computeHash(row.prev_hash, {
      ts: row.ts,
      actorId: row.actor_id,
      action: row.action,
      entityId: row.entity_id,
      payloadHash: row.payload_hash,
    })
    if (row.hash !== expectedHash) {
      return { valid: false, count: rows.length, brokenAt: row.seq }
    }
    expectedPrev = row.hash
  }
  return { valid: true, count: rows.length }
}
