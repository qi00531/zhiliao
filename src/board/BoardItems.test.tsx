import { fireEvent, render, screen } from '@testing-library/react'
import { expect, it } from 'vitest'
import { BoardItems } from './BoardItems'
import { sourceLabels, type BoardEntry, type BoardSource } from './types'

it('keeps source, title, link, summary and tags aligned when an image fails', () => {
  const items = (Object.keys(sourceLabels) as BoardSource[]).map((source): BoardEntry => ({
    source, id: source, sourceLabel: '作者', title: source + ' 标题', summary: source + ' 摘要',
    sourceUrl: 'https://example.org/' + source, imageUrl: 'https://example.org/' + source + '.png',
    tags: [source + ' 标签'], publishedAt: '2026-12-01T10:00:00Z', status: 'completed',
  }))
  render(<BoardItems items={items} />)
  expect(screen.getAllByRole('article')).toHaveLength(3)
  for (const item of items) {
    const link = screen.getByRole('link', { name: item.title })
    expect(link).toHaveAttribute('href', item.sourceUrl)
    const card = link.closest('article')!
    const image = link.querySelector('img')!
    expect(image).toHaveAttribute('src', item.imageUrl!)
    expect(image.parentElement).toHaveClass('stamp--covered')
    fireEvent.error(image)
    expect(image.parentElement).not.toHaveClass('stamp--covered')
    expect(card.querySelector('.stamp i')).toBeVisible()
    expect(image).not.toBeVisible()
    for (const text of [sourceLabels[item.source], item.title, item.summary!, item.tags[0]]) {
      expect(card).toHaveTextContent(text)
    }
  }
})
