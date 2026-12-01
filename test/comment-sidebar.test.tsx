import {
  fireEvent,
  render,
  screen,
  waitFor,
  within
} from '@testing-library/react'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { CommentSidebar } from '../src/components/Reader/CommentSidebar'
import type {
  ReaderComment,
  ReaderCommentsChangeHandler
} from '../src/types/comments'

const initial: ReaderComment = {
  id: 'root',
  content: '<em>Plain</em>',
  highlightIds: ['range-a', 'range-b'],
  parentId: null,
  createdAt: 1
}
const target = { highlightId: 'range-a', focus: 'composer' } as const
const highlights = new Map([
  ['range-a', 'First highlight'],
  ['range-b', 'Second highlight']
])

function Fixture({
  save,
  onJump
}: {
  save: ReaderCommentsChangeHandler
  onJump: (id: string) => void
}) {
  const [comments, setComments] = useState<readonly ReaderComment[]>([initial])
  return (
    <CommentSidebar
      id='comments'
      target={target}
      comments={comments}
      highlightText={highlights}
      onChange={async (next, detail) => {
        await save(next, detail)
        setComments(next)
      }}
      onClose={() => undefined}
      onJump={onJump}
      restoreFocus={() => undefined}
    />
  )
}

describe('CommentSidebar', () => {
  it('renders plain text and routes each highlight chip to its own ID', () => {
    const jump = vi.fn()
    render(<Fixture save={vi.fn()} onJump={jump} />)
    expect(screen.getByText(initial.content).querySelector('em')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'First highlight' }))
    fireEvent.click(screen.getByRole('button', { name: 'Second highlight' }))
    expect(jump.mock.calls).toEqual([['range-a'], ['range-b']])
  })

  it('keeps a failed reply draft, then saves, edits, and deletes the subtree', async () => {
    const save = vi
      .fn<ReaderCommentsChangeHandler>()
      .mockRejectedValueOnce(new Error('offline'))
    render(<Fixture save={save} onJump={vi.fn()} />)
    const input = screen.getByRole('textbox')
    expect(input).toHaveFocus()
    fireEvent.change(input, { target: { value: '   ' } })
    expect(screen.getByRole('button', { name: '发送' })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: '回复' }))
    fireEvent.change(input, { target: { value: 'reply text' } })
    fireEvent.click(screen.getByRole('button', { name: '发送' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('offline')
    expect(input).toHaveValue('reply text')
    expect(screen.getAllByRole('article')).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: '发送' }))
    const reply = (
      await screen.findByText('reply text', { selector: 'p' })
    ).closest('article')!
    const root = screen.getAllByRole('article')[0]!
    expect(root.parentElement?.querySelector('ol')).toContainElement(reply)
    expect(save).toHaveBeenLastCalledWith(
      [
        initial,
        expect.objectContaining({
          parentId: 'root',
          highlightIds: initial.highlightIds
        })
      ],
      expect.objectContaining({ source: 'reply', parentId: 'root' })
    )
    fireEvent.click(within(reply).getByRole('button', { name: '编辑' }))
    fireEvent.change(input, { target: { value: 'edited reply' } })
    fireEvent.click(screen.getByRole('button', { name: '保存' }))
    await screen.findByText('edited reply')
    expect(save).toHaveBeenLastCalledWith(
      [
        initial,
        expect.objectContaining({
          content: 'edited reply',
          updatedAt: expect.any(Number)
        })
      ],
      expect.objectContaining({ source: 'update' })
    )
    fireEvent.click(within(root).getByRole('button', { name: '删除' }))
    fireEvent.click(within(root).getByRole('button', { name: '取消' }))
    expect(screen.getAllByRole('article')).toHaveLength(2)
    fireEvent.click(within(root).getByRole('button', { name: '删除' }))
    fireEvent.click(within(root).getByRole('button', { name: '确认删除' }))
    await waitFor(() =>
      expect(screen.queryByRole('article')).not.toBeInTheDocument()
    )
    expect(save).toHaveBeenLastCalledWith([], {
      source: 'delete',
      commentId: 'root'
    })
  })
})
