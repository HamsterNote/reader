# @hamster-note/reader

React reader component package for Hamster Note.

## 安装

Install the package and its peer dependencies:

```bash
yarn add @hamster-note/reader "@hamster-note/painting@>=0.8.4 <0.10" @hamster-note/selection@0.3.0 react react-dom
```

## 使用

Styles are not injected automatically. Import `@hamster-note/reader/style.css` explicitly before rendering `Reader`.

```tsx
import { Reader } from '@hamster-note/reader'
import type { ReaderProps } from '@hamster-note/reader'
import '@hamster-note/reader/style.css'

const document: NonNullable<ReaderProps['document']> = {
  id: 'demo-document',
  title: 'Hello Hamster',
  pages: []
}

export function App() {
  return <Reader document={document} emptyText='No document' />
}
```

### How It Works

`Reader` is parser-agnostic. It accepts an intermediate document (produced by parser packages such as `@hamster-note/pdf-parser`, `@hamster-note/docx-parser`, etc.) and renders it through the intermediate-document renderer. Layout pages use VirtualPaper reading mode by default, with contain mode disabled for continuous document navigation.

The browser Demo and Expo host use Foliate for EPUB and the official PDF.js viewer for PDF by default. Library consumers can supply `engineSource={{ format: 'epub', data: bytes }}` (or `format: 'pdf'`, with `workerSrc` when needed) alongside the compatibility `document`. Memoize the source per file; original bytes stay outside persisted `ReaderData`. EPUB uses Foliate in both modes; PDF Text keeps the compatible text view. Existing `document`-only consumers and other formats retain the shared renderer. Setup, acceptance evidence, backups and rollback are documented in `docs/ham91-final-acceptance.md`.

The renderer lazily loads page content on demand via a visibility-debounced queue with concurrency control and offscreen-release, designed for long documents without blocking the main thread.

#### Unified Reader data

Use `data` as the single persistence-friendly entry point for page crop, hidden pages, text and rectangle highlights, page drawings, the last VirtualPaper position/scale, and bookmarks. A field supplied through `data` takes precedence over its legacy flat prop; the flat props remain supported for compatibility.

```tsx
import { Reader } from '@hamster-note/reader'
import type { ReaderData } from '@hamster-note/reader'
import { useState } from 'react'

export function PersistedReader() {
  const [data, setData] = useState<ReaderData>({
    edgeCrop: {
      // Ratios use the original page size and may differ on every edge.
      all: { top: 0.05, right: 0.08, bottom: 0.04, left: 0.08 },
      // A page-specific crop replaces, rather than adds to, the global crop.
      pages: {
        'page-3': { top: 0.12, right: 0.03, bottom: 0.1, left: 0.03 }
      }
    },
    // Numbers are 1-based page numbers; strings are public page IDs.
    hiddenPages: [2, 'page-7'],
    ranges: [],
    rects: [],
    pagePaintings: {},
    virtualPaper: { x: 0, y: 0, scale: 1 },
    bookmarks: [
      {
        pageNumber: 1,
        textId: 'page-1-introduction',
        text: 'Introduction',
        offset: 0
      }
    ]
  })

  return (
    <Reader
      document={document}
      data={data}
      // Fired after a VirtualPaper pan/zoom gesture ends.
      onDataChange={setData}
      onSelect={(range) =>
        setData((current) => ({
          ...current,
          ranges: [...(current.ranges ?? []), range]
        }))
      }
      onPagePaintingsChange={(pagePaintings) =>
        setData((current) => ({ ...current, pagePaintings }))
      }
    />
  )
}
```

`edgeCrop` ratios are clamped to the valid page area. `edgeCrop.all` applies globally, while `edgeCrop.pages['page-N']` fully overrides it for that page. Visual edge crop is layout-mode only; `hiddenPages` applies to both layout and text modes. Invalid hidden-page values are ignored. Public page IDs always use `page-${pageNumber}`.

`onDataChange` reports the final VirtualPaper Layout position as `{ x, y, scale, anchor? }`, the native Layout viewport position through `data.layoutReadingProgress`, and the Text position as `{ currentPageNumber, anchor? }` through `data.textReadingProgress`. PDF.js Layout progress always stores `{ pageNumber, verticalPercentage }`, measured from the safe reading line within the displayed page, independently of text extraction. Other native Layout readers retain text-first progress. PDF Layout ↔ Text switching independently captures the first visible source character in the safe viewport, falling back to page proportion only after text is confirmed absent. `containMarginTop/Bottom/X` describe remaining overlap inside the reader; pass zero for space already reserved outside it. Historic Layout text anchors remain readable without an automatic rewrite. A text anchor stores `{ pageNumber, textId, text, offset }`; `offset` is the target text's character offset within that page, not within the whole document. Restoration uses `textId` first and falls back to the page-local `offset` when that ID no longer exists. The legacy shapes without `anchor` remain valid and restore by transform or page number.

Pass the saved `ReaderData` back to restore either reading position. Precise bookmark toggles are merged into `data.bookmarks` through the same `onDataChange` callback. Highlight, rectangle, and drawing edits continue to use their existing typed callbacks. The deprecated `bookmarkedPageNumbers` and `onTogglePageBookmark` APIs remain available for hosts that still use page-only bookmarks.

#### Lazy Page Loading Props

The following optional props control the lazy loading queue:

| Prop                   | Type     | Default | Description                                                                                                                                                                  |
| ---------------------- | -------- | ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `initialLoadedPages`   | `number` | `1`     | Number of pages to load immediately on mount (before visibility-based queue kicks in).                                                                                       |
| `pageLoadConcurrency`  | `number` | `3`     | Maximum number of pages loaded concurrently.                                                                                                                                 |
| `pageLoadEnterDelayMs` | `number` | `500`   | A non-initial page must remain continuously visible for this duration (ms) before its content load is enqueued. Prevents fast-scroll from triggering loads.                  |
| `pagePreloadRadius`    | `number` | `3`     | Number of adjacent pages to preload on each side of every visible page. The window is clipped safely at the beginning and end of the document.                               |
| `pageUnloadDelayMs`    | `number` | `5000`  | After a loaded page leaves the visible window, wait this duration (ms) before unloading its content back to an empty shell. Re-entering before the delay cancels the unload. |

#### Render Timing

