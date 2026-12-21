import {
  CommentSidebar as SharedCommentSidebar,
  type CommentSidebarIntent,
  type CommentSidebarTarget as SharedCommentSidebarTarget,
  type CommentSidebarThread
} from '@hamster-note/components/comment-sidebar'
import { createRef, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { buildReaderCommentTree } from '../../comments'
import {
  createReaderComment,
  removeCommentSubtree
} from '../../storage/commentStorage'
import type {
  ReaderComment,
  ReaderCommentsChangeHandler,
  ReaderCommentThreadNode
} from '../../types/comments'
import { usePageBrowserDrag } from '../IntermediateDocumentViewer/usePageBrowserDrag'

export type CommentSidebarTarget =
  | { focus: 'close' }
  | { focus: 'composer' | 'thread'; highlightId: string }

type Props = {
  id: string
  target: CommentSidebarTarget | null
  comments: readonly ReaderComment[]
  highlightText: ReadonlyMap<string, string>
  loadError?: string
  onChange?: ReaderCommentsChangeHandler
  onClose: () => void
  onJump: (id: string) => void
  restoreFocus: () => void
}

function toSidebarThread(
  comment: ReaderCommentThreadNode,
  highlightText: ReadonlyMap<string, string>
): CommentSidebarThread {
  return {
    id: comment.id,
    content: comment.content,
    author: comment.author,
    associations: comment.highlightIds
      .filter((id) => highlightText.has(id))
      .map((id) => ({ id, text: highlightText.get(id) })),
    replies: comment.replies.map((reply) =>
      toSidebarThread(reply, highlightText)
    )
  }
}

function applyCommentIntent(
  comments: readonly ReaderComment[],
  intent: CommentSidebarIntent,
  onChange: ReaderCommentsChangeHandler
) {
  if (intent.type === 'delete') {
    return onChange(removeCommentSubtree(comments, intent.commentId), {
      source: 'delete',
      commentId: intent.commentId
    })
  }

  let comment: ReaderComment
  if (intent.type === 'add') {
    comment = createReaderComment({
      content: intent.content,
      highlightIds: intent.associationId ? [intent.associationId] : []
    })
  } else {
    const relatedId =
      intent.type === 'reply' ? intent.parentId : intent.commentId
    const related = comments.find((item) => item.id === relatedId)
    if (!related) throw new Error('评论已不存在。')
    comment =
      intent.type === 'update'
        ? { ...related, content: intent.content, updatedAt: Date.now() }
        : createReaderComment({
            content: intent.content,
            highlightIds: related.highlightIds,
            parentId: related.id
          })
  }

  return onChange(
    intent.type === 'update'
      ? comments.map((item) => (item.id === comment.id ? comment : item))
      : [...comments, comment],
    {
      source: intent.type,
      commentId: comment.id,
      parentId: comment.parentId,
      highlightIds: comment.highlightIds
    }
  )
}

export function CommentSidebar({
  id,
  target,
  comments,
  highlightText,
  loadError,
  onChange,
  onClose,
  onJump,
  restoreFocus
}: Props) {
  const [keepDraft, setKeepDraft] = useState(false)
  const [view, setView] = useState(() => ({
    target,
    key: 0,
    panel: createRef<HTMLElement>()
  }))
  if (target !== view.target) {
    // A fresh entry should use its own highlight. Keep the existing editor
    // across close/reopen while the host is saving or a retry is available.
    setView(
      target && !keepDraft
        ? { target, key: view.key + 1, panel: createRef<HTMLElement>() }
        : { ...view, target }
    )
  }
  const wasOpen = useRef(false)
  const open = target !== null
  const dragging = usePageBrowserDrag({
    elementRef: view.panel,
    isOpen: open,
    onDismiss: onClose,
    edge: 'right'
  })
  const threads = useMemo(
    () =>
      buildReaderCommentTree(comments).map((comment) =>
        toSidebarThread(comment, highlightText)
      ),
    [comments, highlightText]
  )
  const matchingId =
    target?.focus === 'thread'
      ? comments.find((comment) =>
          comment.highlightIds.includes(target.highlightId)
        )?.id
      : undefined
  const associationText =
    target?.focus === 'composer'
      ? highlightText.get(target.highlightId)
      : undefined
  const focusTarget = useMemo<SharedCommentSidebarTarget | undefined>(() => {
    switch (target?.focus) {
      case 'close':
        return target
      case 'composer':
        return {
          focus: 'composer',
          association: { id: target.highlightId, text: associationText }
        }
      case 'thread':
        return { focus: 'thread', commentId: matchingId }
    }
  }, [target, matchingId, associationText])

  useLayoutEffect(() => {
    if (!open && wasOpen.current) restoreFocus()
    wasOpen.current = open
  }, [open, restoreFocus])

  const className = [
    'hamster-reader__page-browser hamster-reader__comment-sidebar',
    open && 'hamster-reader__page-browser--open',
    dragging && 'hamster-reader__page-browser--dragging'
  ]
    .filter(Boolean)
    .join(' ')

  return (
    <SharedCommentSidebar
      key={view.key}
      ref={view.panel}
      id={id}
      className={className}
      open={open}
      target={focusTarget}
      threads={threads}
      loadError={loadError}
      onClose={onClose}
      onJump={onJump}
      onIntent={
        onChange &&
        (async (intent) => {
          setKeepDraft(true)
          await applyCommentIntent(comments, intent, onChange)
          setKeepDraft(false)
        })
      }
    />
  )
}
