import { useState } from 'react'
import { CodeXml, MessagesSquare, MessageCircle, Radio, Rss, Video } from 'lucide-react'

const marks = {
  bilibili: [Video, '#df6892'], wechat: [Radio, '#26a580'], rss: [Rss, '#ed8646'],
  group: [MessagesSquare, '#36ad6d'], github: [CodeXml, '#283031'], chat: [MessageCircle, '#17836d'],
} as const

export function Stamp({ source, image }: { source: keyof typeof marks; image?: string | null }) {
  const [failed, setFailed] = useState<string>()
  const [Icon, color] = marks[source]
  const covered = image && image !== failed
  return <div aria-hidden="true" className={covered ? 'stamp stamp--covered' : 'stamp'}>
    {image && <img key={image} src={image} hidden={!covered} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed(image)} />}
    <i style={{ backgroundColor: color }}><Icon /></i>
  </div>
}