To diagnose bottlenecks in the render pipeline, you can opt in to stage-by-stage timing logs. Production builds emit **no timing output by default**.

**Activation paths:**

1. **Callback prop** — receive every timing entry in code:

   ```tsx
   <Reader
     document={document}
     onIntermediateDocumentRenderTiming={(entry) => {
       console.table(entry)
     }}
   />
   ```

2. **Environment flag** — print `console.debug` logs when no callback is provided:
   ```bash
   VITE_HAMSTER_READER_INTERMEDIATE_TIMING=true
   ```

Each entry has the following shape:

| Field        | Type                  | Description                                                                                                                                                                               |
| ------------ | --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `stage`      | `string`              | One of `document-resolution`, `shell-rendering`, `initial-page-loading`, `content-extraction`, `page-content-rendering`, `visibility-lazy-loading`, `offscreen-unload`, `ocr-processing`. |
| `startedAt`  | `number`              | Start timestamp (ms).                                                                                                                                                                     |
| `endedAt`    | `number`              | End timestamp (ms).                                                                                                                                                                       |
| `durationMs` | `number`              | `endedAt - startedAt`.                                                                                                                                                                    |
| `pageNumber` | `number` _(optional)_ | Present for page-scoped stages.                                                                                                                                                           |
| `detail`     | `object` _(optional)_ | Stage-specific context such as `pageCount`, `textCount`, `imageCount`, or `status`.                                                                                                       |

#### Demo Upload Formats

The browser Demo supports uploading and previewing the following formats:

- **PDF** (`.pdf`)
- **TXT** (`.txt`)
- **DOCX** (`.docx`)
- **EPUB** (`.epub`)
- **Markdown** (`.md`, `.markdown`)
- **Images** (`.png`, `.jpg`, `.jpeg`, `.gif`, `.webp`, `.bmp`, `.svg`)

EPUB support uses `@hamster-note/epub-parser`. Both Layout and Text modes render the EPUB cover and embedded chapter images; reflowable EPUB pages still follow the parser's flow layout rather than fixed-layout fidelity.

## API Notes

### OCR

The default Reader toolbar includes an OCR toggle that starts off. Turn it on to recognize every loaded page immediately and automatically recognize pages loaded afterward. Hosts can control the same behavior with the `ocr` prop and `onOcrChange`, and listen for text selection updates with `onTextSelectionChange` and `onTextSelectionEnd`.

```tsx
<Reader
  document={document}
  ocr
  onTextSelectionChange={(text, detail) => {
    // handle selection change
  }}
  onTextSelectionEnd={(text, detail) => {
    // handle selection end
  }}
/>
```

`ocr` accepts two shapes:

| Value                             | Behavior                                                                                                                                                                                                 |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `true` / `{ enabled: true }`      | Auto mode: OCR runs for every currently loaded page and each page loaded afterward.                                                                                                                      |
| `{ enabled: true, pages: [...] }` | Manual mode: only the listed page numbers (1-based) are recognized and displayed. Removing a page from the list closes OCR for that page (in-flight results are discarded and the cache is invalidated). |
| `false` / `{ enabled: false }`    | Global off: all OCR text layers are cleared for the current document.                                                                                                                                    |

Recognized text is rendered as a transparent, selectable text layer on top of the page image. While a page is being recognized, the page shows an in-page loading badge that disappears on success or failure.

OCR always runs on the original-size page image (`IntermediatePage.getThumbnail(1)`), re-requested from the parser — never on the zoom-dependent display thumbnail. Recognition resolution is therefore stable across zoom levels, and the returned polygons align with the page coordinate space. Pages whose only image is an inline `thumbnail`/`image` property fall back to that inline image.

OCR results can be controlled by the host to avoid repeated recognition (for example, when restoring persisted data):

| Prop               | Type                                                                     | Description                                                                                                                                                                                                                                           |
| ------------------ | ------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `extraOCR`         | `(imageBase64: string) => IntermediatePage \| Promise<IntermediatePage>` | Optional external OCR provider. It receives the original-size page image and replaces the built-in image parser for recognition. Defaults to `undefined`.                                                                                             |
| `onOcrChange`      | `(enabled: boolean) => void`                                             | Fired when the default toolbar OCR toggle changes. When `ocr` is controlled, update the host value from this callback.                                                                                                                                |
| `ocrTexts`         | `Readonly<Record<number, readonly IntermediateText[]>>`                  | Controlled OCR text per page (1-based). Pages with data are rendered directly and never re-recognized; in manual mode only pages listed in `ocr.pages` are displayed.                                                                                 |
| `onOcrTextsChange` | `(pageNumber: number, texts: IntermediateText[]) => void`                | Fired when a page finishes OCR. Persist the result and pass it back via `ocrTexts`.                                                                                                                                                                   |
| `onOcrError`       | `(error: unknown, detail: { pageNumber: number }) => void`               | Fired when a page's OCR fails. A failed page is not retried until it is closed and reopened.                                                                                                                                                          |
| `ocrDebug`         | `boolean`                                                                | Dev/debug mode: OCR text is rendered visibly (black at 50% opacity) with a red outline instead of transparent, so you can verify recognition position and content. Rendering-only; stored/`onOcrTextsChange` data is unaffected. Defaults to `false`. |

```tsx
const [ocrPages, setOcrPages] = useState<number[]>([])
const [ocrTexts, setOcrTexts] = useState<Record<number, IntermediateText[]>>({})

<Reader
  document={document}
  ocr={{ enabled: true, pages: ocrPages }}
  extraOCR={async (imageBase64) => externalOcrService.recognize(imageBase64)}
  ocrTexts={ocrTexts}
  onOcrTextsChange={(pageNumber, texts) =>
    setOcrTexts((current) => ({ ...current, [pageNumber]: texts }))
  }
/>
```

### Text render mode

`Reader` uses `renderMode='layout'` by default. Set `renderMode='text'` to render a flow reading view that mounts and loads only the virtual pages currently visible in the scroll viewport.

Text mode renders document text and content-level `IntermediateImage` entries as normal flow content. Each image occupies its own row, and an available image `alt` value is shown as both accessible alternative text and a visible caption. Page base images, thumbnails, and OCR output are not rendered in Text mode. It uses the same linked ranges as layout mode, but derives current text-flow rectangles from each range's `selectionId + offset` anchors instead of rendering the persisted layout rectangles.

