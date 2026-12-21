import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { PdfAnnotationHistoryContext } from '../src/components/Reader/useAnnotationHistory'
import type { BridgeHostSnapshot } from '../src/bridge/hostSession'
import { ReaderDataStore } from '../src/host/readerDataStore'
import { createReaderHostSession } from '../src/host/readerHostSession'
import {
  restoreReaderSnapshot,
  serializeReaderSnapshot,
  type ReaderSnapshot
} from '../src/host/readerSnapshot'
import type { ReaderComment } from '../src/types/comments'
import { createWebBridgeClient } from '../webview/src/bridgeClient'
import { ReaderSurface } from '../webview/src/ReaderSurface'
import { crossPageDocument, crossPageRange } from './fixtures/pdf-cross-page'
import { getAllSelectionProps } from './mocks/selection'
import { mockElementSize, setScrollContainerSize } from './setup'

const fileId = `f_${'a'.repeat(32)}`

async function connect(initial: ReaderSnapshot) {
  const values = new Map<string, string>()
  let rejectFollowup = true
  const storage = {
    read: async (key: string) => values.get(key) ?? null,
    write: async (key: string, value: string) => {
      if (
        rejectFollowup &&
        key.includes('.snapshot.') &&
        JSON.parse(value).revision > 1
      )
        throw new Error('storage full')
      values.set(key, value)
    },
    remove: async (key: string) => {
      values.delete(key)
    }
  }
  const store = new ReaderDataStore(storage)
  const snapshot = {
    data: serializeReaderSnapshot(initial),
    progress: null,
    revision: 0
  }
  await store.upsert({
    fileId,
    fileName: 'book.pdf',
    format: 'pdf',
    size: 1,
    modifiedAt: 0,
    importedAt: 0,
    cachedUri: 'file:///book.pdf',
    snapshot
  })

  const persist = vi.fn(
    (next: BridgeHostSnapshot, previous?: BridgeHostSnapshot) =>
      previous
        ? store.saveRebasedSnapshot(fileId, previous, next)
        : store.saveSnapshot(fileId, next)
  )
  const host = createReaderHostSession({
    sessionId: 'reading',
    sourceToken: 'reader',
    descriptor: { fileId, format: 'pdf', fileUrl: 'file:///book.pdf' },
    confirmedSnapshot: snapshot,
    persist,
    sendToWeb: (message) => client.handleMessage(message)
  })
  const error = vi.fn()
  const client = createWebBridgeClient({
    sessionId: 'reading',
    sourceToken: 'reader',
    post: (raw) => {
      host.handleRawMessage(raw).catch(() => undefined)
    },
    retryTimeoutMs: 100,
    onError: error
  })
  client.start()
  await waitFor(() => expect(client.getRevision()).toBe(0))
  return {
    client,
    host,
    persist,
    error,
    resume: () => {
      rejectFollowup = false
    },
    reopen: async () => {
      const record = await new ReaderDataStore(storage).get(fileId)
      return restoreReaderSnapshot(record!.snapshot.data)
    }
  }
}

function comment(
  id: string,
  highlightIds: string[],
  parentId: string | null = null
): ReaderComment {
  return { id, highlightIds, content: id, parentId, createdAt: 1 }
}

const baseRange = crossPageRange(false)
const first = {
  ...baseRange,
  text: 'previous',
  end: { selectionId: 'page-1', offset: 8 }
}
const second = {
  ...baseRange,
  id: 'fragment-2',
  text: 'abcdefg',
  start: { selectionId: 'page-2', offset: 0 },
  selectionGroup: { id: 'logical', index: 1 }
}
const retained = { ...second, id: 'retained', selectionGroup: undefined }
const unrelated = comment('untouched', [retained.id])
const mixed = comment('mixed', [first.id, second.id, retained.id])

