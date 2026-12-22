import React from 'react'
import { Navigate, Route, Routes } from 'react-router-dom'
import { Navbar, Sidebar } from './components'
import { useAuth } from './context/AuthContext'
import {
  CoordinatorPage,
  CouponsPage,
  DineoutPage,
  LoginPage,
  ProgressPage,
  QuestDetail,
  QuestsFeed,
  RewardsPage,
  StaffClaimPage,
} from './pages'
import './App.css'

const RequireAuth: React.FC<{ children: React.ReactElement }> = ({ children }) => {
  const { user, loading } = useAuth()
  if (loading) return <div className="card">Checking session...</div>
  if (!user) return <Navigate to="/login" replace />
  return children
}

const App = () => {
  return (
    <div className="app-shell">
      <Sidebar />
      <div className="app-content">
        <Navbar />
        <main className="app-main">
          <Routes>
            <Route path="/login" element={<LoginPage />} />
            <Route path="/claim" element={<StaffClaimPage />} />
            <Route path="/claim/:token" element={<StaffClaimPage />} />
            <Route
              path="/"
              element={
                <RequireAuth>
                  <QuestsFeed />
                </RequireAuth>
              }
            />
            <Route
              path="/quests/:id"
              element={
                <RequireAuth>
                  <QuestDetail />
                </RequireAuth>
              }
            />
            <Route
              path="/progress"
              element={
                <RequireAuth>
                  <ProgressPage />
                </RequireAuth>
              }
            />
            <Route
              path="/rewards"
              element={
                <RequireAuth>
                  <RewardsPage />
                </RequireAuth>
              }
            />
            <Route
              path="/coupons"
              element={
                <RequireAuth>
                  <CouponsPage />
                </RequireAuth>
              }
            />
            <Route
              path="/dineout"
              element={
                <RequireAuth>
                  <DineoutPage />
                </RequireAuth>
              }
            />
            <Route
              path="/coordinator"
              element={
                <RequireAuth>
                  <CoordinatorPage />
                </RequireAuth>
              }
            />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </main>
        <footer className="app-footer">Prototype - simulated Swiggy integration</footer>
      </div>
    </div>
  )
}

export default App