`containMarginX`, `containMarginTop`, and `containMarginBottom` apply directly to the Text-mode scroll viewport in screen pixels. `showPageBrowser` also works in Text mode, but exposes only the highlight and bookmark tabs; the unavailable page-preview tab is not rendered. Store `data.textReadingProgress` from `onDataChange` to restore the exact text at the top of the viewport after reopening a document.

### Dark mode

Pass `darkMode` to theme Reader content together with its built-in bottom toolbar and built-in selection, highlight, and rectangle popovers. In Layout mode the article is directly inverted while embedded images, canvases, videos, and SVG images are inverted a second time to preserve their source colors. Text mode uses black surfaces and white text without filtering images.

```tsx
<Reader document={document} darkMode={darkMode} />
```

`darkMode={true}` enables the complete dark theme, while `darkMode={false}` explicitly selects light content and chrome. Omitting the prop preserves compatibility with earlier releases: article content stays light, the built-in toolbar follows the operating-system color preference, and the built-in popovers retain their original dark appearance. Custom `bottomBar`, `selectionPopover`, `highlightPopover`, and `rectPopover` content remains responsible for its own theme.

### Text, rectangle, and drawing tools

In layout mode, `selectedTool` switches the active page interaction without replacing the virtualized reader. Existing zoom, page-range, OCR, lazy loading, and linked-selection behavior therefore remains available in every tool mode.

For documents with pages, `Reader` renders a built-in bottom toolbar by default. It includes undo/redo, Layout/Text mode, touch pan, edge crop, selection tools, drawing/highlight colors, and the font-scale menu when `fontScale` is provided. When drawing is active, the same bottom-bar area also renders `@hamster-note/painting`'s controlled painting tools, so every page shares the selected drawing tool, stroke color, width, and related options. Omit the value props to let Reader manage toolbar state internally, or pair them with their `on...Change` callbacks for controlled state.

Pass a React node through `bottomBar` to replace the built-in toolbar. Pass `bottomBar={null}` to disable it explicitly.

```tsx
const [selectedTool, setSelectedTool] = useState<ReaderPageTool>('text-selection')
const [pagePaintings, setPagePaintings] = useState<ReaderPagePaintingMap>({})

<Reader
  document={document}
  selectedTool={selectedTool}
  pagePaintings={pagePaintings}
  onPagePaintingsChange={setPagePaintings}
/>
```

- `text-selection` uses the same linked ranges in layout and text modes (`ranges`, `onHighlight`, `onUpdateRange`).
- `rect-selection` uses the existing rectangle API (`rects`, `onCreateRect`, `onUpdateRect`).
- `drawing` enables a per-page `PaintingBoard` with its internal toolbar disabled. Reader renders the shared `PaintingController` in its own bottom-bar area; `paintingTool` / `onPaintingToolChange` and `drawingStrokeColor` / `onDrawingStrokeColorChange` can control its tool and color. Painting map keys use stable public IDs such as `page-1` and `page-2`.
- An explicitly supplied legacy `tool` prop takes precedence over the text/rectangle mapping from `selectedTool`.
- `renderMode='text'` remains text-only and does not mount drawing or rectangle overlays.

## Text Selection (@hamster-note/selection)

