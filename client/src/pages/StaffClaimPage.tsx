import React, { useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import type { CouponView, InvitePreview } from '../../../shared/types'
import { CouponCard } from '../components'
import { useAuth } from '../context/AuthContext'
import { api } from '../services/api'
import { copyToClipboard } from '../utils/copy'

export const StaffClaimPage: React.FC = () => {
  const { token: paramToken } = useParams<{ token?: string }>()
  const navigate = useNavigate()
  const { bumpRevision } = useAuth()

  const [tokenInput, setTokenInput] = useState(paramToken || '')
  const [invite, setInvite] = useState<InvitePreview | null>(null)
  const [phone, setPhone] = useState('')
  const [otp, setOtp] = useState('123456')
  const [claimed, setClaimed] = useState<{ coupon: CouponView; rawCode: string } | null>(null)
  const [copiedToast, setCopiedToast] = useState(false)

  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)

  const loadInvite = async (tok: string) => {
    setLoading(true)
    setError(null)
    try {
      const data = await api.getInvite(tok)
      setInvite(data)
    } catch (err) {
      setInvite(null)
      setError(err instanceof Error ? err.message : 'Invalid invite')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    if (!paramToken) {
      setInvite(null)
      api
        .getDemoInviteToken()
        .then((res) => {
          if (res.token) setTokenInput(res.token)
        })
        .catch(() => {})
      return
    }
    setTokenInput(paramToken)
    void loadInvite(paramToken)
  }, [paramToken])

  const handleCopy = async (text: string) => {
    if (await copyToClipboard(text)) {
      setCopiedToast(true)
      setTimeout(() => setCopiedToast(false), 2500)
    }
  }

  const handleVerifyPhone = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!paramToken) return
    setBusy(true)
    setError(null)
    setMessage(null)
    try {
      await api.verifyInvitePhone(paramToken, phone.trim())
      setInvite((prev) => (prev ? { ...prev, phoneVerified: true } : prev))
      setMessage('Phone verified.')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Phone verification failed')
    } finally {
      setBusy(false)
    }
  }

  const handleSwiggyAuth = async () => {
    if (!paramToken) return
    setBusy(true)
    setError(null)
    setMessage(null)
    try {
      const res = await api.startInviteSwiggyAuth(
        paramToken,
        invite?.swiggyMode === 'mock' ? otp : undefined,
      )
      if (res.authorizationUrl) {
        window.location.href = res.authorizationUrl
        return
      }
      if (res.swiggyLinked) {
        setInvite((prev) => (prev ? { ...prev, swiggyLinked: true } : prev))
        setMessage(res.message || 'Swiggy account created (simulated)')
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to start Swiggy registration')
    } finally {
      setBusy(false)
    }
  }

  const handleClaim = async () => {
    if (!paramToken) return
    setBusy(true)
    setError(null)
    setMessage(null)
    try {
      const res = await api.claimInvite(paramToken)
      setClaimed({ coupon: res.coupon, rawCode: res.rawCode })
      setMessage('Gift claimed! Bonus issued to the giver.')
      bumpRevision()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Claim failed')
    } finally {
      setBusy(false)
    }
  }

  const handleRedeemClaimed = async (code: string) => {
    setBusy(true)
    setError(null)
    setMessage(null)
    try {
      const res = await api.redeemCoupon(code)
      if (res.ok && res.coupon) {
        setClaimed((prev) => (prev ? { ...prev, coupon: res.coupon! } : prev))
        setMessage(`Coupon redeemed (${res.coupon.maskedCode})!`)
        bumpRevision()
      } else {
        setError(res.reason || 'Could not redeem coupon')
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Redeem failed')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="page" style={{ maxWidth: 620, margin: '0 auto' }}>
      <div className="page-header">
        <div>
          <h1>Staff Gift Claim</h1>
          <p>Verify your phone, connect Swiggy, and claim your campus appreciation gift.</p>
        </div>
      </div>

      {!paramToken && (
        <article className="card">
          <h2 className="card-title">Enter Invite Token</h2>
          <form
            className="row-gap"
            onSubmit={(e) => {
              e.preventDefault()
              if (tokenInput.trim()) navigate(`/claim/${encodeURIComponent(tokenInput.trim())}`)
            }}
          >
            <input
              type="text"
              className="text-input"
              placeholder="Signed invite token..."
              value={tokenInput}
              onChange={(e) => setTokenInput(e.target.value)}
              style={{ flex: 1 }}
            />
            <button type="submit" className="btn btn-primary">
              Load Invite
            </button>
          </form>
        </article>
      )}

      {error && <div className="alert alert-error">{error}</div>}
      {message && <div className="alert alert-success">{message}</div>}
      {copiedToast && <div className="alert alert-info">Copied!</div>}

      {loading ? (
        <div className="card">Verifying invite...</div>
      ) : claimed ? (
        <div className="form-stack">
          <article className="card" style={{ borderColor: 'var(--accent)', borderWidth: 2 }}>
            <div className="row-between">
              <h2 className="card-title">Copy Now — Shown Once</h2>
              <span className="badge badge-amber">Redeemable in Campus Quests</span>
            </div>
            <div className="row-gap">
              <div className="coupon-code" style={{ flex: 1 }}>
                {claimed.rawCode}
              </div>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => void handleCopy(claimed.rawCode)}
              >
                Copy Code
              </button>
              {claimed.coupon.status === 'issued' && (
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={busy}
                  onClick={() => void handleRedeemClaimed(claimed.rawCode)}
                >
                  Redeem Code
                </button>
              )}
            </div>
            <span className="muted">
              Swiggy checkout acceptance requires a Swiggy partner integration.
            </span>
          </article>
          <CouponCard coupon={claimed.coupon} />
        </div>
      ) : invite ? (
        <div className="form-stack">
          <article className="card">
            <div className="row-between">
              <h2 className="card-title">{invite.message}</h2>
              <span className="badge badge-orange">{invite.giftType}</span>
            </div>
            <p className="muted" style={{ margin: 0 }}>
              Assigned role: <strong>{invite.staffRole}</strong> · Phone ending{' '}
              <strong>••••{invite.staffPhoneLast2}</strong>
            </p>
          </article>

          {!invite.phoneVerified ? (
            <article className="card">
              <h2 className="card-title">Step 1: Verify Roster Phone</h2>
              <form className="form-stack" onSubmit={handleVerifyPhone}>
                <div className="field">
                  <label htmlFor="claim-phone">10-digit Mobile Number</label>
                  <input
                    id="claim-phone"
                    type="tel"
                    className="text-input"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="Enter your phone number"
                    required
                  />
                </div>
                <button type="submit" className="btn btn-primary" disabled={busy}>
                  Verify Phone
                </button>
              </form>
            </article>
          ) : !invite.swiggyLinked ? (
            <article className="card">
              <h2 className="card-title">Step 2: Register on Swiggy</h2>
              {invite.swiggyMode === 'mock' ? (
                <div className="form-stack">
                  <div className="field">
                    <label htmlFor="claim-otp">Test OTP (123456)</label>
                    <input
                      id="claim-otp"
                      className="text-input"
                      value={otp}
                      onChange={(e) => setOtp(e.target.value)}
                    />
                  </div>
                  <button type="button" className="btn btn-primary" onClick={() => void handleSwiggyAuth()} disabled={busy}>
                    Register on Swiggy
                  </button>
                </div>
              ) : (
                <div className="form-stack">
                  <p className="muted" style={{ margin: 0 }}>
                    Connect your Swiggy account via OAuth to finish claiming your gift.
                  </p>
                  <button type="button" className="btn btn-primary" onClick={() => void handleSwiggyAuth()} disabled={busy}>
                    {busy ? 'Redirecting...' : 'Connect Swiggy'}
                  </button>
                </div>
              )}
            </article>
          ) : (
            <article className="card">
              <h2 className="card-title">Step 3: Claim Gift Coupon</h2>
              <p className="muted" style={{ margin: 0 }}>
                Swiggy account linked. Click below to reveal your coupon once.
              </p>
              <button type="button" className="btn btn-primary" onClick={() => void handleClaim()} disabled={busy}>
                {busy ? 'Claiming...' : 'Claim Gift Coupon'}
              </button>
            </article>
          )}
        </div>
      ) : null}
    </section>
  )
}
