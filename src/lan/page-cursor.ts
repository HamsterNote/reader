export type LanTextPosition = {
  readonly pageNumber: number
  readonly selectionId: string
  readonly offset: number
}

export function encodePageCursor(position: LanTextPosition): string {
  return btoa(encodeURIComponent(JSON.stringify(position)))
}

export function decodePageCursor(cursor: string): LanTextPosition | null {
  try {
    const value: unknown = JSON.parse(decodeURIComponent(atob(cursor)))
    if (
      typeof value !== 'object' ||
      value === null ||
      Array.isArray(value) ||
      !('pageNumber' in value) ||
      typeof value.pageNumber !== 'number' ||
      !('selectionId' in value) ||
      typeof value.selectionId !== 'string' ||
      !('offset' in value) ||
      typeof value.offset !== 'number' ||
      !Number.isSafeInteger(value.pageNumber) ||
      value.pageNumber < 1 ||
      !Number.isSafeInteger(value.offset) ||
      value.offset < 0
    ) {
      return null
    }
    return {
      pageNumber: value.pageNumber,
      selectionId: value.selectionId,
      offset: value.offset
    }
  } catch {
    return null
  }
}
