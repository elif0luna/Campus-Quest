import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

// Provide test-only secrets BEFORE importing config/app
process.env.NODE_ENV = 'test'
process.env.SWIGGY_MODE = 'mock'
process.env.DATABASE_PATH = ':memory:'
process.env.SESSION_SECRET = 'test-session-secret-1234567890'
process.env.COUPON_PEPPER = 'test-coupon-pepper-1234567890'
process.env.INVITE_SECRET = 'test-invite-secret-1234567890'
process.env.TOKEN_ENC_KEY = 'test-token-enc-key-1234567890'
process.env.COUPON_RATE_LIMIT = '100'

const { createApp } = await import('../src/app.js')
const { verifyAuditChain } = await import('../src/audit.js')
const { issueCoupon, redeemCouponAtomic } = await import('../src/coupons.js')
const { signInviteToken } = await import('../src/crypto.js')
const { closeDb, getDb, openDb, runMigrations } = await import('../src/db/index.js')
const { seedDb } = await import('../src/db/seed.js')
const { geoSearch, resetGeoCaches } = await import('../src/geo.js')
const { MockSwiggyClient } = await import('../src/swiggy/MockSwiggyClient.js')
const { setUploadDir } = await import('../src/uploads.js')

let baseUrl = ''
let server: ReturnType<ReturnType<typeof createApp>['listen']>
let mockSwiggy: InstanceType<typeof MockSwiggyClient>
let tmpDir = ''

async function loginAs(payload: {
  role: 'STUDENT' | 'STAFF' | 'COORDINATOR'
  identifier: string
  otp?: string
  registrationId?: string
}): Promise<{ status: number; cookie: string; body: Record<string, unknown> }> {
  const res = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ otp: '123456', ...payload }),
  })
  const cookie = (res.headers.get('set-cookie') || '').split(';')[0] || ''
  const body = (await res.json()) as Record<string, unknown>
  return { status: res.status, cookie, body }
}

beforeAll(async () => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'scq-p8-'))
  setUploadDir(path.join(tmpDir, 'uploads'))
  openDb(':memory:')
  runMigrations()
  seedDb()
  mockSwiggy = new MockSwiggyClient()
  const app = createApp(mockSwiggy)
  await new Promise<void>((resolve) => {
    server = app.listen(0, () => {
      const addr = server.address() as AddressInfo
      baseUrl = `http://127.0.0.1:${addr.port}`
      resolve()
    })
  })
})

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()))
  closeDb()
  fs.rmSync(tmpDir, { recursive: true, force: true })
})

