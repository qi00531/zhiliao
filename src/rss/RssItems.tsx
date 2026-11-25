import type { RssItemDto } from './types'
import { RssItem } from './RssItem'

export function RssItems({ items, onEvidence, onSaveKnowledge, onAcknowledge }: { items: RssItemDto[]; onEvidence: (item: RssItemDto) => void; onSaveKnowledge?: (item: RssItemDto) => Promise<void>; onAcknowledge?: (item: RssItemDto) => void }) {
  return <>{items.map((item) => <RssItem key={item.id} item={item} onEvidence={onEvidence} onSaveKnowledge={onSaveKnowledge} onAcknowledge={onAcknowledge} />)}</>
}
