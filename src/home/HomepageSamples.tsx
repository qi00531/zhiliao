const samples = [
  {
    kind: '行动', source: '微信群聊', tone: 'action', marker: '→',
    title: '周五前提交项目最终版', detail: '材料仍放在群文件，提交前确认最新版本。',
  },
  {
    kind: '需要知道', source: 'GitHub', tone: 'changed', marker: '!',
    title: '核心依赖发布了兼容性更新', detail: '新版本修复了数据同步中的重复事件问题。',
  },
  {
    kind: '文章', source: '微信公众号', tone: 'new', marker: '+',
    title: 'Agent 产品如何处理多信源上下文', detail: '来自示例公众号 · 今天 09:30',
  },
] as const

export function HomepageSamples() {
  return <section className="homepage-samples" aria-label="示例内容">
    <header className="homepage-samples__header">
      <span>示例内容</span>
      <small>真实信息到达后自动隐藏</small>
    </header>
    {samples.map((sample) => <article className={`signal signal--${sample.tone}`} key={sample.title}>
      <div className="signal__rail" aria-hidden="true"><span>{sample.marker}</span></div>
      <div className="signal__body">
        <div className="signal__meta">
          <span className="signal__kind">{sample.kind}</span>
          <span>{sample.source}</span>
        </div>
        <h2>{sample.title}</h2>
        <p className="homepage-samples__note">{sample.detail}</p>
      </div>
    </article>)}
  </section>
}
