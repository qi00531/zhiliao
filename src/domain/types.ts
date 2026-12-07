export type SourceKind = 'pdf' | 'image' | 'url' | 'text'

export interface EvidenceViewModel {
  title: string
  kind: SourceKind
  preview: string
  excerpt: string
  locator: string
  url?: string | null
  links?: Array<{ label: string; url: string }>
  linkPrefix?: string
  related?: Array<{ snapshotId: string; title: string }>
}

export type WatchFrequency = 'adaptive' | 'immediate' | 'daily' | 'weekly' | 'manual'
