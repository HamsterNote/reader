import type {
  ReaderComment,
  ReaderCommentDocument,
  ReaderCommentStorage
} from '../types/comments'

export const READER_COMMENT_STORAGE_VERSION = 3

type MigratedCommentInput = {
  readonly highlightId: string
  readonly content: string
  readonly createdAt: number
  readonly id?: string
}

let fallbackCommentIdCounter = 0

export function createReaderComment(input: {
  readonly content: string
  readonly highlightIds?: readonly string[]
  readonly parentId?: string | null
  readonly author?: string
}): ReaderComment {
  return {
    ...input,
    id: generateCommentId(),
    createdAt: Date.now(),
    highlightIds: [...new Set(input.highlightIds)],
    parentId: input.parentId ?? null
  }
}

export function encodeReaderComment(
  comment: ReaderComment
): ReaderCommentDocument {
  const { id, content, highlightIds, parentId, createdAt, updatedAt, author } =
    comment
  return {
    id,
    name: '评论',
    thumbnail: '',
    metadata: { title: '', summary: '' },
    notes: {
      schemaVersion: 1,
      data: {
        type: 'doc',
        content: content.split('\n').map((line, index) => ({
          type: 'paragraph',
          attrs: { nodeId: `${id}:${index}` },
          ...(line ? { content: [{ type: 'text' as const, text: line }] } : {})
        }))
      }
    },
    comment: {
      highlightIds: [...highlightIds],
      parentId,
      createdAt,
      ...(updatedAt === undefined ? {} : { updatedAt }),
      ...(author === undefined ? {} : { author })
    }
  }
}

export function decodeReaderComment(value: unknown): ReaderComment | null {
  if (
    !isPlainRecord(value) ||
    typeof value.name !== 'string' ||
    typeof value.thumbnail !== 'string' ||
    !isPlainRecord(value.metadata) ||
    typeof value.metadata.title !== 'string' ||
    typeof value.metadata.summary !== 'string' ||
    !isPlainRecord(value.notes) ||
    value.notes.schemaVersion !== 1 ||
    !isPlainRecord(value.notes.data) ||
    value.notes.data.type !== 'doc' ||
    !Array.isArray(value.notes.data.content) ||
    !isPlainRecord(value.comment)
  )
    return null

  const lines: string[] = []
  for (const paragraph of value.notes.data.content) {
    if (!isPlainRecord(paragraph) || paragraph.type !== 'paragraph') return null
    const nodes = paragraph.content ?? []
    if (!Array.isArray(nodes)) return null
    let line = ''
    for (const node of nodes) {
      if (
        !isPlainRecord(node) ||
        node.type !== 'text' ||
        typeof node.text !== 'string'
      )
        return null
      line += node.text
    }
    lines.push(line)
  }
  return parseReaderComment({
    ...value.comment,
    id: value.id,
    content: lines.join('\n')
  })
}

export function createReaderCommentStorage(io: {
  read(): string | null | Promise<string | null>
  write(value: string): void | Promise<void>
}): ReaderCommentStorage {
  return {
    async load() {
      return parseComments(await io.read())
    },
    async save(comments) {
      await io.write(serializeComments(comments))
    }
  }
}

export function parseComments(raw: string | null): ReaderComment[] {
  if (raw === null || raw.trim() === '') return []

  try {
    const parsed: unknown = JSON.parse(raw)
    return parseCommentStorage(parsed)
  } catch {
    return []
  }
}

export function serializeComments(comments: readonly ReaderComment[]): string {
  if (hasDuplicateCommentIds(comments))
    throw new Error('Cannot save a comment snapshot with duplicate IDs')
  return JSON.stringify({
    version: READER_COMMENT_STORAGE_VERSION,
    comments: comments.map(encodeReaderComment)
  })
}

export function removeCommentSubtree(
  comments: readonly ReaderComment[],
  commentId: string
): ReaderComment[] {
  const removedIds = collectCommentSubtreeIds(comments, new Set([commentId]))
  return comments.filter((comment) => !removedIds.has(comment.id))
}

export function removeHighlightFromComments(
  comments: readonly ReaderComment[],
  highlightId: string
): ReaderComment[] {
  const strippedComments = comments.map((comment) => ({
    ...comment,
    highlightIds: comment.highlightIds.filter((id) => id !== highlightId)
  }))
  const zeroBoundIds = new Set(
    strippedComments
      .filter(
        (comment, index) =>
          comment.highlightIds.length === 0 &&
          comments[index]?.highlightIds.includes(highlightId)
      )
      .map((comment) => comment.id)
  )
  const removedIds = collectCommentSubtreeIds(strippedComments, zeroBoundIds)

  return strippedComments.filter((comment) => !removedIds.has(comment.id))
}

function parseCommentStorage(value: unknown): ReaderComment[] {
  if (!isPlainRecord(value)) return []

  if (value.version === READER_COMMENT_STORAGE_VERSION)
    return parseCurrentComments(value.comments)
  if (value.version === 2)
    return migrateDuplicateCommentIds(
      parseStoredComments(value.comments, parseReaderComment)
    )
  if (typeof value.version === 'number') return []
  return migrateDuplicateCommentIds(parseLegacyCommentRecord(value))
}

