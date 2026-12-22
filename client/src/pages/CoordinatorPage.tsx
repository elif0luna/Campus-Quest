import React, { useEffect, useState } from 'react'
import type {
  AuditVerifyResult,
  CoordinatorDashboardData,
  CoordinatorGiftView,
  StaffRosterEntry,
} from '../../../shared/types'
import { useAuth } from '../context/AuthContext'
import { API_BASE, api, type PendingSubmissionItem } from '../services/api'

export const CoordinatorPage: React.FC = () => {
  const { user, revision, bumpRevision } = useAuth()
  const [dashboard, setDashboard] = useState<CoordinatorDashboardData | null>(null)
  const [pending, setPending] = useState<PendingSubmissionItem[]>([])
  const [gifts, setGifts] = useState<CoordinatorGiftView[]>([])
  const [staffList, setStaffList] = useState<StaffRosterEntry[]>([])
  const [auditResult, setAuditResult] = useState<AuditVerifyResult | null>(null)

  const [questName, setQuestName] = useState('')
  const [description, setDescription] = useState('')
  const [actionsText, setActionsText] = useState('Complete activity\nUpload photo proof')
  const [requirements, setRequirements] = useState('')
  const [requiresSpend, setRequiresSpend] = useState(false)

  const [staffName, setStaffName] = useState('')
  const [staffRole, setStaffRole] = useState('')
  const [staffPhone, setStaffPhone] = useState('')

  const [loading, setLoading] = useState(true)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setError(null)
    Promise.all([
      api.getCoordinatorDashboard(),
      api.getPendingSubmissions(),
      api.getGiftsOverview(),
      api.getStaffManage(),
    ])
      .then(([dash, queue, giftList, roster]) => {
        if (cancelled) return
        setDashboard(dash)
        setPending(queue)
        setGifts(giftList)
        setStaffList(roster)
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Failed to load dashboard')
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [revision])

  const handleCreateQuest = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)
    setMessage(null)
    const expectedActions = actionsText
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean)
    try {
      const created = await api.createQuest({
        name: questName,
        description,
        expectedActions,
        requirements,
        requiresSpend,
      })
      setQuestName('')
      setDescription('')
      setRequirements('')
      setMessage(`Quest "${created.name}" (${created.id}) created!`)
      bumpRevision()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create quest')
    }
  }

  const handleAddStaff = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)
    setMessage(null)
    try {
      const added = await api.addStaff({
        name: staffName.trim(),
        role: staffRole.trim(),
        phone: staffPhone.trim(),
      })
      setStaffName('')
      setStaffRole('')
      setStaffPhone('')
      setMessage(`Staff "${added.name}" added as pending. A different coordinator must approve.`)
      bumpRevision()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add staff')
    }
  }

  const handleReviewStaff = async (id: string, status: 'active' | 'rejected') => {
    setBusyId(id)
    setError(null)
    setMessage(null)
    try {
      await api.reviewStaff(id, status)
      setMessage(`Staff entry marked ${status}.`)
      bumpRevision()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Staff review failed')
    } finally {
      setBusyId(null)
    }
  }

  const handleReview = async (id: string, status: 'approved' | 'rejected') => {
    setBusyId(id)
    setError(null)
    setMessage(null)
    try {
      const res = await api.reviewSubmission(id, status)
      setMessage(
        status === 'approved'
          ? res.unlockedRewards.length > 0
            ? 'Approved! Student unlocked a milestone reward.'
            : 'Submission approved.'
          : 'Submission rejected.',
      )
      bumpRevision()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Review failed')
    } finally {
      setBusyId(null)
    }
  }

  const handleRotatePool = async () => {
    setError(null)
    setMessage(null)
    try {
      const res = await api.rotatePool()
      setMessage(`Pool rotated: ${res.assigned} gift(s) assigned, ${res.remainingPooled} remaining.`)
      bumpRevision()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Pool rotation failed')
    }
  }

  const handleVerifyAudit = async () => {
    setError(null)
    try {
      const res = await api.verifyAuditChain()
      setAuditResult(res)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Audit verify failed')
    }
  }

  return (
    <section className="page">
      <div className="page-header">
        <div>
          <h1>Coordinator Hub</h1>
          <p>Post quests, peer-review submissions, manage staff roster (two-person rule), and verify audit log.</p>
        </div>
        <button type="button" className="btn btn-secondary" onClick={() => void handleVerifyAudit()}>
          Verify audit chain
        </button>
      </div>

      {error && <div className="alert alert-error">{error}</div>}
      {message && <div className="alert alert-success">{message}</div>}
      {auditResult && (
        <div className={`alert ${auditResult.valid ? 'alert-success' : 'alert-error'}`}>
          Audit Chain: {auditResult.valid ? 'VALID' : `BROKEN at seq ${auditResult.brokenAt}`} (
          {auditResult.count} entries)
        </div>
      )}

      {dashboard && (
        <article className="card">
          <div className="row-between">
            <h2 className="card-title">Coordinator Engagement &amp; Rewards</h2>
            <span className="badge badge-orange">
              {dashboard.engagementCount} / {dashboard.nextRewardAt} distinct students
            </span>
          </div>
          <p className="muted" style={{ margin: 0 }}>
            Rewards earned: <strong>{dashboard.rewardsEarned}</strong> (1 per{' '}
            {dashboard.coordRewardEvery} distinct students with approved submissions on your quests)
          </p>
        </article>
      )}

      <div className="grid-cards">
        <article className="card">
          <h2 className="card-title">Quest-Plan Form</h2>
          <form className="form-stack" onSubmit={handleCreateQuest}>
            <div className="row-gap">
              <div className="field" style={{ flex: 1 }}>
                <label htmlFor="c-name">Coordinator Name</label>
                <input id="c-name" className="text-input" value={user?.name || ''} readOnly />
              </div>
              <div className="field" style={{ flex: 1 }}>
                <label htmlFor="c-email">Email / ID</label>
                <input id="c-email" className="text-input" value={user?.email || user?.id || ''} readOnly />
              </div>
            </div>
            <div className="field">
              <label htmlFor="q-name">Quest Name</label>
              <input id="q-name" className="text-input" value={questName} onChange={(e) => setQuestName(e.target.value)} required />
            </div>
            <div className="field">
              <label htmlFor="q-desc">Description</label>
              <textarea id="q-desc" className="textarea-input" rows={2} value={description} onChange={(e) => setDescription(e.target.value)} required />
            </div>
            <div className="field">
              <label htmlFor="q-actions">Expected Actions (one per line)</label>
              <textarea id="q-actions" className="textarea-input" rows={2} value={actionsText} onChange={(e) => setActionsText(e.target.value)} required />
            </div>
            <div className="field">
              <label htmlFor="q-req">Requirements</label>
              <input id="q-req" className="text-input" value={requirements} onChange={(e) => setRequirements(e.target.value)} required />
            </div>
            <label className="row-gap" style={{ fontSize: '0.88rem', cursor: 'pointer' }}>
              <input type="checkbox" checked={requiresSpend} onChange={(e) => setRequiresSpend(e.target.checked)} />
              <span>Requires student spend</span>
            </label>
            <button type="submit" className="btn btn-primary">
              Create Quest
            </button>
          </form>
        </article>

        <article className="card">
          <h2 className="card-title">Peer-Review Queue ({pending.length} pending)</h2>
          <p className="muted" style={{ margin: 0 }}>Showing only other coordinators&apos; quests.</p>
          {loading ? (
            <p className="muted">Loading queue...</p>
          ) : pending.length === 0 ? (
            <p className="muted" style={{ margin: 0 }}>No peer submissions awaiting review.</p>
          ) : (
            <div className="form-stack">
              {pending.map((sub) => (
                <div key={sub.id} style={{ padding: 12, border: '1px solid var(--border)', borderRadius: 10 }}>
                  <div className="row-between">
                    <strong>{sub.studentName}</strong>
                    <span className="badge badge-amber">{sub.questName}</span>
                  </div>
                  <div style={{ margin: '6px 0', fontSize: '0.9rem' }}>{sub.note}</div>
                  <a href={`${API_BASE}/submissions/${sub.id}/proof`} target="_blank" rel="noreferrer" className="muted" style={{ textDecoration: 'underline' }}>
                    Inspect proof image
                  </a>
                  <div className="row-gap" style={{ marginTop: 10 }}>
                    <button type="button" className="btn btn-primary" disabled={busyId === sub.id} onClick={() => void handleReview(sub.id, 'approved')}>
                      Approve
                    </button>
                    <button type="button" className="btn btn-danger" disabled={busyId === sub.id} onClick={() => void handleReview(sub.id, 'rejected')}>
                      Reject
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </article>
      </div>

      <div className="grid-cards">
        <article className="card">
          <h2 className="card-title">Add Staff (Two-Person Approval)</h2>
          <p className="muted" style={{ margin: 0 }}>
            Limit 5 additions/coordinator/day. Stored as HMAC hash + last-2 digits.
          </p>
          <form className="form-stack" onSubmit={handleAddStaff}>
            <div className="field">
              <label htmlFor="st-name">Name</label>
              <input id="st-name" className="text-input" value={staffName} onChange={(e) => setStaffName(e.target.value)} required />
            </div>
            <div className="field">
              <label htmlFor="st-role">Role</label>
              <input id="st-role" className="text-input" value={staffRole} onChange={(e) => setStaffRole(e.target.value)} placeholder="e.g. Hostel Security" required />
            </div>
            <div className="field">
              <label htmlFor="st-phone">Phone (10 digits, starts 6-9)</label>
              <input id="st-phone" className="text-input" value={staffPhone} onChange={(e) => setStaffPhone(e.target.value)} required />
            </div>
            <button type="submit" className="btn btn-primary">
              Add Staff (Pending)
            </button>
          </form>
        </article>

        <article className="card">
          <h2 className="card-title">Staff Roster Approvals</h2>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Role</th>
                  <th>Phone</th>
                  <th>Status</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {staffList.map((st) => {
                  const isStudentQuestRequest = st.addedByRole === 'STUDENT' && Boolean(st.questId)
                  const canReview =
                    st.status === 'pending' &&
                    (isStudentQuestRequest
                      ? dashboard?.questStats.some((q) => q.questId === st.questId) ?? false
                      : st.addedBy !== user?.id)
                  return (
                    <tr key={st.id}>
                      <td>
                        {st.name}
                        {st.questName && (
                          <div className="muted" style={{ fontSize: '0.78rem' }}>
                            Student req · {st.questName}
                          </div>
                        )}
                      </td>
                      <td>{st.role}</td>
                      <td>••••{st.phoneLast2}</td>
                      <td>
                        <span className={`badge ${st.status === 'active' ? 'badge-green' : st.status === 'rejected' ? 'badge-red' : 'badge-amber'}`}>
                          {st.status}
                        </span>
                      </td>
                      <td>
                        {canReview ? (
                          <div className="row-gap">
                            <button type="button" className="btn btn-primary" style={{ padding: '4px 10px' }} disabled={busyId === st.id} onClick={() => void handleReviewStaff(st.id, 'active')}>
                              Approve
                            </button>
                            <button type="button" className="btn btn-danger" style={{ padding: '4px 10px' }} disabled={busyId === st.id} onClick={() => void handleReviewStaff(st.id, 'rejected')}>
                              Reject
                            </button>
                          </div>
                        ) : st.status === 'pending' ? (
                          <span className="muted">
                            {isStudentQuestRequest ? 'Quest creator' : 'Needs peer'}
                          </span>
                        ) : null}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </article>
      </div>

      <article className="card">
        <div className="row-between">
          <div>
            <h2 className="card-title">Staff Gifts Overview</h2>
            <p className="muted" style={{ margin: 0 }}>Recipients and statuses only — giver identities are hidden.</p>
          </div>
          <button type="button" className="btn btn-primary" onClick={() => void handleRotatePool()}>
            Rotate pool
          </button>
        </div>
        {gifts.length === 0 ? (
          <p className="muted" style={{ margin: 0 }}>No staff gifts yet.</p>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Recipient</th>
                  <th>Role</th>
                  <th>Mode</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {gifts.map((g) => (
                  <tr key={g.id}>
                    <td>{g.staffName}</td>
                    <td>{g.staffRole}</td>
                    <td>{g.mode}</td>
                    <td>
                      <span className={`badge ${g.status === 'claimed' ? 'badge-green' : 'badge-amber'}`}>
                        {g.status}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </article>
    </section>
  )
}
