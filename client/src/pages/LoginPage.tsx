import React, { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import type { Role } from '../../../shared/types'
import { useAuth } from '../context/AuthContext'

export const LoginPage: React.FC = () => {
  const { login } = useAuth()
  const navigate = useNavigate()

  const [role, setRole] = useState<Role>('STUDENT')
  const [identifier, setIdentifier] = useState('aarav@college.edu')
  const [otp, setOtp] = useState('123456')
  const [registrationId, setRegistrationId] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const handleRolePick = (next: Role) => {
    setRole(next)
    setError(null)
    if (next === 'STUDENT') {
      setIdentifier('aarav@college.edu')
      setRegistrationId('')
    } else if (next === 'COORDINATOR') {
      setIdentifier('vikram@college.edu')
      setRegistrationId('')
    } else {
      setIdentifier('9876543210')
      setRegistrationId('')
    }
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const user = await login({
        role,
        identifier,
        otp,
        registrationId: registrationId.trim() || undefined,
      })
      if (user.role === 'COORDINATOR') navigate('/coordinator')
      else if (user.role === 'STAFF') navigate('/claim')
      else navigate('/')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Login failed')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="page" style={{ maxWidth: 520, margin: '24px auto' }}>
      <article className="card">
        <h1 style={{ margin: 0, fontSize: '1.5rem' }}>Sign in to Swiggy Campus Quests</h1>
        <p className="muted" style={{ margin: 0 }}>
          Session uses a signed httpOnly cookie. Mock OTP: <strong>123456</strong>.
        </p>

        <div className="role-switcher" role="group" aria-label="Account type">
          {(['STUDENT', 'COORDINATOR', 'STAFF'] as Role[]).map((r) => (
            <button
              key={r}
              type="button"
              className={`role-btn ${role === r ? 'active' : ''}`}
              onClick={() => handleRolePick(r)}
            >
              {r}
            </button>
          ))}
        </div>

        {error && <div className="alert alert-error">{error}</div>}

        <form className="form-stack" onSubmit={handleSubmit}>
          <div className="field">
            <label htmlFor="login-id">
              {role === 'STAFF' ? 'Roster Phone Number' : 'College Email or Phone'}
            </label>
            <input
              id="login-id"
              className="text-input"
              value={identifier}
              onChange={(e) => setIdentifier(e.target.value)}
              required
            />
          </div>

          {role === 'COORDINATOR' && (
            <div className="field">
              <label htmlFor="login-reg">
                Under25 Registration ID (required for new coordinator signup)
              </label>
              <input
                id="login-reg"
                className="text-input"
                placeholder="e.g. U25-COORD-104 (optional for seeded coordinators)"
                value={registrationId}
                onChange={(e) => setRegistrationId(e.target.value)}
              />
            </div>
          )}

          <div className="field">
            <label htmlFor="login-otp">OTP</label>
            <input
              id="login-otp"
              className="text-input"
              value={otp}
              onChange={(e) => setOtp(e.target.value)}
              required
            />
          </div>

          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? 'Signing in...' : `Sign in as ${role}`}
          </button>
        </form>

        <div className="muted" style={{ fontSize: '0.8rem', borderTop: '1px solid var(--border)', paddingTop: 10 }}>
          Demo accounts: Student <code>aarav@college.edu</code> (1/3 approved) · Coordinators{' '}
          <code>meera@college.edu</code>, <code>vikram@college.edu</code>,{' '}
          <code>neha@college.edu</code> (or signup <code>siddharth@college.edu</code> +{' '}
          <code>U25-COORD-104</code>) · Staff <code>9876543210</code>
        </div>
      </article>
    </section>
  )
}
