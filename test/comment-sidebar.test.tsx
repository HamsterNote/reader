import {
  fireEvent,
  render,
  screen,
  waitFor,
  within
} from '@testing-library/react'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import {
  CommentSidebar,
  type CommentSidebarTarget
} from '../src/components/Reader/CommentSidebar'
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
  const [sidebarTarget, setSidebarTarget] =
    useState<CommentSidebarTarget | null>(target)
  return (
    <>
      <button
        type='button'
        onClick={() => setSidebarTarget({ focus: 'close' })}
      >
        打开评论
      </button>
      <button
        type='button'
        onClick={() =>
          setSidebarTarget({ focus: 'composer', highlightId: 'range-b' })
        }
      >
        评论第二处高亮
      </button>
      <CommentSidebar
        id='comments'
        target={sidebarTarget}
        comments={comments}
        highlightText={highlights}
        onChange={async (next, detail) => {
          await save(next, detail)
          setComments(next)
        }}
        onClose={() => setSidebarTarget(null)}
        onJump={onJump}
        restoreFocus={() => undefined}
      />
    </>
  )
}

describe('CommentSidebar', () => {
  it('keeps associated comments navigable when the host is read-only', () => {
    const jump = vi.fn()
    render(
      <CommentSidebar
        id='comments'
        target={{ focus: 'close' }}
        comments={[initial]}
        highlightText={highlights}
        loadError='部分评论未能加载'
        onClose={vi.fn()}
        onJump={jump}
        restoreFocus={vi.fn()}
      />
    )
    expect(screen.getByRole('alert')).toHaveTextContent('部分评论未能加载')
    expect(screen.getByRole('button', { name: '关闭评论' })).toHaveFocus()
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: '删除' })
    ).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'First highlight' }))
    expect(jump).toHaveBeenCalledWith('range-a')
  })

  it('starts a fresh unsent draft when opened for another highlight', async () => {
    const save = vi.fn<ReaderCommentsChangeHandler>()
    render(<Fixture save={save} onJump={vi.fn()} />)
    fireEvent.change(screen.getByRole('textbox'), {
      target: { value: 'first unsent draft' }
    })
    fireEvent.click(screen.getByRole('button', { name: '评论第二处高亮' }))
    const input = screen.getByRole('textbox')
    expect(input).toHaveFocus()
    expect(input).toHaveValue('')
    expect(input).toHaveAccessibleDescription('Second highlight')
    fireEvent.change(input, { target: { value: 'bound to second highlight' } })
    fireEvent.click(screen.getByRole('button', { name: '发送' }))
    expect(await screen.findByText('bound to second highlight')).toBeVisible()
    expect(save).toHaveBeenCalledWith(
      [initial, expect.objectContaining({ highlightIds: ['range-b'] })],
      expect.objectContaining({ source: 'add', highlightIds: ['range-b'] })
    )
  })

  it('reopens a pending draft and retries with its original highlight after a delayed rejection', async () => {
    let rejectSave!: (error: Error) => void
    const pendingSave = new Promise<void>((_resolve, reject) => {
      rejectSave = reject
    })
    const save = vi
      .fn<ReaderCommentsChangeHandler>()
      .mockReturnValueOnce(pendingSave)
      .mockResolvedValueOnce(undefined)
    render(<Fixture save={save} onJump={vi.fn()} />)
    fireEvent.change(screen.getByRole('textbox'), {
      target: { value: 'retain this draft' }
    })
    fireEvent.click(screen.getByRole('button', { name: '发送' }))
    expect(save).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByRole('button', { name: '关闭评论' }))
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '打开评论' }))
    expect(screen.getByRole('textbox')).toHaveValue('retain this draft')
    expect(screen.getByRole('textbox')).toHaveAttribute('readonly')
    expect(screen.getByRole('button', { name: '发送' })).toBeDisabled()
    // Reject while the sidebar is closed as well, so the next open has to
    // recover the draft and its binding without a highlight in the open target.
    fireEvent.click(screen.getByRole('button', { name: '关闭评论' }))
    rejectSave(new Error('offline'))
    fireEvent.click(screen.getByRole('button', { name: '打开评论' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('offline')
    expect(screen.getByRole('textbox')).toHaveValue('retain this draft')
    expect(screen.getByRole('textbox')).toHaveAccessibleDescription(
      /First highlight/
    )
    expect(screen.getAllByRole('article')).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: '发送' }))
    expect(
      await screen.findByText('retain this draft', { selector: 'p' })
    ).toBeVisible()
    expect(save).toHaveBeenCalledTimes(2)
    expect(save).toHaveBeenLastCalledWith(
      [
        initial,
        expect.objectContaining({
          content: 'retain this draft',
          highlightIds: ['range-a']
        })
      ],
      expect.objectContaining({ source: 'add', highlightIds: ['range-a'] })
    )
    expect(screen.getByRole('textbox')).toHaveValue('')
  })

  it('renders plain text and routes each highlight chip to its own ID', () => {
    const jump = vi.fn()
    render(<Fixture save={vi.fn()} onJump={jump} />)
    expect(screen.getByText(initial.content).querySelector('em')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'First highlight' }))
    fireEvent.click(screen.getByRole('button', { name: 'Second highlight' }))
    expect(jump.mock.calls).toEqual([['range-a'], ['range-b']])
  })

  it('preserves the latest host bindings when retrying a failed text edit', async () => {
    const save = vi
      .fn<ReaderCommentsChangeHandler>()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(undefined)
    const props = {
      id: 'comments',
      target,
      highlightText: highlights,
      onChange: save,
      onClose: vi.fn(),
      onJump: vi.fn(),
      restoreFocus: vi.fn()
    }
    const { rerender } = render(
      <CommentSidebar {...props} comments={[initial]} />
    )
    fireEvent.click(screen.getByRole('button', { name: '编辑' }))
    fireEvent.change(screen.getByRole('textbox'), {
      target: { value: 'edited text' }
    })
    fireEvent.click(screen.getByRole('button', { name: '保存' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('offline')
    expect(save.mock.calls[0]?.[0][0]?.highlightIds).toEqual([
      'range-a',
      'range-b'
    ])

    const synced = { ...initial, highlightIds: ['range-b'], author: 'Host' }
    rerender(<CommentSidebar {...props} comments={[synced]} />)
    expect(screen.getByRole('textbox')).toHaveValue('edited text')
    fireEvent.click(screen.getByRole('button', { name: '保存' }))
    expect(save).toHaveBeenCalledTimes(2)
    expect(save).toHaveBeenLastCalledWith(
      [{ ...synced, content: 'edited text', updatedAt: expect.any(Number) }],
      {
        source: 'update',
        commentId: synced.id,
        parentId: synced.parentId,
        highlightIds: synced.highlightIds
      }
    )
    await waitFor(() =>
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    )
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
