import React, { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'

export const Navbar: React.FC = () => {
  const { user, logout, resetDemo } = useAuth()
  const [resetting, setResetting] = useState(false)
  const navigate = useNavigate()

  const handleReset = async () => {
    setResetting(true)
    try {
      await resetDemo()
      navigate('/login')
    } finally {
      setResetting(false)
    }
  }

  const handleLogout = async () => {
    await logout()
    navigate('/login')
  }

  return (
    <header className="navbar">
      <div className="navbar-left">
        {user ? (
          <div className="row-gap">
            <span className="badge badge-orange">{user.role}</span>
            <strong>{user.name}</strong>
          </div>
        ) : (
          <span className="muted">Not signed in</span>
        )}
      </div>

      <div className="navbar-right">
        {user ? (
          <button type="button" className="btn btn-secondary" onClick={handleLogout}>
            Sign out
          </button>
        ) : (
          <Link to="/login" className="btn btn-primary">
            Sign in
          </Link>
        )}
        <button
          type="button"
          className="btn btn-secondary"
          onClick={handleReset}
          disabled={resetting}
        >
          {resetting ? 'Resetting...' : 'Reset demo'}
        </button>
      </div>
    </header>
  )
}
