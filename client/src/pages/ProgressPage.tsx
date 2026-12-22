import React, { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import type { ProgressData } from '../../../shared/types'
import { useAuth } from '../context/AuthContext'
import { api } from '../services/api'

export const ProgressPage: React.FC = () => {
  const { revision } = useAuth()
  const [data, setData] = useState<ProgressData | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setError(null)
    api
      .getProgress()
      .then((res) => {
        if (!cancelled) setData(res)
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Failed to load progress')
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [revision])

  if (loading) return <div className="card">Loading progress...</div>
  if (error || !data) return <div className="alert alert-error">{error || 'Unavailable'}</div>

  const pct = Math.min(100, Math.round((data.currentCycleCount / data.questRewardEvery) * 100))

  return (
    <section className="page">
      <div className="page-header">
        <div>
          <h1>Progress to Next Reward</h1>
          <p>
            Every {data.questRewardEvery} approved quests unlocks a new reward. No rankings or
            comparisons.
          </p>
        </div>
        <Link to="/rewards" className="btn btn-primary">
          View Rewards ({data.rewardsEarned})
        </Link>
      </div>

      <article className="card">
        <div className="row-between">
          <h2 className="card-title">
            Current Cycle: {data.currentCycleCount} / {data.nextRewardAt}
          </h2>
          <span className="badge badge-orange">{data.approvedCount} total approved</span>
        </div>

        <div className="progress-track">
          <div className="progress-fill" style={{ width: `${pct}%` }} />
        </div>

        <p className="muted" style={{ margin: 0 }}>
          {data.questRewardEvery - data.currentCycleCount} more approved quest(s) until your next
          reward unlocks.
        </p>
      </article>

      <article className="card">
        <h2 className="card-title">Milestone Badges</h2>
        {data.milestones.length === 0 ? (
          <p className="muted" style={{ margin: 0 }}>
            Complete {data.questRewardEvery} quests to earn your first milestone badge!
          </p>
        ) : (
          <div className="row-gap">
            {data.milestones.map((m) => (
              <span key={m} className="badge badge-green" style={{ padding: '8px 14px' }}>
                ★ {m} Quests Milestone
              </span>
            ))}
          </div>
        )}
      </article>
    </section>
  )
}
