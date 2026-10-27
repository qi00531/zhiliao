import type { RssItemDto } from './types'
import { RssItem } from './RssItem'

export function RssItems({ items, onEvidence, onSaveKnowledge }: { items: RssItemDto[]; onEvidence: (item: RssItemDto) => void; onSaveKnowledge?: (item: RssItemDto) => Promise<void> }) {
  return <>{items.map((item) => <RssItem key={item.id} item={item} onEvidence={onEvidence} onSaveKnowledge={onSaveKnowledge} />)}</>
}
