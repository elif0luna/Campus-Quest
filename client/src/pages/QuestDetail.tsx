import React, { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import type { Submission } from '../../../shared/types'
import { useAuth } from '../context/AuthContext'
import { API_BASE, api, type QuestWithStatus } from '../services/api'

export const QuestDetail: React.FC = () => {
  const { id } = useParams<{ id: string }>()
  const { user, revision, bumpRevision } = useAuth()
  const [quest, setQuest] = useState<QuestWithStatus | null>(null)
  const [submissions, setSubmissions] = useState<Submission[]>([])
  const [file, setFile] = useState<File | null>(null)
  const [note, setNote] = useState('')
  const [loading, setLoading] = useState(true)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [success, setSuccess] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setError(null)
    const subsPromise = user?.role === 'STUDENT' ? api.getMySubmissions() : Promise.resolve([])
    Promise.all([api.getQuests(), subsPromise])
      .then(([allQuests, mySubs]) => {
        if (cancelled) return
        setQuest(allQuests.find((q) => q.id === id) || null)
        setSubmissions(mySubs.filter((s) => s.questId === id))
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Failed to load quest')
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [id, user?.role, revision])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!quest || !file) return
    setError(null)
    setSuccess(null)
    setSubmitting(true)
    try {
      const formData = new FormData()
      formData.append('questId', quest.id)
      formData.append('note', note)
      formData.append('proof', file)
      await api.submitProof(formData)
      setNote('')
      setFile(null)
      setSuccess('Proof uploaded (EXIF stripped) and submitted for peer coordinator review.')
      bumpRevision()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Submission failed')
    } finally {
      setSubmitting(false)
    }
  }

  if (loading) return <div className="card">Loading quest details...</div>
  if (!quest) {
    return (
      <div className="card">
        <p>Quest not found.</p>
        <Link to="/" className="btn btn-secondary">
          Back to Quest Feed
        </Link>
      </div>
    )
  }

  const hasApproved = submissions.some((s) => s.status === 'approved')
  const hasPending = submissions.some((s) => s.status === 'pending')

  return (
    <section className="page">
      <div className="row-between">
        <Link to="/" className="btn btn-secondary">
          &larr; Back to Quests
        </Link>
        <div className="row-gap">
          {!quest.requiresSpend && <span className="badge badge-green">No spend needed</span>}
          {hasApproved && <span className="badge badge-orange">Completed</span>}
        </div>
      </div>

      <article className="card">
        <h1 style={{ margin: 0, fontSize: '1.5rem' }}>{quest.name}</h1>
        <p style={{ margin: 0 }}>{quest.description}</p>
        <div>
          <strong>Expected actions:</strong>
          <ul style={{ margin: '6px 0 0', paddingLeft: 20 }}>
            {quest.expectedActions.map((act, idx) => (
              <li key={idx}>{act}</li>
            ))}
          </ul>
        </div>
        <div className="muted">
          <strong>Requirements:</strong> {quest.requirements}
        </div>
        <div className="muted">
          Coordinator: <strong>{quest.coordinatorName}</strong> ({quest.coordinatorEmail})
        </div>
      </article>

      {user?.role === 'STUDENT' && (
        <article className="card">
          <h2 className="card-title">Submit Proof</h2>
          {error && <div className="alert alert-error">{error}</div>}
          {success && <div className="alert alert-success">{success}</div>}

          {hasApproved ? (
            <div className="alert alert-info">
              Quest Completed! Approved quests cannot be repeated.
            </div>
          ) : hasPending ? (
            <div className="alert alert-info">
              Your submission is pending peer coordinator review.
            </div>
          ) : (
            <form className="form-stack" onSubmit={handleSubmit}>
              <div className="field">
                <label htmlFor="proof-file">Proof Image (JPEG, PNG, WebP · max 2 MB)</label>
                <input
                  id="proof-file"
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  onChange={(e) => setFile(e.target.files?.[0] || null)}
                  required
                />
              </div>
              <div className="field">
                <label htmlFor="proof-note">Activity note</label>
                <textarea
                  id="proof-note"
                  className="textarea-input"
                  rows={3}
                  placeholder="Describe what you completed..."
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  required
                />
              </div>
              <div>
                <button type="submit" className="btn btn-primary" disabled={submitting || !file}>
                  {submitting ? 'Uploading...' : 'Submit Quest Proof'}
                </button>
              </div>
            </form>
          )}
        </article>
      )}

      {submissions.length > 0 && (
        <article className="card">
          <h2 className="card-title">Your Submissions</h2>
          <div className="form-stack">
            {submissions.map((sub) => (
              <div
                key={sub.id}
                className="row-between"
                style={{ padding: '10px 0', borderBottom: '1px solid var(--border)' }}
              >
                <div>
                  <div style={{ fontWeight: 600 }}>{sub.note}</div>
                  <a
                    href={`${API_BASE}/submissions/${sub.id}/proof`}
                    target="_blank"
                    rel="noreferrer"
                    className="muted"
                    style={{ textDecoration: 'underline' }}
                  >
                    View sanitized proof image
                  </a>
                </div>
                <span
                  className={`badge ${
                    sub.status === 'approved'
                      ? 'badge-green'
                      : sub.status === 'rejected'
                        ? 'badge-red'
                        : 'badge-amber'
                  }`}
                >
                  {sub.status}
                </span>
              </div>
            ))}
          </div>
        </article>
      )}
    </section>
  )
}
