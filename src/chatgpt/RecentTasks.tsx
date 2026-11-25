import { Link2 } from 'lucide-react'
import type { RecentChatTask } from './types'

export function RecentTasks({ tasks, onSource, onUpdate }: {
  tasks: RecentChatTask[]
  onSource: (task: RecentChatTask) => void
  onUpdate: (id: string, action: 'confirm' | 'ignore') => void
}) {
  if (!tasks.length) return null
  return <div className="recent-tasks" aria-label="近期任务">
    {tasks.map((task) => <article key={task.id} className="signal signal--action recent-task" data-testid="chatgpt-task">
      <div className="signal__rail" aria-hidden="true"><span>!</span></div>
      <div className="signal__body"><div className="signal__meta"><span className="signal__kind">行动</span><span>{task.status === 'suggested' ? '待确认' : '已确认'}</span></div>
        <h2>{task.title}</h2><div className="signal__actions">
          {task.status === 'suggested' && <><button className="text-action text-action--primary" onClick={() => onUpdate(task.id, 'confirm')}>确认行动</button><button className="text-action" onClick={() => onUpdate(task.id, 'ignore')}>忽略</button></>}
          <button className="text-action text-action--evidence" onClick={() => onSource(task)}><Link2 size={14} />查看来源</button>
        </div></div>
    </article>)}
  </div>
}
