import React from 'react'
import { NavLink } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'

export const Sidebar: React.FC = () => {
  const { user } = useAuth()

  const studentLinks = [
    { to: '/', label: 'Quest Feed' },
    { to: '/progress', label: 'Progress & Milestones' },
    { to: '/rewards', label: 'Rewards & Gifting' },
    { to: '/coupons', label: 'My Coupons' },
    { to: '/dineout', label: 'Dineout Booking' },
  ]

  const coordinatorLinks = [
    { to: '/coordinator', label: 'Coordinator Hub' },
    { to: '/', label: 'All Quests' },
    { to: '/rewards', label: 'My Rewards' },
    { to: '/coupons', label: 'My Coupons' },
  ]

  const staffLinks = [
    { to: '/claim', label: 'Claim Staff Gift' },
    { to: '/coupons', label: 'My Coupons' },
  ]

  const links = !user
    ? [{ to: '/login', label: 'Sign In' }]
    : user.role === 'COORDINATOR'
      ? coordinatorLinks
      : user.role === 'STAFF'
        ? staffLinks
        : studentLinks

  return (
    <aside className="sidebar">
      <div>
        <div className="sidebar-brand">
          <span className="brand-badge">
            <span className="brand-dot" />
            Swiggy Campus Quests
          </span>
          <span className="brand-sub">Under25 &amp; Campus Clubs</span>
        </div>

        <nav className="sidebar-links" style={{ marginTop: 24 }}>
          {links.map((link) => (
            <NavLink
              key={link.to}
              to={link.to}
              end={link.to === '/'}
              className={({ isActive }) => `sidebar-link ${isActive ? 'active' : ''}`}
            >
              <span>{link.label}</span>
            </NavLink>
          ))}
        </nav>
      </div>

      <div className="sidebar-note">
        <strong>Milestone Rewards:</strong> Unlock a reward every 3 approved quests (Keep or Gift to
        campus staff).
      </div>
    </aside>
  )
}