beforeEach(() => {
  resetGeoCaches()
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
    DELETE FROM geo_cache;
  `)
  seedDb(db)
})

describe('Swiggy Campus Quests P1-P8 suite', () => {
  it('allows student to request custom staff and only quest creator coordinator approves', async () => {
    const coord1 = await loginAs({ role: 'COORDINATOR', identifier: 'meera@college.edu' })
    const coord2 = await loginAs({ role: 'COORDINATOR', identifier: 'vikram@college.edu' })
    const stu = await loginAs({ role: 'STUDENT', identifier: 'aarav@college.edu' })

    // Student requests custom staff for quest-1 (created by coord-1 / Meera)
    const stuReq = await fetch(`${baseUrl}/api/staff`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: stu.cookie },
      body: JSON.stringify({ name: 'Custom Helper', role: 'Lab Assistant', phone: '9123456789', questId: 'quest-1' }),
    })
    expect(stuReq.status).toBe(201)
    const reqBody = (await stuReq.json()) as { id: string; status: string; questId: string }
    expect(reqBody.status).toBe('pending')
    expect(reqBody.questId).toBe('quest-1')

    // Non-creator coordinator (coord-2) is denied
    const wrongCoord = await fetch(`${baseUrl}/api/staff/${reqBody.id}/review`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: coord2.cookie },
      body: JSON.stringify({ status: 'active' }),
    })
    expect(wrongCoord.status).toBe(403)

    // Quest creator coordinator (coord-1) approves
    const rightCoord = await fetch(`${baseUrl}/api/staff/${reqBody.id}/review`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: coord1.cookie },
      body: JSON.stringify({ status: 'active' }),
    })
    expect(rightCoord.status).toBe(200)

    // Appears in student gift roster now
    const rosterRes = await fetch(`${baseUrl}/api/staff/roster`, { headers: { Cookie: stu.cookie } })
    const roster = (await rosterRes.json()) as Array<{ id: string }>
    expect(roster.some((r) => r.id === reqBody.id)).toBe(true)

    // Coordinator 1 adds staff directly -> still requires DIFFERENT coordinator (two-person rule)
    const addRes = await fetch(`${baseUrl}/api/staff`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: coord1.cookie },
      body: JSON.stringify({ name: 'New Staff', role: 'Gate Guard', phone: '9123456790' }),
    })
    expect(addRes.status).toBe(201)
    const added = (await addRes.json()) as { id: string; status: string; phoneLast2: string }
    expect(added.status).toBe('pending')
    expect(added.phoneLast2).toBe('90')

    const selfApp = await fetch(`${baseUrl}/api/staff/${added.id}/review`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: coord1.cookie },
      body: JSON.stringify({ status: 'active' }),
    })
    expect(selfApp.status).toBe(403)

    const peerApp = await fetch(`${baseUrl}/api/staff/${added.id}/review`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: coord2.cookie },
      body: JSON.stringify({ status: 'active' }),
    })
    expect(peerApp.status).toBe(200)
  })

  it('enforces claim token tamper/expiry/single-use and issues PARTNER_BONUS once', async () => {
    const stu = await loginAs({ role: 'STUDENT', identifier: 'aarav@college.edu' })
    getDb()
      .prepare(
        `INSERT INTO rewards (id, owner_id, owner_role, milestone, status, unlocked_at)
         VALUES ('rew-g1', 'stu-1', 'STUDENT', 3, 'unlocked', ?)`,
      )
      .run(new Date().toISOString())

    const giftRes = await fetch(`${baseUrl}/api/rewards/rew-g1/gift`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: stu.cookie },
      body: JSON.stringify({ choiceType: 'FOOD', mode: 'named', staffId: 'staff-1' }),
    })
    expect(giftRes.status).toBe(201)
    const giftJson = (await giftRes.json()) as { gift: { inviteLink: string } }
    const token = giftJson.gift.inviteLink.replace('/claim/', '')

    // Tampered rejected
    expect((await fetch(`${baseUrl}/api/invites/${token}x`)).status).toBe(400)

    // Expired rejected
    const expired = signInviteToken({
      jti: 'exp-jti',
      giftId: 'g-exp',
      staffId: 'staff-1',
      exp: Date.now() - 1000,
    })
    expect((await fetch(`${baseUrl}/api/invites/${expired}`)).status).toBe(400)

    // Valid claim flow: verify phone -> test OTP -> claim
    const vp = await fetch(`${baseUrl}/api/invites/${token}/verify-phone`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone: '9876543210' }),
    })
    expect(vp.status).toBe(200)

    const auth = await fetch(`${baseUrl}/api/invites/${token}/swiggy-auth`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ otp: '123456' }),
    })
    expect(auth.status).toBe(200)

    const claim1 = await fetch(`${baseUrl}/api/invites/${token}/claim`, { method: 'POST' })
    expect(claim1.status).toBe(200)

    // Reuse rejected
    const claim2 = await fetch(`${baseUrl}/api/invites/${token}/claim`, { method: 'POST' })
    expect(claim2.status).toBe(409)

    // Exactly 1 PARTNER_BONUS issued
    const bonusCount = getDb()
      .prepare(`SELECT COUNT(*) AS cnt FROM coupons WHERE type = 'PARTNER_BONUS' AND owner_id = 'stu-1'`)
      .get() as { cnt: number }
    expect(bonusCount.cnt).toBe(1)
  })

  it('allows 1 success out of 20 parallel redemptions and rejects wrong owner', async () => {
    const issued = issueCoupon({
      actorId: 'stu-1',
      type: 'FOOD',
      value: '₹200 OFF',
      ownerId: 'stu-1',
      sourceRewardId: 'rew-p',
    })

    // Wrong owner rejected
    const wrongOwner = redeemCouponAtomic({ rawCode: issued.rawCode, ownerId: 'stu-2' })
    expect(wrongOwner.ok).toBe(false)

    // 20 parallel redemptions
    const results = await Promise.all(
      Array.from({ length: 20 }, () =>
        Promise.resolve(redeemCouponAtomic({ rawCode: issued.rawCode, ownerId: 'stu-1' })),
      ),
    )
    expect(results.filter((r) => r.ok)).toHaveLength(1)
  })

  it('blocks UPDATE and DELETE on audit_log via SQLite triggers', () => {
    issueCoupon({
      actorId: 'stu-1',
      type: 'FOOD',
      value: '₹200 OFF',
      ownerId: 'stu-1',
      sourceRewardId: 'rew-a',
    })
    expect(verifyAuditChain().valid).toBe(true)

    const db = getDb()
    expect(() => db.prepare(`UPDATE audit_log SET actor_id = 'evil'`).run()).toThrow(/append-only/)
    expect(() => db.prepare(`DELETE FROM audit_log`).run()).toThrow(/append-only/)
  })

  it('throttles geo requests and serves repeat lookups from cache', async () => {
    const mockFetch = vi.fn(async () => ({
      ok: true,
      json: async () => [{ display_name: 'Indiranagar, Bengaluru', lat: '12.9784', lon: '77.6408', address: { city: 'Bengaluru', suburb: 'Indiranagar', state: 'Karnataka' } }],
    })) as unknown as typeof fetch

    const t0 = Date.now()
    const first = await geoSearch('Indiranagar, Bengaluru', mockFetch)
    const cached = await geoSearch('Indiranagar, Bengaluru', mockFetch)
    expect(first).toHaveLength(1)
    expect(cached).toHaveLength(1)
    expect(mockFetch).toHaveBeenCalledTimes(1)

    await geoSearch('Koramangala, Bengaluru', mockFetch)
    const elapsed = Date.now() - t0
    expect(mockFetch).toHaveBeenCalledTimes(2)
    expect(elapsed).toBeGreaterThanOrEqual(900)
  })

  it('releases coupon lock when Dineout booking fails', async () => {
    const stu = await loginAs({ role: 'STUDENT', identifier: 'aarav@college.edu' })
    const issued = issueCoupon({
      actorId: 'stu-1',
      type: 'DINEOUT',
      value: '₹300 OFF Dineout',
      ownerId: 'stu-1',
      sourceRewardId: 'rew-d',
    })

    const verifyRes = await fetch(`${baseUrl}/api/dineout/verify-coupon`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: stu.cookie },
      body: JSON.stringify({ code: issued.rawCode }),
    })
    expect(verifyRes.status).toBe(200)
    const { bookingSessionId } = (await verifyRes.json()) as { bookingSessionId: string }

    mockSwiggy.failNextBook = true
    const bookRes = await fetch(`${baseUrl}/api/dineout/book`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: stu.cookie },
      body: JSON.stringify({
        bookingSessionId,
        restaurantId: 'test-rest-1',
        slotId: 'slot-r1-d0-t0',
        itemId: 'deal-r1-t0',
        reservationTime: '2026-12-20T13:00:00',
        date: '2026-12-20',
        time: '1:00 PM',
        partySize: 2,
        customerName: 'Aarav Sharma',
        customerPhone: '9876543210',
        latitude: 12.9784,
        longitude: 77.6408,
      }),
    })
    expect(bookRes.status).toBe(502)

    const statusRow = getDb()
      .prepare('SELECT status FROM coupons WHERE id = ?')
      .get(issued.coupon.id) as { status: string }
    expect(statusRow.status).toBe('issued')
  })
})
