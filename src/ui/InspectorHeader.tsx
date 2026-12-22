import type { ReactNode } from 'react'
import { Trash2 } from 'lucide-react'

export function InspectorHeader({ icon, title, onDelete, actions }: { icon: ReactNode; title: string; onDelete?: () => void; actions?: ReactNode }) {
  return (
    <div className="inspector__header">
      <span className="inspector__icon">{icon}</span>
      <h2>{title}</h2>
      {actions}
      {onDelete && (
        <button className="icon-btn icon-btn--ghost icon-btn--danger" onClick={onDelete} data-tip="Delete  ⌫" aria-label="Delete">
          <Trash2 size={15} />
        </button>
      )}
    </div>
  )
}
