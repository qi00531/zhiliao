import { SourceConnectionRow } from './SourceConnectionRow'
import type { SourceConnection, SourceConnectionId } from './types'

export function SourceConnections({ sources, busyId, onToggle, onManage }: {
  sources: SourceConnection[]
  busyId: SourceConnectionId | null
  onToggle: (id: SourceConnectionId, enabled: boolean) => void
  onManage: (id: SourceConnectionId) => void
}) {
  return <section className="settings-group source-connections" aria-labelledby="source-connections-title">
    <h2 id="source-connections-title">信源连接</h2>
    <div className="source-connection-list">
      {sources.map((source) => <div data-testid="source-connection" key={source.id}>
        <SourceConnectionRow
          source={source}
          busy={busyId === source.id}
          onToggle={onToggle}
          onManage={onManage}
        />
      </div>)}
    </div>
  </section>
}