function parseCurrentComments(comments: unknown): ReaderComment[] {
  const parsed = parseStoredComments(comments, decodeReaderComment)
  return hasDuplicateCommentIds(parsed) ? [] : parsed
}

function hasDuplicateCommentIds(comments: readonly ReaderComment[]): boolean {
  return new Set(comments.map((comment) => comment.id)).size !== comments.length
}

function migrateDuplicateCommentIds(
  comments: ReaderComment[]
): ReaderComment[] {
  // Reserve original IDs first. V2 parent references continue to point to the
  // first record that used the original ID.
  const reserved = new Set(comments.map((comment) => comment.id))
  const seen = new Set<string>()
  let suffix = 0
  return comments.map((comment) => {
    if (!seen.has(comment.id)) {
      seen.add(comment.id)
      return comment
    }

    let id: string
    do {
      id = `${comment.id}-migrated-${++suffix}`
    } while (reserved.has(id))
    reserved.add(id)
    return { ...comment, id }
  })
}

function parseStoredComments(
  comments: unknown,
  parse: (value: unknown) => ReaderComment | null
): ReaderComment[] {
  if (!Array.isArray(comments)) return []

  return comments.flatMap((comment) => {
    const parsedComment = parse(comment)
    return parsedComment === null ? [] : [parsedComment]
  })
}

function parseLegacyCommentRecord(
  value: Record<string, unknown>
): ReaderComment[] {
  return Object.entries(value).flatMap(([highlightId, entry]) =>
    parseLegacyCommentEntry(highlightId, entry)
  )
}

function parseLegacyCommentEntry(
  highlightId: string,
  value: unknown
): ReaderComment[] {
  if (typeof value === 'string') {
    return [
      createMigratedComment({
        highlightId,
        content: value,
        createdAt: Date.now()
      })
    ]
  }

  if (!Array.isArray(value)) return []

  return value.flatMap((item) => {
    const parsedComment = parseLegacyCommentItem(highlightId, item)
    return parsedComment === null ? [] : [parsedComment]
  })
}

function parseLegacyCommentItem(
  highlightId: string,
  value: unknown
): ReaderComment | null {
  if (!isPlainRecord(value)) return null

  const content = value.content
  if (typeof content !== 'string') return null

  const id = typeof value.id === 'string' ? value.id : generateCommentId()
  const createdAt =
    typeof value.createdAt === 'number' ? value.createdAt : Date.now()

  return createMigratedComment({ highlightId, content, createdAt, id })
}

function parseReaderComment(value: unknown): ReaderComment | null {
  if (!isPlainRecord(value)) return null

  const id = value.id
  const highlightIds = parseHighlightIds(value.highlightIds)
  const content = value.content
  const createdAt = value.createdAt
  const updatedAt = value.updatedAt
  const parentId = value.parentId
  const author = value.author

  if (
    typeof id !== 'string' ||
    highlightIds === null ||
    typeof content !== 'string' ||
    typeof createdAt !== 'number' ||
    !Number.isFinite(createdAt) ||
    (updatedAt !== undefined &&
      (typeof updatedAt !== 'number' || !Number.isFinite(updatedAt))) ||
    (author !== undefined && typeof author !== 'string') ||
    (parentId !== null && typeof parentId !== 'string')
  ) {
    return null
  }

  return {
    id,
    highlightIds,
    content,
    createdAt,
    ...(updatedAt === undefined ? {} : { updatedAt }),
    ...(author === undefined ? {} : { author }),
    parentId
  }
}

function parseHighlightIds(value: unknown): readonly string[] | null {
  if (!Array.isArray(value)) return null
  if (!value.every((highlightId) => typeof highlightId === 'string')) {
    return null
  }
  return Array.from(new Set(value))
}

function createMigratedComment(input: MigratedCommentInput): ReaderComment {
  return {
    id: input.id ?? generateCommentId(),
    highlightIds: [input.highlightId],
    content: input.content,
    createdAt: input.createdAt,
    parentId: null
  }
}

function collectCommentSubtreeIds(
  comments: readonly ReaderComment[],
  initialRemovedIds: ReadonlySet<string>
): ReadonlySet<string> {
  const removedIds = new Set(initialRemovedIds)
  let changed = true

  while (changed) {
    changed = false
    for (const comment of comments) {
      if (
        comment.parentId !== null &&
        removedIds.has(comment.parentId) &&
        !removedIds.has(comment.id)
      ) {
        removedIds.add(comment.id)
        changed = true
      }
    }
  }

  return removedIds
}

function generateCommentId(): string {
  if (
    typeof crypto !== 'undefined' &&
    typeof crypto.randomUUID === 'function'
  ) {
    return crypto.randomUUID()
  }
  fallbackCommentIdCounter += 1
  return `comment-${Date.now()}-${fallbackCommentIdCounter}`
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