async function showToolbar() {
  const viewport = screen.getByTestId('intermediate-document-text-viewer')
  const paper = viewport.querySelector<HTMLElement>(
    '.hamster-reader__intermediate-text-spacer'
  )!
  await act(async () => {
    setScrollContainerSize(viewport, { width: 600, height: 400 })
    mockElementSize(paper, { width: 600, height: 400 })
  })
  await waitFor(() => expect(viewport).toHaveAttribute('aria-busy', 'false'))
  const click = {
    pointerId: 1,
    isPrimary: true,
    button: 0,
    clientX: 300,
    clientY: 40
  }
  fireEvent.pointerDown(viewport, click)
  fireEvent.pointerUp(viewport, click)
  fireEvent.click(viewport, { ...click, detail: 1 })
  await screen.findByTestId('tool-bottom-bar')
}

async function editOrDelete(action: 'edit' | 'delete') {
  if (action === 'delete') {
    fireEvent.click(screen.getByRole('button', { name: '目录' }))
    fireEvent.click(screen.getByRole('tab', { name: '高亮' }))
    fireEvent.click(screen.getByTestId('page-browser-delete-highlight-saved'))
    fireEvent.click(await screen.findByRole('button', { name: '删除' }))
    return
  }

  const selection = getAllSelectionProps().find((props) =>
    props.selectionId?.endsWith(':page-2')
  )!
  const range = selection.linkedData!.items.find(({ id }) => id === first.id)!
  act(() =>
    selection.onLinkedUpdateRange!({
      ...range,
      end: { ...range.end, offset: 6 }
    })
  )
}

it.each(['delete', 'edit'] as const)(
  'persists PDF Text group %s and comment unbinding together before a later save can fail',
  async (action) => {
    const initial: ReaderSnapshot = {
      data: {
        renderMode: 'text',
        textReadingProgress: { currentPageNumber: 2 },
        ranges: [first, second, retained]
      },
      comments: [
        comment('thread', [second.id]),
        comment('reply', [retained.id], 'thread'),
        mixed,
        unrelated
      ],
      migrated: false,
      extra: {}
    }
    const bridge = await connect(initial)
    try {
      render(
        <PdfAnnotationHistoryContext.Provider value={{}}>
          <ReaderSurface
            document={crossPageDocument(false)}
            source={{ format: 'pdf', data: new Uint8Array() }}
            initial={initial}
            onChange={bridge.client.sendChange}
          />
        </PdfAnnotationHistoryContext.Provider>
      )
      await showToolbar()
      await editOrDelete(action)
      await waitFor(() =>
        expect(bridge.error).toHaveBeenCalledWith(
          expect.objectContaining({
            code: 'ENGINE_FAILURE',
            message: '持久化失败：storage full'
          })
        )
      )
      const firstWrite = restoreReaderSnapshot(
        bridge.persist.mock.calls[0]![0].data
      )
      const expectedBindings =
        action === 'edit' ? [first.id, retained.id] : [retained.id]
      expect(firstWrite.data.ranges?.map(({ id }) => id)).toEqual(
        expectedBindings
      )
      if (action === 'edit')
        expect(firstWrite.data.ranges?.[0]?.end).toEqual({
          selectionId: 'page-2',
          offset: 6
        })
      expect(firstWrite.comments).toEqual([
        { ...mixed, highlightIds: expectedBindings },
        unrelated
      ])
      expect(bridge.client.getRevision()).toBe(1)
      const reopened = await bridge.reopen()
      expect(reopened.data.ranges).toEqual(firstWrite.data.ranges)
      expect(reopened.comments).toEqual(firstWrite.comments)

      bridge.resume()
      expect(await bridge.client.flushPending()).toBe(true)
      fireEvent.click(screen.getByTestId('tool-bottom-bar-undo'))
      expect(await bridge.client.flushPending()).toBe(true)
      const undone = await bridge.reopen()
      expect(undone.data.ranges).toEqual(initial.data.ranges)
      expect(undone.comments).toEqual(firstWrite.comments)
      expect(screen.getByTestId('tool-bottom-bar-undo')).toBeDisabled()
      fireEvent.click(screen.getByTestId('tool-bottom-bar-redo'))
      expect(await bridge.client.flushPending()).toBe(true)
      const redone = await bridge.reopen()
      expect(redone.data.ranges).toEqual(firstWrite.data.ranges)
      expect(redone.comments).toEqual(firstWrite.comments)
      expect(screen.getByTestId('tool-bottom-bar-redo')).toBeDisabled()
    } finally {
      bridge.client.dispose()
      bridge.host.dispose()
    }
  }
)
