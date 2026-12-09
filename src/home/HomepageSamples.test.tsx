import { render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { HomepageSamples } from './HomepageSamples'

describe('HomepageSamples', () => {
  it('shows three clearly labelled examples without fake source actions', () => {
    render(<HomepageSamples />)

    const samples = screen.getByRole('region', { name: '示例内容' })
    expect(within(samples).getByText('周五前提交项目最终版')).toBeVisible()
    expect(within(samples).getByText('核心依赖发布了兼容性更新')).toBeVisible()
    expect(within(samples).getByText('Agent 产品如何处理多信源上下文')).toBeVisible()
    expect(within(samples).queryByRole('link')).not.toBeInTheDocument()
    expect(within(samples).queryByRole('button')).not.toBeInTheDocument()
  })
})
