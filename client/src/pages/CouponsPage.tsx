import React, { useEffect, useState } from 'react'
import type { CouponView } from '../../../shared/types'
import { CouponCard } from '../components'
import { useAuth } from '../context/AuthContext'
import { api } from '../services/api'

export const CouponsPage: React.FC = () => {
  const { revision, bumpRevision } = useAuth()
  const [coupons, setCoupons] = useState<CouponView[]>([])
  const [rawCode, setRawCode] = useState('')
  const [resultMsg, setResultMsg] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setError(null)
    api
      .getCoupons()
      .then((data) => {
        if (!cancelled) setCoupons(data)
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Failed to load coupons')
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [revision])

  const handleValidate = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!rawCode.trim()) return
    setError(null)
    setResultMsg(null)
    try {
      const res = await api.validateCoupon(rawCode.trim())
      setResultMsg(
        res.valid && res.coupon
          ? `Valid (${res.coupon.type} - ${res.coupon.value}, status: ${res.coupon.status})`
          : res.reason || 'Invalid coupon',
      )
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Validation failed')
    }
  }

  const handleRedeem = async () => {
    if (!rawCode.trim()) return
    setBusy(true)
    setError(null)
    setResultMsg(null)
    try {
      const res = await api.redeemCoupon(rawCode.trim())
      setResultMsg(res.ok ? 'Coupon redeemed!' : res.reason || 'Cannot redeem')
      bumpRevision()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Redeem failed')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="page">
      <div className="page-header">
        <div>
          <h1>My Coupons</h1>
          <p>Only masked codes are stored. Use your copied 12-char code to validate or redeem.</p>
        </div>
      </div>

      {error && <div className="alert alert-error">{error}</div>}
      {resultMsg && <div className="alert alert-info">{resultMsg}</div>}

      <article className="card">
        <h2 className="card-title">Validate or Redeem Coupon</h2>
        <form className="row-gap" onSubmit={handleValidate}>
          <input
            type="text"
            className="text-input"
            placeholder="CQ-XXXX-XXXX-XXXX"
            value={rawCode}
            onChange={(e) => setRawCode(e.target.value)}
            style={{ minWidth: 240 }}
          />
          <button type="submit" className="btn btn-secondary">
            Validate
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy || !rawCode.trim()}
            onClick={handleRedeem}
          >
            Redeem
          </button>
        </form>
      </article>

      {loading ? (
        <div className="card">Loading coupons...</div>
      ) : coupons.length === 0 ? (
        <div className="card">No coupons yet.</div>
      ) : (
        <div className="grid-cards">
          {coupons.map((c) => (
            <CouponCard key={c.id} coupon={c} />
          ))}
        </div>
      )}
    </section>
  )
}
