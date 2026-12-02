export type LanRequest = {
  readonly method: string
  readonly path: string
  readonly headers: Readonly<Record<string, string>>
}

export type LanResponse = {
  readonly statusCode: number
  readonly headers: Readonly<Record<string, string>>
  readonly body: string
}

export type LanRequestHandler = (request: LanRequest) => Promise<LanResponse>

export type LanRecentFile = {
  readonly id: string
  readonly fileName: string
  readonly extension: string
  readonly openedAt: string
}

export type LanSearchEntry = {
  readonly id: string
  readonly documentName: string
  readonly text: string
  readonly createdAt?: number
  readonly kind: 'highlight' | 'note'
}

export type LanReadingPosition = {
  readonly currentPageNumber?: number
  readonly anchor?: {
    readonly pageNumber: number
    readonly textId: string
    readonly offset: number
    readonly text: string
  } | null
}

export type LanHighlightEndpoint = {
  readonly selectionId: string
  readonly offset: number
}

export type LanReaderHighlight = {
  readonly id: string
  readonly text: string
  readonly start: LanHighlightEndpoint
  readonly end: LanHighlightEndpoint
}

export type LanReaderDocumentInput = {
  readonly format: 'pdf' | 'epub' | 'txt'
  readonly readBytes: () => Promise<Uint8Array<ArrayBuffer>>
  /** Opaque identity including storage and byte revision. */
  readonly cacheKey?: string
  readonly readingPosition?: LanReadingPosition | null
  readonly highlights?: readonly LanReaderHighlight[]
}

export type LanReaderSource = {
  readonly listRecentFiles: () => Promise<readonly LanRecentFile[]>
  readonly openDocument: (id: string) => Promise<LanReaderDocumentInput | null>
  readonly listSearchEntries: () => Promise<readonly LanSearchEntry[]>
}

export type LanReaderOptions = {
  readonly password: string
  readonly getSource: () => Promise<LanReaderSource>
}
