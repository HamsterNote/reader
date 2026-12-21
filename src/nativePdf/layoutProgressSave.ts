import {
  SAVE_DEBOUNCE_MS,
  SAVE_MAX_WAIT_MS
} from '../components/Reader/useLayoutReadingProgressSave'
import type { ReaderPagePositionBookmark } from '../types/readerData'
import { nativeProgressKey } from './hostProgress'

/** One timer pair per native writer. The consumer moves pending data to its save queue. */
export class NativeLayoutProgressSave {
  private pending?: ReaderPagePositionBookmark
  private debounce?: ReturnType<typeof setTimeout>
  private maxWait?: ReturnType<typeof setTimeout>
  private lastQueued?: string

  schedule(position: ReaderPagePositionBookmark, flush: () => void) {
    const previous = this.pending
      ? nativeProgressKey(this.pending)
      : this.lastQueued
    if (previous === nativeProgressKey(position)) return
    this.pending = position
    clearTimeout(this.debounce)
    this.debounce = setTimeout(flush, SAVE_DEBOUNCE_MS)
    this.maxWait ??= setTimeout(flush, SAVE_MAX_WAIT_MS)
  }

  /** Replace pending progress with the latest sample before a close or mode handoff. */
  take(latest?: ReaderPagePositionBookmark) {
    const position = latest ?? this.pending
    this.clear()
    if (!position) return undefined
    const key = nativeProgressKey(position)
    if (key === this.lastQueued) return undefined
    this.lastQueued = key
    return position
  }

  reset() {
    this.clear()
    this.lastQueued = undefined
  }

  private clear() {
    clearTimeout(this.debounce)
    clearTimeout(this.maxWait)
    this.debounce = this.maxWait = this.pending = undefined
  }
}
