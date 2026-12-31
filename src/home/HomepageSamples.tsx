import { Stamp } from '../board/Stamp'
import cover from '../assets/sample-cover.svg'

const samples = [
  { source: 'group', label: '微信群 · 项目组', title: '周五前提交项目最终版', detail: '材料仍放在群文件，提交前确认最新版本。' },
  { source: 'github', label: 'GitHub · desktop', title: '核心依赖发布了兼容性更新', detail: '新版本修复了数据同步中的重复事件问题。' },
  { source: 'wechat', label: '微信公众号 · 产品笔记', title: 'Agent 产品如何处理多信源上下文', detail: '将用户的长期偏好与当前任务分开记录。' },
] as const

export function HomepageSamples({ urgent }: { urgent?: boolean }) {
  const cards = samples.filter(item => urgent === undefined || (item.source === 'group') === urgent)
    .map(item => <article className="reading-card" key={item.title}>
      <Stamp source={item.source} image={item.source === 'wechat' ? cover : null} />
      <div className="reading-copy">
        <h2>{item.title}</h2>
        <p>{item.detail}</p>
        <div className="reading-origin">{item.label}</div>
      </div>
    </article>)
  return urgent === undefined ? <section aria-label="示例内容">{cards}</section> : cards
}
