import React from 'react'
import { Link } from 'react-router-dom'
import type { QuestWithStatus } from '../services/api'

interface QuestCardProps {
  quest: QuestWithStatus
}

export const QuestCard: React.FC<QuestCardProps> = ({ quest }) => {
  const isCompleted = quest.mySubmissionStatus === 'approved'
  const isPending = quest.mySubmissionStatus === 'pending'

  return (
    <article className="card">
      <div className="row-between">
        <div className="row-gap">
          {!quest.requiresSpend && <span className="badge badge-green">No spend needed</span>}
          {isCompleted && <span className="badge badge-orange">Completed</span>}
          {isPending && <span className="badge badge-amber">Pending review</span>}
        </div>
        <span className={`badge ${quest.status === 'open' ? 'badge-gray' : 'badge-red'}`}>
          {quest.status}
        </span>
      </div>
      <h3 className="card-title">{quest.name}</h3>
      <p className="muted" style={{ margin: 0, flex: 1 }}>
        {quest.description}
      </p>
      <div className="row-between" style={{ paddingTop: 6, borderTop: '1px solid var(--border)' }}>
        <span className="muted" style={{ fontSize: '0.8rem' }}>
          By {quest.coordinatorName}
        </span>
        <Link to={`/quests/${quest.id}`} className="btn btn-primary" style={{ padding: '7px 12px' }}>
          {isCompleted ? 'Completed' : 'View & Submit'}
        </Link>
      </div>
    </article>
  )
}
