import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { IntakeDrawer } from './IntakeDrawer'

describe('IntakeDrawer', () => {
  it('starts quiet with one disabled primary action and folded details', () => {
    render(<IntakeDrawer onClose={vi.fn()} onSubmit={vi.fn()} onUpload={vi.fn()} />)
    const dialog = screen.getByRole('dialog', { name: '接入信息' })
    expect(within(dialog).getAllByRole('button')).toHaveLength(2)
    expect(within(dialog).getByRole('button', { name: '接入' })).toBeDisabled()
    expect(within(dialog).getByText('导入范围').closest('details')).not.toHaveAttribute('open')
    expect(within(dialog).queryByRole('paragraph')).not.toBeInTheDocument()
  })

  it('submits pasted text and shows one concise result', async () => {
    const user = userEvent.setup()
    const onSubmit = vi.fn(async () => ({ id: '1', kind: 'text' as const, status: 'saved' as const, title: '结论', message: '已保存文字', analysisStatus: 'pending' as const }))
    render(<IntakeDrawer onClose={vi.fn()} onSubmit={onSubmit} onUpload={vi.fn()} />)
    await user.type(screen.getByLabelText('网址或文字'), '会议结论')
    await user.click(screen.getByRole('button', { name: '接入' }))
    expect(await screen.findByText('已保存 · 正在分析')).toBeVisible()
    expect(onSubmit).toHaveBeenCalledWith('会议结论', 'latest-20')
  })

  it('uploads a selected file instead of submitting textarea content', async () => {
    const user = userEvent.setup()
    const onSubmit = vi.fn()
    const onUpload = vi.fn(async () => ({ id: '1', kind: 'file' as const, status: 'saved' as const, title: 'brief.pdf', message: '已保存文件', analysisStatus: 'waiting_for_parser' as const }))
    render(<IntakeDrawer onClose={vi.fn()} onSubmit={onSubmit} onUpload={onUpload} />)
    await user.upload(screen.getByLabelText('上传文件'), new File(['pdf'], 'brief.pdf', { type: 'application/pdf' }))
    expect(screen.getByText('brief.pdf')).toBeVisible()
    await user.click(screen.getByRole('button', { name: '接入' }))
    expect(await screen.findByText('已保存 · 等待解析')).toBeVisible()
    expect(onUpload).toHaveBeenCalledOnce()
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it('shows a concise limitation and keeps the technical code folded', async () => {
    const user = userEvent.setup()
    const error = Object.assign(new Error('该网站限制直接读取'), { code: 'ACCESS_RESTRICTED' })
    render(<IntakeDrawer onClose={vi.fn()} onSubmit={vi.fn(async () => { throw error })} onUpload={vi.fn()} />)
    await user.type(screen.getByLabelText('网址或文字'), 'https://www.reuters.com/')
    await user.click(screen.getByRole('button', { name: '接入' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('该网站限制直接读取')
    const details = screen.getByText('技术信息').closest('details')
    expect(details).not.toHaveAttribute('open')
    expect(details).toHaveTextContent('ACCESS_RESTRICTED')
  })
})
