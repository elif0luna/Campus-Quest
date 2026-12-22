import React from 'react'
import type { CouponView } from '../../../shared/types'

interface CouponCardProps {
  coupon: CouponView
}

export const CouponCard: React.FC<CouponCardProps> = ({ coupon }) => {
  const statusClass =
    coupon.status === 'redeemed'
      ? 'badge-gray'
      : coupon.status === 'expired'
        ? 'badge-red'
        : coupon.status === 'locked'
          ? 'badge-amber'
          : 'badge-green'

  return (
    <article className="card">
      <div className="row-between">
        <span className="badge badge-orange">{coupon.type}</span>
        <div className="row-gap">
          <span className="badge badge-amber">Redeemable in Campus Quests</span>
          <span className={`badge ${statusClass}`}>{coupon.status}</span>
        </div>
      </div>

      <div style={{ fontWeight: 700, fontSize: '1.05rem' }}>{coupon.value}</div>
      <div className="coupon-code">{coupon.maskedCode}</div>

      <div className="muted" style={{ fontSize: '0.78rem' }}>
        Swiggy checkout acceptance requires a Swiggy partner integration. Expires:{' '}
        {new Date(coupon.expiresAt).toLocaleDateString()}
      </div>
    </article>
  )
}
