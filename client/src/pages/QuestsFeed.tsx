import React, { useEffect, useState } from 'react'
import { QuestCard } from '../components'
import { useAuth } from '../context/AuthContext'
import { api, type QuestWithStatus } from '../services/api'

export const QuestsFeed: React.FC = () => {
  const { revision } = useAuth()
  const [quests, setQuests] = useState<QuestWithStatus[]>([])
  const [search, setSearch] = useState('')
  const [onlyFree, setOnlyFree] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setError(null)
    api
      .getQuests()
      .then((data) => {
        if (!cancelled) setQuests(data)
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Failed to load quests')
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [revision])

  const filtered = quests.filter((q) => {
    if (onlyFree && q.requiresSpend) return false
    const term = search.trim().toLowerCase()
    if (!term) return true
    return (
      q.name.toLowerCase().includes(term) ||
      q.description.toLowerCase().includes(term) ||
      q.coordinatorName.toLowerCase().includes(term)
    )
  })

  return (
    <section className="page">
      <div className="page-header">
        <div>
          <h1>Monthly Campus Quests</h1>
          <p>Complete 3 quests to unlock a Swiggy reward or gift it to campus staff.</p>
        </div>
        <div className="row-gap">
          <label className="row-gap" style={{ fontSize: '0.88rem', cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={onlyFree}
              onChange={(e) => setOnlyFree(e.target.checked)}
            />
            <span>No spend needed only</span>
          </label>
          <input
            type="search"
            className="text-input"
            placeholder="Search quests..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            style={{ minWidth: 220 }}
          />
        </div>
      </div>

      {error && <div className="alert alert-error">{error}</div>}
      {loading ? (
        <div className="card">Loading quests...</div>
      ) : filtered.length === 0 ? (
        <div className="card">No quests match your filter.</div>
      ) : (
        <div className="grid-cards">
          {filtered.map((quest) => (
            <QuestCard key={quest.id} quest={quest} />
          ))}
        </div>
      )}
    </section>
  )
}
