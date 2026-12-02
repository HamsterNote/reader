import { Button, Icon } from '@hamster-note/components'
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState
} from 'react'
import { buildReaderCommentTree } from '../../comments'
import {
  createReaderComment,
  removeCommentSubtree
} from '../../storage/commentStorage'
import type {
  ReaderComment,
  ReaderCommentChangeDetail,
  ReaderCommentsChangeHandler,
  ReaderCommentThreadNode
} from '../../types/comments'
import { usePageBrowserDrag } from '../IntermediateDocumentViewer/usePageBrowserDrag'

export type CommentSidebarTarget = {
  highlightId?: string
  focus: 'composer' | 'thread' | 'close'
}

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

type Editor = {
  mode: 'reply' | 'update'
  comment: ReaderComment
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
  const labelId = useId()
  const panel = useRef<HTMLElement>(null)
  const focusCloseButton = useCallback(() => {
    panel.current
      ?.querySelector<HTMLButtonElement>('.hamster-reader__page-browser-close')
      ?.focus()
  }, [])
  const input = useRef<HTMLTextAreaElement>(null)
  const matchingComment = useRef<HTMLElement>(null)
  const wasOpen = useRef(false)
  const writing = useRef(false)
  const submittedHighlightIds = useRef<readonly string[] | undefined>(undefined)
  const requestedHighlightId = useRef<string | undefined>(undefined)
  const [draft, setDraft] = useState('')
  const [draftHighlightId, setDraftHighlightId] = useState<string>()
  const [editor, setEditor] = useState<Editor | null>(null)
  const [confirmId, setConfirmId] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  const [saveError, setSaveError] = useState<string>()
  const open = target !== null
  const dragging = usePageBrowserDrag({
    elementRef: panel,
    isOpen: open,
    onDismiss: onClose,
    edge: 'right'
  })
  const tree = useMemo(() => buildReaderCommentTree(comments), [comments])
  const highlightId = target?.highlightId
  const matchingId = highlightId
    ? comments.find((comment) => comment.highlightIds.includes(highlightId))?.id
    : undefined

  useLayoutEffect(() => {
    if (open && !wasOpen.current) focusCloseButton()
    if (!open && wasOpen.current) restoreFocus()
    wasOpen.current = open
  }, [open, restoreFocus, focusCloseButton])

  useLayoutEffect(() => {
    requestedHighlightId.current = target?.highlightId
    if (submittedHighlightIds.current === undefined) {
      setEditor(null)
      setDraft('')
      setDraftHighlightId(target?.highlightId)
    }
    setConfirmId(null)
    if (target?.focus === 'composer') input.current?.focus()
    if (target?.focus === 'thread') {
      if (matchingComment.current) {
        matchingComment.current.focus({ preventScroll: true })
        matchingComment.current.scrollIntoView?.({ block: 'nearest' })
      } else focusCloseButton()
    }
  }, [target, focusCloseButton])

  useEffect(() => {
    if (!open) return
    const ownerDocument = panel.current?.ownerDocument
    const handleEscape = (event: KeyboardEvent) => {
      if (
        event.key !== 'Escape' ||
        !panel.current?.contains(event.target as Node)
      )
        return
      event.preventDefault()
      event.stopPropagation()
      if (confirmId) setConfirmId(null)
      else onClose()
    }
    ownerDocument?.addEventListener('keydown', handleEscape, true)
    return () =>
      ownerDocument?.removeEventListener('keydown', handleEscape, true)
  }, [open, onClose, confirmId])

  const clearEditor = () => {
    submittedHighlightIds.current = undefined
    setDraft('')
    setEditor(null)
    setDraftHighlightId(requestedHighlightId.current)
    setSaveError(undefined)
  }

  const change = async (
    next: readonly ReaderComment[],
    detail: ReaderCommentChangeDetail,
    onSaved: () => void
  ) => {
    if (!onChange || writing.current) return
    writing.current = true
    setPending(true)
    setSaveError(undefined)
    try {
      await onChange(next, detail)
      onSaved()
    } catch (error) {
      const message = error instanceof Error && error.message
      setSaveError(
        message ? `评论保存失败：${message}` : '评论保存失败，请重试。'
      )
    } finally {
      writing.current = false
      setPending(false)
    }
  }

  const submit = () => {
    const content = draft.trim()
    if (!content || writing.current) return
    const parent =
      editor && comments.find((comment) => comment.id === editor.comment.id)
    if (editor && !parent) return
    const updating = editor?.mode === 'update' && parent
    const comment = updating
      ? { ...parent, content, updatedAt: Date.now() }
      : createReaderComment({
          content,
          highlightIds:
            submittedHighlightIds.current ??
            parent?.highlightIds ??
            (draftHighlightId ? [draftHighlightId] : []),
          parentId: parent?.id
        })
    const next = updating
      ? comments.map((item) => (item.id === comment.id ? comment : item))
      : [...comments, comment]
    submittedHighlightIds.current = comment.highlightIds
    void change(
      next,
      {
        source: editor?.mode ?? 'add',
        commentId: comment.id,
        parentId: comment.parentId,
        highlightIds: comment.highlightIds
      },
      clearEditor
    )
  }

  const beginEdit = (mode: Editor['mode'], comment: ReaderComment) => {
    clearEditor()
    setEditor({ mode, comment })
    setDraft(mode === 'update' ? comment.content : '')
    input.current?.focus()
  }

  const deleteComment = (commentId: string) => {
    const next = removeCommentSubtree(comments, commentId)
    void change(next, { source: 'delete', commentId }, () => {
      if (editor && !next.some((item) => item.id === editor.comment.id))
        clearEditor()
      setConfirmId(null)
      focusCloseButton()
    })
  }
  const composerLabel = editor?.mode === 'update' ? '编辑评论' : '新评论'
  const renderComment = (comment: ReaderCommentThreadNode) => (
    <li key={comment.id}>
      <article
        className='hamster-reader__comment-entry'
        data-comment-id={comment.id}
        ref={comment.id === matchingId ? matchingComment : undefined}
        tabIndex={-1}
      >
        {comment.author && <span>{comment.author}</span>}
        <p>{comment.content}</p>
        <div className='hamster-reader__comment-actions'>
          {comment.highlightIds
            .filter((id) => highlightText.has(id))
            .map((id) => (
              <button
                key={id}
                type='button'
                className='hamster-reader__comment-chip'
                title={highlightText.get(id)}
                onClick={() => onJump(id)}
              >
                {highlightText.get(id) || '跳转到高亮'}
              </button>
            ))}
        </div>
        {onChange &&
          (confirmId === comment.id ? (
            <div className='hamster-reader__comment-actions'>
              <span>
                {comment.replies.length
                  ? '删除这条评论及其回复？'
                  : '删除这条评论？'}
              </span>
              <button
                type='button'
                disabled={pending}
                onClick={() => deleteComment(comment.id)}
              >
                确认删除
              </button>
              <button type='button' onClick={() => setConfirmId(null)}>
                取消
              </button>
            </div>
          ) : (
            <div className='hamster-reader__comment-actions'>
              <button
                type='button'
                disabled={pending}
                onClick={() => beginEdit('reply', comment)}
              >
                回复
              </button>
              <button
                type='button'
                disabled={pending}
                onClick={() => beginEdit('update', comment)}
              >
                编辑
              </button>
              <button
                type='button'
                disabled={pending}
                onClick={() => setConfirmId(comment.id)}
              >
                删除
              </button>
            </div>
          ))}
      </article>
      {comment.replies.length > 0 && (
        <ol>{comment.replies.map(renderComment)}</ol>
      )}
    </li>
  )

  return (
    <aside
      ref={panel}
      id={id}
      aria-labelledby={labelId}
      aria-hidden={!open}
      inert={!open}
      className={[
        'hamster-reader__page-browser hamster-reader__comment-sidebar',
        open && 'hamster-reader__page-browser--open',
        dragging && 'hamster-reader__page-browser--dragging'
      ]
        .filter(Boolean)
        .join(' ')}
      data-testid='comment-sidebar'
    >
      <div className='hamster-reader__page-browser-toolbar'>
        <span id={labelId} className='hamster-reader__page-browser-title'>
          评论 ({comments.length})
        </span>
        <Button
          type='button'
          size='small'
          variant='ghost'
          className='hamster-reader__page-browser-close'
          aria-label='关闭评论'
          onClick={onClose}
        >
          <Icon name='close' />
        </Button>
      </div>
      <div className='hamster-reader__comment-threads'>
        {tree.length ? <ol>{tree.map(renderComment)}</ol> : <p>暂无评论</p>}
      </div>
      {(saveError || loadError) && (
        <p className='hamster-reader__comment-error' role='alert'>
          {saveError ?? loadError}
        </p>
      )}
      {onChange && (
        <form
          className='hamster-reader__comment-composer'
          aria-busy={pending}
          onSubmit={(event) => {
            event.preventDefault()
            submit()
          }}
        >
          <label>
            {editor?.mode === 'reply' ? '回复' : composerLabel}
            {!editor && draftHighlightId && (
              <span
                className='hamster-reader__comment-context'
                title={highlightText.get(draftHighlightId)}
              >
                {highlightText.get(draftHighlightId) || '已绑定高亮'}
              </span>
            )}
            <textarea
              ref={input}
              value={draft}
              rows={3}
              disabled={pending}
              onChange={(event) => setDraft(event.currentTarget.value)}
            />
          </label>
          <div className='hamster-reader__comment-actions'>
            <button type='submit' disabled={pending || !draft.trim()}>
              {editor?.mode === 'update' ? '保存' : '发送'}
            </button>
            {(editor ||
              (submittedHighlightIds.current !== undefined && saveError)) && (
              <button type='button' disabled={pending} onClick={clearEditor}>
                取消
              </button>
            )}
          </div>
        </form>
      )}
    </aside>
  )
}