`Reader` integrates [`@hamster-note/selection`](https://www.npmjs.com/package/@hamster-note/selection) to provide rich text-selection features, highlighted ranges, popovers, and programmatic control on top of the native browser `Selection` API.

The `<Selection>` component wraps page content inside `<VirtualPaper>` and is active by default. The legacy native callbacks (`onTextSelectionChange`, `onTextSelectionEnd`, `onSelectText`) continue to fire alongside the linked-range Selection component.

### Canonical linked range shape

Both render modes persist the Layout-compatible linked range shape. Each endpoint carries a public page `selectionId`, and overlay rectangles are grouped by that page id in `rectsBySelectionId`.

```ts
{
  id: 'highlight-1',
  text: 'Selected text',
  start: { selectionId: 'page-1', offset: 12 },
  end: { selectionId: 'page-2', offset: 34 },
  createdAt: Date.now(),
  overlayRectType: 'percent',
  rectsBySelectionId: {
    'page-1': [{ x: 0.1, y: 0.2, width: 0.5, height: 0.05 }],
    'page-2': [{ x: 0.05, y: 0.1, width: 0.4, height: 0.05 }]
  }
}
```

Public page ids are always `page-${pageNumber}` (for example, `page-1`, `page-2`). Internally, each `Reader` instance scopes runtime Selection ids so two Readers on the same page cannot collide, but public callbacks and stored data stay unscoped. You should only read and write the public `page-${pageNumber}` ids.

### Text-mode highlight geometry

`ReaderSelectionRange` is the only persisted highlight shape in both render modes. In text mode, `start.selectionId + start.offset` and `end.selectionId + end.offset` act as stable character anchors. The mounted text pages derive runtime rectangles again whenever font scale, line wrapping, page content, or container size changes. Persisted `rectsBySelectionId` remains available to layout mode and is never treated as current text-flow geometry.

EPUB also accepts historical native beta.3 highlights with `nativeTextSegments`. It reconstructs the original chapter text and verifies the display endpoints, canonical endpoints, section order and selected text before projecting both endpoints into the compatibility stream. Identical phrases alone never prove a native location. Missing provenance, ambiguous spaces, image placement or unverified cover/page order produce an unlocatable result; retain the original record and show that result to the user. A normal 3.0.0 range without native provenance keeps its existing coordinates.

Opening a native range does not rewrite it. After an explicit endpoint edit, callbacks include `epubRangeCoordinates: 'reader-compat-v1'`; persist this marker together with the updated endpoints and preserve the other fields. It prevents a second projection when reopening an edited range. Older clients do not understand this marker and must not edit these converted ranges. There is no bulk sidecar migration. Native color enums are host metadata; hosts should map them into `markerStyle.backgroundColor` only when an existing marker color is absent.

PDF reading order can differ from source order. When one selection spans disjoint source intervals, Reader emits one range per interval with `selectionGroup: { id: string, index: number }` (zero-based reading order). Persist this optional metadata with each range. Clicking any member selects the whole group in either mode; the PDF keeps separate rectangles and selection callbacks report only the original source fragments, excluding intervening unselected text. Ranges without this metadata remain independent. In browsers with one native DOM range, the PDF paints the logical group with its annotation overlays and copies the complete group text.

### Quick Start (linked selection)

```tsx
import { Reader } from '@hamster-note/reader'
import type { ReaderSelectionRange } from '@hamster-note/reader'
import '@hamster-note/reader/style.css' // includes Selection CSS
import { useState } from 'react'

const initialRanges: ReaderSelectionRange[] = [
  {
    id: 'highlight-1',
    text: 'Selected text on page 1',
    start: { selectionId: 'page-1', offset: 12 },
    end: { selectionId: 'page-1', offset: 34 },
    createdAt: Date.now(),
    overlayRectType: 'percent',
    rectsBySelectionId: {
      'page-1': [{ x: 0.1, y: 0.2, width: 0.5, height: 0.05 }]
    }
  }
]

export function App() {
  // 受控模式：Reader 不内部修改 ranges，由 onSelect 回调外部追加
  const [ranges, setRanges] = useState<ReaderSelectionRange[]>(initialRanges)

  return (
    <Reader
      document={document}
      ranges={ranges}
      overlayRectType='percent'
      onSelect={(range) => setRanges((prev) => [...prev, range])}
      onUpdateRange={(range) =>
        setRanges((prev) => prev.map((r) => (r.id === range.id ? range : r)))
      }
    />
  )
}
```

### Props

| Prop                     | Type                                                                        | Description                                                                                                                                                                                                   |
| ------------------------ | --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ranges`                 | `ReaderSelectionRange[]`                                                    | Controlled highlight ranges in the linked shape. Reader does not mutate this array.                                                                                                                           |
| `defaultRanges`          | `ReaderSelectionRange[]`                                                    | Initial ranges for uncontrolled mode (when `ranges` is omitted).                                                                                                                                              |
| `selectedRangeId`        | `string \| null`                                                            | Controlled currently-selected range ID.                                                                                                                                                                       |
| `defaultSelectedRangeId` | `string \| null`                                                            | Initial selected range ID for uncontrolled mode.                                                                                                                                                              |
| `onSelect`               | `(range: ReaderSelectionRange) => void`                                     | Fired when the user finishes a new selection. In uncontrolled mode, Reader appends the range internally before calling this.                                                                                  |
| `onSelectRange`          | `(id: string \| null) => void`                                              | Fired when the user clicks an existing highlight.                                                                                                                                                             |
| `onUpdateRange`          | `(range: ReaderSelectionRange) => void`                                     | Fired when the user drags a selected highlight range handle. In uncontrolled mode, Reader replaces the matching range internally before calling this; controlled callers must update their `ranges` array.    |
| `onHighlight`            | `(range: ReaderSelectionRange) => void`                                     | Fired when a range is highlighted via the ref API or via Reader's internal auto-highlight (when `autoHighlight` is enabled).                                                                                  |
| `onDragHighlight`        | `(highlight: ReaderSelectionRange) => void`                                 | Fired once when primary-button mouse movement over an existing highlight exceeds 4px, or when a stationary primary touch is held for 500ms. The callback receives the original public range object.           |
| `onSelectionStart`       | `(mousePos: ReaderMousePosition, selection: Selection) => void`             | Fired when a selection gesture begins.                                                                                                                                                                        |
| `onSelectionEnd`         | `(mousePos: ReaderMousePosition, selection: Selection) => void`             | Fired when a selection gesture ends (mouseup-based; touch selection may not trigger this).                                                                                                                    |
| `autoHighlight`          | `boolean`                                                                   | When true, completing a text selection automatically creates a highlight. Reader fires `onHighlight` but does not append to ranges array. Defaults to `false`.                                                |
| `highlightColor`         | `string`                                                                    | Default CSS color for highlight overlays. A range-specific `markerStyle.backgroundColor` takes precedence.                                                                                                    |
| `selectionColor`         | `string`                                                                    | Active selection color for non-PDF formats; PDF previews use the toolbar highlight color.                                                                                                                     |
| `showSelectionMagnifier` | `boolean`                                                                   | Enables endpoint magnifiers. PDF Layout, EPUB and PDF Text share a touch-only text lens; defaults to `true`.                                                                                                  |
| `selectionPopover`       | `React.ReactNode`                                                           | Custom popover content shown during active selection (before it becomes a highlight).                                                                                                                         |
| `highlightPopover`       | `React.ReactNode \| ((highlight: ReaderSelectionRange) => React.ReactNode)` | Custom popover content shown when an existing highlight is clicked. The renderer receives the original range object, so range-specific color and metadata can be displayed.                                   |
| `onCommentHighlight`     | `(highlight: ReaderSelectionRange) => Promise<ReaderSelectionRange>`        | Adds a comment button to the existing-highlight popover. The callback receives the original range reference. Resolve with that same range when the host comment UI closes; Reader then closes the popover.    |
| `selectionRef`           | `React.Ref<ReaderSelectionRef>`                                             | Reader-owned command ref, distinct from the upstream Selection component ref. Exposes `highlight()`, `clear()`, and additive `scrollToRange(id)` for jumping to an existing range.                            |
| `overlayRectType`        | `ReaderSelectionOverlayRectType`                                            | Controls whether selection overlay rectangles are stored/rendered as pixel (`'px'`) or percentage (`'percent'`) coordinates relative to the selection container. Defaults to `'percent'`.                     |
| `containMarginX`         | `number`                                                                    | Horizontal whitespace around the Layout virtual paper or Text scroll viewport.                                                                                                                                |
| `containMarginTop`       | `number`                                                                    | Independent top whitespace in screen pixels. It also positions the reading-progress rail.                                                                                                                     |
| `containMarginBottom`    | `number`                                                                    | Independent bottom whitespace in screen pixels. It also positions the reading-progress rail.                                                                                                                  |
| `containMarginY`         | `number`                                                                    | Deprecated symmetric vertical whitespace fallback. It is ignored when either independent vertical margin is supplied.                                                                                         |
| `showPageBrowser`        | `boolean`                                                                   | Shows the left-side browser. Layout mode exposes page, highlight, and bookmark tabs; Text mode exposes only highlight and bookmark tabs. Layout thumbnails share the lazy-loading cache. Defaults to `false`. |

The existing-highlight popover can use range-specific data and delegate the comment lifecycle to the host:

```tsx
<Reader
  ranges={ranges}
  selectedRangeId={selectedRangeId}
  highlightPopover={(highlight) => (
    <input
      type='color'
      value={String(highlight.markerStyle?.backgroundColor ?? '#ffc107')}
    />
  )}
  onCommentHighlight={(highlight) =>
    new Promise((resolve) => {
      openCommentEditor(highlight, () => resolve(highlight))
    })
  }
/>
```

### Exported Types

```ts
import type {
  ReaderSelectionRange, // linked: { id, text, start, end, rectsBySelectionId, overlayRectType? }
  ReaderSelectionOverlayRectType, // 'px' | 'percent'
  ReaderSelectionRef, // { highlight(): void; clear(): void; scrollToRange(id: string): void }
  ReaderMousePosition // { x, y }, viewport coordinates (clientX/clientY)
} from '@hamster-note/reader'
```

### Touch pan mode

`Reader` uses single-finger document panning by default:

```tsx
<Reader document={document} touchPanMode='single-finger' />
```

Set `touchPanMode='two-finger'` when the host app needs one-finger touch gestures for something else. In this mode, one finger no longer moves the document, while two-finger pinch zoom and pinch movement keep the same behavior as the default layout reader.

This prop applies to layout mode only. `renderMode='text'` does not mount `VirtualPaper`, so touch pan mode has no effect there.

### CSS

`@hamster-note/reader/style.css` already bundles the Selection library CSS (`.hsn-selection-*` classes). No additional import is needed.

### Legacy Selection Callbacks

The existing `onTextSelectionChange`, `onTextSelectionEnd`, and `onSelectText` callbacks are preserved for backward compatibility. They continue to fire through the native `mouseup`/`touchend`/`selectionchange` listeners on the viewer root element, independent of the `<Selection>` component. They are not affected by the linked range shape.

> **Note**: `onSelectionEnd` is **mouseup-based**. On touch devices, the selection-end signal relies on the legacy `touchend` listener (which fires `onTextSelectionEnd` / `onSelectText`), not `onSelectionEnd`.

### Demo Browser Storage

The browser Demo persists annotation metadata to localStorage keyed by filename. Layout and text-mode annotations share `{ version: 4, ranges: ReaderSelectionRange[], rects: ReaderSelectionRectangle[], paintings: Record<string, DrawingValue> }` under `hamster-reader-demo:highlights:{filename}`. Layout reading progress is stored as a precise text anchor or `{ pageNumber, verticalPercentage }` fallback under `hamster-reader-demo:layout-reading-progress:{filename}`. Text reading progress is stored as `{ currentPageNumber, anchor? }` under `hamster-reader-demo:text-reading-progress:{filename}`, and precise `ReaderBookmark[]` anchors use `hamster-reader-demo:bookmarks:{filename}`. Comments use the v3 HNN format below under `hamster-reader-demo:comments:{filename}`. Older unversioned bare highlight arrays, or legacy objects with flat numeric `start`/`end` and `rects`, are ignored and return `[]`. Legacy numeric Demo bookmarks are also ignored because they do not contain a text ID, text, or page-local offset and therefore cannot be safely converted to a precise bookmark. The library-level deprecated page-number bookmark API remains compatible. If the Demo has old metadata that cannot prove its location, recreate that annotation or bookmark instead.

After a file parses successfully, the Demo stores that source `File` in browser-local IndexedDB. PDF files use a two-phase flow: the Demo first reads the selected file into memory with byte progress, then shows a pending card; parsing and rendering begin only after you click **加载文件**. On reload, a saved PDF is restored to the same pending card instead of being parsed automatically. The Demo labels successful persistence beside the uploaded-file details and provides a **Forget saved file** button. Clearing the saved file does not dispose the document currently being read or delete its filename-keyed annotation metadata; use the browser's site-data controls to remove all Demo storage.

### Programmatic Control

`selectionRef` exposes Reader-level commands. `highlight()` and `clear()` are forwarded to the active page Selection instances; `scrollToRange(id)` is implemented by Reader to translate the VirtualPaper viewport to an existing range while preserving the current scale.

```tsx
import { useRef } from 'react'
import type { ReaderSelectionRef } from '@hamster-note/reader'

const selectionRef = useRef<ReaderSelectionRef>(null)

// Highlight the current native selection as a range
selectionRef.current?.highlight()

// Clear all highlights
selectionRef.current?.clear()

// Scroll the viewer to a specific range by id
selectionRef.current?.scrollToRange('highlight-1')
```

#### PDF anchor navigation (`scrollToAnchor`)

PDF 的公开 `scrollToAnchor(anchor, options?)` 返回 `Promise<void>`，语义固定：

- **目标不可见或未挂载**（页不在当前可见集合、页面节点已 detached、或祖先 `display:none`）：在入口检查处**立即 reject**，错误为 `目标页面不可用，原位置已保留`。不会排队等待页面重新可见；调用方应视为「当前不可用」，在用户再次操作时重试。此类拒绝发生在触碰 PDF.js 之前，不会产生 `offsetParent is not set` 诊断。
- **正常路径**：定位矩形应用、PDF.js 报告目的位置后 resolve；**不代表 canvas/页面渲染完成**。
- 10 秒超时或被更新导航取代时 reject。超时/被取代的请求**可能已经调用过** PDF.js 定位，只是不再保证后续完成；“未触碰 PDF.js”仅适用于上面的入口不可用拒绝。

### PDF text pagination diagnostics

PDF 文字模式分页根节点（`.hamster-reader__viewport-pagination`）暴露只读 `data-pdf-text-*` 属性，供宿主在失败注入或 Playwright 失败现场抓取；它们不参与 ready 判定，只反映当前快照：

| 属性                           | 含义                                                             |
| ------------------------------ | ---------------------------------------------------------------- |
| `data-pdf-text-generation`     | 当前文档 generation                                              |
| `data-pdf-text-revision`       | 分页状态 revision                                                |
| `data-pdf-text-ready`          | 分页是否 ready（与控件禁用同一来源）                             |
| `data-pdf-text-busy`           | 翻页事务是否进行中                                               |
| `data-pdf-text-gate`           | 是否已接管一次翻页、等待稳定                                     |
| `data-pdf-text-target-page`    | 目标源页                                                         |
| `data-pdf-text-turn-sequence`  | 已被接受的分页翻页次数；点击被忽略（未 ready/busy/gate）时不增长 |
| `data-pdf-text-last-turn-page` | 最近一次被接受的翻页目标页（首次前缺失）                         |
| `data-pdf-text-error`          | 当前页加载/恢复错误（存在时）                                    |

宿主无需新增回调。归因必须按**同一 generation 内的差值**分段，顺序固定，不要用绝对值或在 generation 变化时比较：

1. **未接受**：点击前后 `turn-sequence` 无增量 → reader 没接住这次翻页，属 reader 侧。
2. **已接受未完成/失败**：`turn-sequence` 有增量，但 `ready=false` 或 `busy=true` 或 `gate=true` 或 `error` 非空 → 翻页尚未完成或已失败，仍属 reader 侧；此时 `target-page` 可能已变但页面未就绪，不能归因宿主。
3. **已完成并发布**：`turn-sequence` 有增量，且 `ready=true`、`gate=false`、`error` 为空、`target-page` 已到目标页；只有此时 sidecar 仍未变化，才归因桥接/落盘（宿主侧）。

## Comments

`Reader` keeps comments controlled by the host and provides a right sidebar in PDF layout, PDF text and EPUB. Pass `comments` and `onCommentsChange` to enable editing, or pass just `comments` for a read-only sidebar. Open it with the comment icon, a highlight's comment count, or 评论 in the selection popover. Commenting on a new text selection first saves it as a highlight. Comment bodies are plain text. Replies inherit the parent's highlight bindings.

```ts
type ReaderComment = {
  id: string
  highlightIds: readonly string[] // one comment can bind multiple highlights (M:N)
  content: string
  createdAt: number
  updatedAt?: number
  parentId: string | null // null for root comments; set for replies
  author?: string
}
```

### Props

| Prop               | Type                          | Description                                                                                                                                         |
| ------------------ | ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `comments`         | `readonly ReaderComment[]`    | Controlled comment list. Reader does not mutate this array.                                                                                         |
| `onCommentsChange` | `ReaderCommentsChangeHandler` | Called with the next list and change detail. Return a promise for asynchronous saves. A rejected save shows an error and keeps the draft available. |
| `commentsError`    | `string`                      | Displays a host error in the sidebar, such as a failed load.                                                                                        |

`detail.source` is one of `'add'`, `'reply'`, `'update'`, `'delete'`, `'bind-highlights'`, or `'external-sync'`. The detail may also carry `commentId`, `parentId`, and `highlightIds` for the affected entities.

```tsx
import { useEffect, useMemo, useState } from 'react'
import { Reader, createReaderCommentStorage } from '@hamster-note/reader'
import type { ReaderComment, ReaderProps } from '@hamster-note/reader'

// Mount with key={fileId} so each document has its own controlled state.
export function DocumentReader({
  fileId,
  ...reader
}: ReaderProps & { fileId: string }) {
  const store = useMemo(
    () =>
      createReaderCommentStorage({
        read: () => localStorage.getItem(`comments:${fileId}`),
        write: (json) => localStorage.setItem(`comments:${fileId}`, json)
      }),
    [fileId]
  )
  const [comments, setComments] = useState<readonly ReaderComment[]>()
  const [error, setError] = useState<string>()
  useEffect(() => {
    let active = true
    void store.load().then(
      (loaded) => {
        if (active) setComments(loaded)
      },
      () => {
        if (active) setError('无法加载评论')
      }
    )
    return () => {
      active = false
    }
  }, [store])
  return (
    <Reader
      {...reader}
      comments={comments ?? []}
      commentsError={error}
      onCommentsChange={
        comments &&
        (async (next, detail) => {
          await store.save(next, detail)
          setComments(next)
        })
      }
    />
  )
}
```

Pass asynchronous `read` and `write` functions for IndexedDB or a remote adapter. The `ReaderCommentStorage` contract loads a document's complete comment list and saves the next snapshot after add, reply, edit or confirmed subtree deletion. A host can implement `save(next, detail)` directly to apply individual mutations or perform conflict detection. The host owns concurrency across readers and external writes.

### HNN storage

The built-in adapter serializes `{ version: 3, comments: ReaderCommentDocument[] }`. Every comment document has `id`, `name`, `thumbnail`, `metadata`, and `notes`. The `notes` object has `schemaVersion: 1` and a ProseMirror `doc` with one paragraph per line. The `comment` extension holds `highlightIds`, `parentId`, `createdAt`, and optional `updatedAt` and `author`. Use `encodeReaderComment` / `decodeReaderComment` for per-record storage, `serializeComments` / `parseComments` for the v3 container, and `createReaderComment` to construct a new runtime comment.

The decoder reads v2 snapshots and legacy highlight-to-string or highlight-to-array maps. During migration, repeated comment IDs are reassigned, and existing v2 replies remain attached to the first comment with the original ID. The next successful save writes v3 under the original key. Malformed entries are skipped and unsupported numeric versions return an empty list. The v3 format requires unique IDs and supports plain-text paragraphs.

### Helpers

The package exports pure helpers for deriving views over the comment list:

| Helper                         | Signature                                    | Description                                                                                                                                                          |
| ------------------------------ | -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `getCommentsByHighlightId`     | `(comments, highlightId) => ReaderComment[]` | Comments bound to one highlight, ordered by `createdAt` (ties keep input order).                                                                                     |
| `getCommentCountByHighlightId` | `(comments) => Record<string, number>`       | Comment count per bound highlight ID. Binding is M:N, so one comment increments the count of every ID in its `highlightIds`; replies are counted too.                |
| `buildReaderCommentTree`       | `(comments) => ReaderCommentThreadNode[]`    | Builds a reply tree. A comment whose `parentId` is missing from the list is treated as a root. Roots and replies are ordered by `createdAt` (ties keep input order). |

`ReaderCommentThreadNode` is `ReaderComment` plus a recursive `replies: readonly ReaderCommentThreadNode[]`.

### Highlight badge counts

`Reader` derives range badge counts from `comments` across all three modes. An explicitly supplied `commentCountByRangeId` takes precedence. Rectangular-selection badges continue to take their counts from `commentCountByRectId`.

### Undo/redo

Comments are excluded from `ReaderAnnotationHistoryValue`; undo/redo does not touch comments.

### Demo behavior

The browser Demo persists comments in localStorage and prunes bindings when a highlight is deleted. Comments that lose their last binding are deleted with their replies. Comments created without a highlight remain available.

## Annotation History (undo/redo)

`Reader` can track undoable snapshots of annotation state. This is an opt-in feature; it is disabled by default.

The snapshot includes text ranges, rectangle selections, drawings, and active IDs:

```ts
{
  ranges: ReaderSelectionRange[]
  rects: ReaderSelectionRectangle[]
  pagePaintings?: ReaderPagePaintingMap
  selectedRangeId: string | null
  selectedRectId: string | null
}
```

`pagePaintings?: ReaderPagePaintingMap` extends this value with complete documents for all pages. Omitting it preserves current drawings; `{}` explicitly clears them. Reader uses one file history for drawing, text, and rectangle commits, including unloaded pages. Comments remain outside history.

A complete stroke or shape creates one entry. Supported object edits and eraser gestures each create one entry, even when they affect multiple objects. Cancellation, empty edits, revision-only changes, zoom, and tool settings preserve redo. A valid new annotation edit clears the entire redo branch. Existing `selectionRef.clear()` still clears only text/rectangle annotations.

Drawing commits emit history source `drawing` before the ordinary drawing callbacks. Hosts that save through `onPagePaintingsChange` should treat `drawing` as a status notification. On undo/redo, atomically apply `ranges`, `rects`, and `pagePaintings` from the history target and save once. Replay does not emit ordinary drawing callbacks. See `docs/drawing-history.md`.

### Props

| Prop                        | Type                                                                                        | Default | Description                                                                     |
| --------------------------- | ------------------------------------------------------------------------------------------- | ------- | ------------------------------------------------------------------------------- |
| `annotationHistory`         | `boolean \| ReaderAnnotationHistoryOptions`                                                 | `false` | Enable annotation history. Passing `true` is equivalent to `{ enabled: true }`. |
| `onAnnotationHistoryChange` | `(next: ReaderAnnotationHistoryValue, detail: ReaderAnnotationHistoryChangeDetail) => void` | —       | Fired after the history present state changes. Required for controlled mode.    |

```ts
type ReaderAnnotationHistoryOptions = {
  enabled?: boolean
  resetKey?: string | number
}
```

`onAnnotationHistoryChange` receives the new snapshot and a detail object:

```ts
type ReaderAnnotationHistoryChangeDetail = {
  source: ReaderAnnotationHistoryChangeSource
  status: ReaderAnnotationHistoryStatus
}
```

`source` is one of:

- `'drawing'` — a complete drawing edit was committed
- `'select'` — a new text range was selected
- `'highlight'` — a range was confirmed via the ref API or auto-highlight
- `'update-range'` — an existing range was updated (for example, by dragging a handle)
- `'create-rect'` — a new rectangle selection was created
- `'update-rect'` — an existing rectangle was updated
- `'clear'` — all annotations were cleared
- `'undo'` — the host or UI called `undo()`
- `'redo'` — the host or UI called `redo()`
- `'reset'` — history was reset, usually because `resetKey` changed
- `'external-sync'` — the snapshot was synced from an external controlled update

`status` contains:

```ts
{
  enabled: boolean
  canUndo: boolean
  canRedo: boolean
  pastCount: number
  futureCount: number
}
```

### Ref commands

When history is enabled, `selectionRef` exposes undo/redo commands:

| Command                       | Return                          | Description                                                                      |
| ----------------------------- | ------------------------------- | -------------------------------------------------------------------------------- |
| `undo()`                      | `boolean`                       | Reverts to the previous snapshot. Returns `false` when there is nothing to undo. |
| `redo()`                      | `boolean`                       | Reapplies the next snapshot. Returns `false` when there is nothing to redo.      |
| `canUndo()`                   | `boolean`                       | Whether at least one past snapshot exists.                                       |
| `canRedo()`                   | `boolean`                       | Whether at least one future snapshot exists.                                     |
| `getAnnotationHistoryState()` | `ReaderAnnotationHistoryStatus` | Returns the full status object.                                                  |

### `resetKey`

Use `resetKey` to clear the undo/redo stacks when the user opens a different file or document. This is safer than comparing `annotationHistory` props deeply because it keeps the prop reference stable and lets `Reader` reset history explicitly.

```tsx
<Reader
  document={document}
  annotationHistory={{ enabled: true, resetKey: document.id }}
/>
```

A change to `resetKey` drops `past` and `future`, sets `present` to the current ranges/rects/drawings/selections, and fires `onAnnotationHistoryChange` with source `'reset'`.

### Controlled mode

In controlled mode, the host keeps the `ranges`, `rects`, and `pagePaintings` state and echoes it back through props. `onAnnotationHistoryChange` is the canonical update path when history is enabled.

```tsx
import { useRef, useState } from 'react'
import { Reader } from '@hamster-note/reader'
import type {
  ReaderAnnotationHistoryValue,
  ReaderSelectionRange,
  ReaderSelectionRectangle,
  ReaderSelectionRef
} from '@hamster-note/reader'

export function App({ document }) {
  const selectionRef = useRef<ReaderSelectionRef>(null)
  const [ranges, setRanges] = useState<ReaderSelectionRange[]>([])
  const [rects, setRects] = useState<ReaderSelectionRectangle[]>([])
  const [pagePaintings, setPagePaintings] = useState<
    NonNullable<ReaderAnnotationHistoryValue['pagePaintings']>
  >({})

  return (
    <Reader
      document={document}
      ranges={ranges}
      rects={rects}
      pagePaintings={pagePaintings}
      onPagePaintingsChange={setPagePaintings}
      annotationHistory={{ enabled: true, resetKey: document.id }}
      onAnnotationHistoryChange={(next: ReaderAnnotationHistoryValue) => {
        setRanges(next.ranges)
        setRects(next.rects)
        if (next.pagePaintings !== undefined)
          setPagePaintings(next.pagePaintings)
      }}
    />
  )
}

// Later:
selectionRef.current?.undo()
selectionRef.current?.redo()
```

Undo and redo return `false` when `onAnnotationHistoryChange` is not provided, because `Reader` has no way to apply the recovered snapshot in controlled mode.

### Default toolbar and Demo shortcuts

Reader's built-in bottom toolbar always shows Undo and Redo buttons. Their disabled states follow Reader's internal annotation-history status; when annotation history is disabled, both commands remain disabled.

The browser Demo additionally attaches demo-only keyboard shortcuts:

- `Ctrl/Cmd+Z` — undo
- `Ctrl/Cmd+Shift+Z` or `Ctrl/Cmd+Y` — redo

These shortcuts are ignored when the active element is an `input`, `textarea`, or `[contenteditable]`, so they do not interfere with editable UI. These shortcuts are part of the Demo, not the library; hosts should wire their own shortcut logic and call `selectionRef.current?.undo()` / `redo()`.

## Peer Dependencies

- `react@^19.0.0`
- `react-dom@^19.0.0`

## 开发脚本

- `yarn dev`: start the local Vite dev server.
- `yarn build:lib`: build the library output in `dist/`.
- `yarn build:demo`: build the local demo output in `demo-dist/`.
- `yarn build:all`: build the library and demo.
- `yarn build`: run `yarn build:all`.
- `yarn typecheck`: run TypeScript type checking.
- `yarn lint`: run ESLint.
- `yarn test`: start Vitest in watch mode.
- `yarn test:run`: run Vitest once.
- `yarn preview`: preview the demo build.
- `yarn prepublishOnly`: build the library before publish.

## Expo 宿主

仓库同时提供 Expo dev client 宿主（`app/`），EPUB/PDF 在应用内 WebView 中打开。

```bash
yarn build:webview       # 构建 Web 阅读入口与阅读资源，生成 app/assets/webreader.zip
yarn verify:webview      # 校验资源清单
yarn typecheck:host
yarn host:android        # 或 macOS 上 yarn host:ios
```

构建、安全边界、已验证明细与未验证平台见 `docs/expo-host.md`。

## 原生 PDF 几何测试

几何测试脚本按平台分为两个明确模式：Linux 容器使用
`bash scripts/test-native-pdf-geometry.sh --run`，通过
swift-corelibs-xctest 编译并执行 XCTest 用例；macOS 使用
`bash scripts/test-native-pdf-geometry.sh --typecheck`，通过
`xcrun --sdk iphonesimulator swiftc -typecheck` 校验生产几何代码的 Apple SDK
类型。两个模式在错误平台都会以退出码 2 结束，不把类型检查结果当作运行时测试结果。

## 发版规则

- Push a `vX.Y.Z` tag for stable releases.
- Push a `vX.Y.Z-<prerelease>` tag for pre-releases (e.g. `v1.0.0-beta`, `v1.0.0-dev`).
- Publish tag selection follows the package version suffix: no suffix -> `latest`, `-dev` -> `dev`, `-beta` -> `beta`.

### PDF selection preview colors

PDF Layout and Text use the bottom toolbar's resolved highlight color (including alpha) for draft selection, preview and new highlights. A separate `selectionColor` does not override it for PDF; other formats retain their existing behavior. Changing the toolbar color preserves the active draft's endpoints. Editing a saved highlight preserves its ID, comments and saved color unless it is explicitly recolored. This interaction change requires no stored-data migration.

PDF fills cap alpha at 0.35 (preserving lighter fills), including opaque colors passed by the host. Preview and saved overlays remain readable without `mix-blend-mode`. PDF Layout touch handles have a fixed 20px diameter, 2px white outline and shadow; their circles sit outside the start/end lines. Text mode handle styling is unchanged.

Each PDF Layout circle has a concentric 40×40 screen-pixel hit square. Touch previews and copying use an independent managed Range; native selection in the PDF reader and toolbar is suppressed throughout the touch session. Drag release uses the latest pointer position and keeps matching preview geometry until the parent accepts the update.

PDF Layout handles can cross and exchange endpoint roles. Holding a handle near the viewport's top or bottom scrolls with increasing speed toward the edge, extending the selection across pages even when PDF.js recycles older canvases. Selected text layers remain available until the session clears. PDF Layout, EPUB and PDF Text share stable managed text handles and a touch-only 152 CSS px lens, centered 114 CSS px above the finger (below only when the top cannot fit). Hit testing uses the actual pointer without grab offsets. The lens shows cached plain text and a discrete character-boundary caret in the target highlight color; selection changes do not recapture it. PDF Text keeps the Layout handle visual and its offscreen endpoint rules. Text/EPUB keep explicit button pagination. See [HAM-201 validation](docs/ham201-selection-interaction.md). With an existing Vite server, run `READER_BROWSER_URL=http://127.0.0.1:5199 READER_CONTINUOUS_TARGET_PAGE=12 node scripts/check-pdf-continuous-selection.mjs` for the recycling stress check; the standard `check:web-selection` also covers the shorter scenario.

### 文件工具栏与同容器切换（3.0.0）

可选的文件菜单、内置目录、分栏布局和安全切换 API 见 [文件会话接入文档](docs/file-workspace.md)。painting peer 范围为 `^0.8.4 || ^0.9.0`（0.8.4 与 0.9.0 的公开 API 相同，宿主可按自身接线选择）；正式包接入与发布顺序见文档。
## 局域网只读阅读

`@hamster-note/reader/lan` 提供可在无 DOM 的宿主中使用的 HTTP 请求处理器。宿主创建一个服务会话时实例化一次，并将 HTTP 方法、原始请求路径（含查询参数）及请求头传给处理器，再把返回的状态码、响应头和字符串正文写回。HTTP 监听、启停、密码管理和当前存储权限由宿主负责。

```ts
import { createLanReaderHandler, type LanReaderSource } from '@hamster-note/reader/lan'

export function startLanSession(
  password: string,
  getSource: () => Promise<LanReaderSource>
) {
  return createLanReaderHandler({ password, getSource })
}
```

使用非空会话密码并传入真实的 `Host` 请求头。处理器接受私网 IPv4 和回环地址，有 `Origin` 时要求它与监听的 HTTP 来源一致。宿主在每次授权请求中返回绑定当前存储的 `LanReaderSource`，为文件提供不含路径的唯一 ID。解析采用惰性 `readBytes`，宿主可提供带存储和字节版本的 `cacheKey` 来复用会话内的解析。阅读位置使用页内 UTF-16 偏移，笔记与搜索高亮只需返回可展示的标题和文本。在缺少完整文本解码 API 的宿主中，按 parser 的运行要求先初始化对应 polyfill。
