import React, { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import type {
  CouponType,
  GiverGiftView,
  PublicStaffOption,
  Reward,
  StaffRosterEntry,
} from '../../../shared/types'
import { useAuth } from '../context/AuthContext'
import { api, type QuestWithStatus } from '../services/api'
import { copyToClipboard } from '../utils/copy'

type KeepType = 'FOOD' | 'DINEOUT' | 'INSTAMART' | 'EVENTS'
type GiftType = 'FOOD' | 'DINEOUT' | 'INSTAMART'

export const RewardsPage: React.FC = () => {
  const { user, revision, bumpRevision } = useAuth()
  const [rewards, setRewards] = useState<Reward[]>([])
  const [roster, setRoster] = useState<PublicStaffOption[]>([])
  const [quests, setQuests] = useState<QuestWithStatus[]>([])
  const [myStaffRequests, setMyStaffRequests] = useState<StaffRosterEntry[]>([])
  const [myGifts, setMyGifts] = useState<GiverGiftView[]>([])

  const [keepChoice, setKeepChoice] = useState<KeepType>('DINEOUT')
  const [giftChoice, setGiftChoice] = useState<GiftType>('FOOD')
  const [giftMode, setGiftMode] = useState<'named' | 'pool'>('named')
  const [selectedStaffId, setSelectedStaffId] = useState('')
  const [onceCoupon, setOnceCoupon] = useState<{ code: string; type: CouponType } | null>(null)
  const [copiedToast, setCopiedToast] = useState<string | null>(null)

  const [reqStaffName, setReqStaffName] = useState('')
  const [reqStaffRole, setReqStaffRole] = useState('')
  const [reqStaffPhone, setReqStaffPhone] = useState('')
  const [reqQuestId, setReqQuestId] = useState('')

  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setError(null)
    const giftsPromise = user?.role === 'STUDENT' ? api.getMyGifts() : Promise.resolve([])
    const myStaffPromise = user?.role === 'STUDENT' ? api.getMyStaffRequests() : Promise.resolve([])
    const questsPromise = user?.role === 'STUDENT' ? api.getQuests() : Promise.resolve([])
    Promise.all([api.getRewards(), api.getStaffRoster(), giftsPromise, myStaffPromise, questsPromise])
      .then(([rew, staff, gifts, staffReqs, qList]) => {
        if (cancelled) return
        setRewards(rew)
        setRoster(staff)
        if (!selectedStaffId && staff[0]) setSelectedStaffId(staff[0].id)
        setMyGifts(gifts)
        setMyStaffRequests(staffReqs)
        setQuests(qList)
        if (!reqQuestId && qList[0]) setReqQuestId(qList[0].id)
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Failed to load rewards')
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [user?.role, revision, selectedStaffId, reqQuestId])

  const handleCopy = async (text: string, type: CouponType) => {
    const ok = await copyToClipboard(text)
    if (ok) {
      setCopiedToast(
        type === 'DINEOUT'
          ? 'Copied! Paste this code in Dineout Booking to verify against the database.'
          : `Copied! Demo code ready for ${type}.`,
      )
      setTimeout(() => setCopiedToast(null), 3500)
    }
  }

  const handleRedeemNow = async (code: string) => {
    setBusy(true)
    setError(null)
    setMessage(null)
    try {
      const res = await api.redeemCoupon(code)
      if (res.ok) {
        setMessage(`Coupon redeemed (${res.coupon?.maskedCode})!`)
        setOnceCoupon(null)
        bumpRevision()
      } else {
        setError(res.reason || 'Could not redeem coupon')
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not redeem coupon')
    } finally {
      setBusy(false)
    }
  }

  const handleKeep = async (rewardId: string) => {
    setBusy(true)
    setError(null)
    setMessage(null)
    setOnceCoupon(null)
    try {
      const res = await api.keepReward(rewardId, keepChoice)
      setOnceCoupon({ code: res.rawCode, type: res.coupon.type })
      setMessage(`Coupon issued (${res.coupon.type}). Copy or redeem the code now — it is shown once!`)
      bumpRevision()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not keep reward')
    } finally {
      setBusy(false)
    }
  }

  const handleGift = async (rewardId: string) => {
    setBusy(true)
    setError(null)
    setMessage(null)
    setOnceCoupon(null)
    try {
      const res = await api.giftReward(rewardId, {
        choiceType: giftChoice,
        mode: giftMode,
        staffId: giftMode === 'named' ? selectedStaffId : undefined,
      })
      setMessage(
        res.gift.inviteLink
          ? `Gift invite created! Share link: ${window.location.origin}${res.gift.inviteLink}`
          : 'Gift added to pool for coordinator rotation.',
      )
      bumpRevision()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not gift reward')
    } finally {
      setBusy(false)
    }
  }

  const handleRequestCustomStaff = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    setMessage(null)
    try {
      const added = await api.addStaff({
        name: reqStaffName.trim(),
        role: reqStaffRole.trim(),
        phone: reqStaffPhone.trim(),
        questId: reqQuestId || undefined,
      })
      setReqStaffName('')
      setReqStaffRole('')
      setReqStaffPhone('')
      setMessage(
        `Request submitted for "${added.name}". The coordinator who created the selected quest can approve it.`,
      )
      bumpRevision()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not submit staff request')
    } finally {
      setBusy(false)
    }
  }

  if (loading) return <div className="card">Loading rewards...</div>

  const unlocked = rewards.filter((r) => r.status === 'unlocked')

  return (
    <section className="page">
      <div className="page-header">
        <div>
          <h1>Rewards &amp; Gifting</h1>
          <p>
            Coupons are <strong>Redeemable in Campus Quests</strong> (Swiggy checkout acceptance
            requires a Swiggy partner integration).
          </p>
        </div>
        <Link to="/coupons" className="btn btn-secondary">
          My Coupons
        </Link>
      </div>

      {error && <div className="alert alert-error">{error}</div>}
      {message && <div className="alert alert-success">{message}</div>}
      {copiedToast && <div className="alert alert-info">{copiedToast}</div>}

      {onceCoupon && (
        <article className="card" style={{ borderColor: 'var(--accent)', borderWidth: 2 }}>
          <div className="row-between">
            <h2 className="card-title">Copy or Redeem Now — Shown Once</h2>
            <span className="badge badge-amber">{onceCoupon.type} · Redeemable in Campus Quests</span>
          </div>
          <div className="row-gap">
            <div className="coupon-code" style={{ flex: 1 }}>
              {onceCoupon.code}
            </div>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => void handleCopy(onceCoupon.code, onceCoupon.type)}
            >
              Copy Code
            </button>
            {onceCoupon.type === 'DINEOUT' ? (
              <Link
                to="/dineout"
                state={{ couponCode: onceCoupon.code }}
                className="btn btn-secondary"
              >
                Use in Dineout Booking
              </Link>
            ) : (
              <button
                type="button"
                className="btn btn-secondary"
                disabled={busy}
                onClick={() => void handleRedeemNow(onceCoupon.code)}
              >
                Redeem Code
              </button>
            )}
          </div>
          <span className="muted">
            {onceCoupon.type === 'DINEOUT'
              ? 'Paste this code in Dineout Booking — it is verified directly against the database.'
              : 'Copy this code for demo use in Food/Instamart/Events, or click Redeem Code to mark it redeemed in Campus Quests.'}
          </span>
        </article>
      )}

      {unlocked.length === 0 ? (
        <article className="card">
          <h2 className="card-title">No Unlocked Rewards Available</h2>
          <p className="muted" style={{ margin: 0 }}>
            Complete 3 approved quests (or 10 distinct student engagements for coordinators) to
            unlock your next reward.
          </p>
        </article>
      ) : (
        unlocked.map((reward) => (
          <div key={reward.id} className="grid-cards">
            <article className="card">
              <div className="row-between">
                <h2 className="card-title">Keep Reward (Milestone {reward.milestone})</h2>
                <span className="badge badge-orange">KEEP</span>
              </div>
              <div className="field">
                <label htmlFor={`keep-${reward.id}`}>Reward Type</label>
                <select
                  id={`keep-${reward.id}`}
                  className="select-input"
                  value={keepChoice}
                  onChange={(e) => setKeepChoice(e.target.value as KeepType)}
                >
                  <option value="DINEOUT">DINEOUT (₹300 OFF)</option>
                  <option value="FOOD">FOOD (₹200 OFF)</option>
                  <option value="INSTAMART">INSTAMART (₹150 OFF)</option>
                  <option value="EVENTS">EVENTS (₹200 OFF)</option>
                </select>
              </div>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => void handleKeep(reward.id)}
                disabled={busy}
              >
                Keep &amp; Issue Coupon
              </button>
            </article>

            {user?.role === 'STUDENT' && (
              <article className="card">
                <div className="row-between">
                  <h2 className="card-title">Gift to Campus Staff</h2>
                  <span className="badge badge-green">GIFT</span>
                </div>
                <p className="muted" style={{ margin: 0 }}>
                  Consent comes from the college roster. Once staff registers and claims, you earn a
                  PARTNER_BONUS coupon.
                </p>
                <div className="field">
                  <label htmlFor={`gift-type-${reward.id}`}>Gift Category</label>
                  <select
                    id={`gift-type-${reward.id}`}
                    className="select-input"
                    value={giftChoice}
                    onChange={(e) => setGiftChoice(e.target.value as GiftType)}
                  >
                    <option value="FOOD">FOOD</option>
                    <option value="DINEOUT">DINEOUT</option>
                    <option value="INSTAMART">INSTAMART</option>
                  </select>
                </div>

                <div className="field">
                  <label htmlFor={`gift-mode-${reward.id}`}>Recipient</label>
                  <select
                    id={`gift-mode-${reward.id}`}
                    className="select-input"
                    value={giftMode === 'pool' ? 'pool' : selectedStaffId}
                    onChange={(e) => {
                      if (e.target.value === 'pool') {
                        setGiftMode('pool')
                      } else {
                        setGiftMode('named')
                        setSelectedStaffId(e.target.value)
                      }
                    }}
                  >
                    {roster.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name} — {s.role}
                      </option>
                    ))}
                    <option value="pool">Any staff (Coordinator pool rotation)</option>
                  </select>
                </div>

                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => void handleGift(reward.id)}
                  disabled={busy}
                >
                  Send Gift
                </button>
              </article>
            )}
          </div>
        ))
      )}

      {user?.role === 'STUDENT' && (
        <div className="grid-cards">
          <article className="card">
            <h2 className="card-title">Request Custom Staff Member</h2>
            <p className="muted" style={{ margin: 0 }}>
              Want to gift someone not in the seeded roster? Submit a request — the coordinator who
              created the selected quest can approve it.
            </p>
            <form className="form-stack" onSubmit={handleRequestCustomStaff}>
              <div className="field">
                <label htmlFor="req-staff-name">Staff Name</label>
                <input
                  id="req-staff-name"
                  className="text-input"
                  value={reqStaffName}
                  onChange={(e) => setReqStaffName(e.target.value)}
                  placeholder="e.g. Mahesh Verma"
                  required
                />
              </div>
              <div className="field">
                <label htmlFor="req-staff-role">Role</label>
                <input
                  id="req-staff-role"
                  className="text-input"
                  value={reqStaffRole}
                  onChange={(e) => setReqStaffRole(e.target.value)}
                  placeholder="e.g. Lab Assistant"
                  required
                />
              </div>
              <div className="field">
                <label htmlFor="req-staff-phone">Phone (10 digits, 6-9)</label>
                <input
                  id="req-staff-phone"
                  className="text-input"
                  value={reqStaffPhone}
                  onChange={(e) => setReqStaffPhone(e.target.value)}
                  placeholder="e.g. 9123456789"
                  required
                />
              </div>
              <div className="field">
                <label htmlFor="req-staff-quest">Quest (Coordinator approves)</label>
                <select
                  id="req-staff-quest"
                  className="select-input"
                  value={reqQuestId}
                  onChange={(e) => setReqQuestId(e.target.value)}
                  required
                >
                  {quests.map((q) => (
                    <option key={q.id} value={q.id}>
                      {q.name} (by {q.coordinatorName})
                    </option>
                  ))}
                </select>
              </div>
              <button type="submit" className="btn btn-primary" disabled={busy}>
                Submit Staff Request
              </button>
            </form>
          </article>

          <article className="card">
            <h2 className="card-title">My Custom Staff Requests</h2>
            {myStaffRequests.length === 0 ? (
              <p className="muted" style={{ margin: 0 }}>
                No custom staff requests submitted yet.
              </p>
            ) : (
              <div className="form-stack">
                {myStaffRequests.map((st) => (
                  <div
                    key={st.id}
                    className="row-between"
                    style={{ padding: '10px 0', borderBottom: '1px solid var(--border)' }}
                  >
                    <div>
                      <strong>{st.name}</strong> ({st.role}) · ••••{st.phoneLast2}
                      {st.questName && (
                        <div className="muted">Quest: {st.questName}</div>
                      )}
                    </div>
                    <span
                      className={`badge ${
                        st.status === 'active'
                          ? 'badge-green'
                          : st.status === 'rejected'
                            ? 'badge-red'
                            : 'badge-amber'
                      }`}
                    >
                      {st.status}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </article>
        </div>
      )}

      {myGifts.length > 0 && (
        <article className="card">
          <h2 className="card-title">My Sent Gifts</h2>
          <div className="form-stack">
            {myGifts.map((g) => (
              <div
                key={g.id}
                className="row-between"
                style={{ padding: '10px 0', borderBottom: '1px solid var(--border)' }}
              >
                <div>
                  <strong>{g.staffName}</strong> ({g.staffRole})
                  <div className="muted">
                    {g.bonusIssued ? 'Bonus ready' : 'Bonus pending staff registration'}
                  </div>
                </div>
                <div className="row-gap">
                  <span className={`badge ${g.status === 'claimed' ? 'badge-green' : 'badge-amber'}`}>
                    {g.status}
                  </span>
                  {g.inviteLink && g.status === 'invited' && (
                    <Link to={g.inviteLink} className="btn btn-secondary">
                      Open Invite Link
                    </Link>
                  )}
                </div>
              </div>
            ))}
          </div>
        </article>
      )}
    </section>
  )
}
