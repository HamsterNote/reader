import { Button, Icon } from '@hamster-note/components'
import type { PointerEvent as ReactPointerEvent } from 'react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type {
  ReaderSelectionRange,
  ReaderSelectionRectangle,
  ReaderSelectionRef
} from '../types/selection'
import { DEFAULT_BOTTOM_BAR_COLORS } from './Reader/defaultBottomBarConfig'

/**
 * 默认 Popover 组件
 *
 * 当 Reader 外部未传入 selectionPopover / highlightPopover 时使用。
 * 样式参考 @hamster-note/notes 的 SelectionPopover（.hn-note-popover 系列）：
 * 暗色背景、圆角按钮、淡入动画。
 *
 * 功能从 demo/App.tsx 中提取：
 * - selectionPopover：高亮按钮（移动端安全点击）+ 背景颜色选择器
 * - highlightPopover：删除按钮 + 背景颜色选择器
 */

// ---------------------------------------------------------------------------
// 公共 props 类型
// ---------------------------------------------------------------------------

/**
 * 默认 Popover 组件所需的外部上下文。
 *
 * 这些字段全部来自 Reader 已有的 props，由 Reader 在创建默认 popover 时注入。
 * 使用结构化类型（而非 RefObject）以兼容外部传入的 ref 对象。
 */
export type DefaultPopoverContext = {
  /** 是否使用暗色 Popover 主题；未传时保留原有暗色外观。 */
  readonly darkMode?: boolean
  /**
   * Reader 暴露的命令式 ref，用于调用 confirm() / highlight() 等方法。
   * 结构化类型兼容 RefObject<ReaderSelectionRef | null>。
   */
  readonly selectionRef: {
    readonly current: ReaderSelectionRef | null
  }
  /** 当前全局高亮颜色（CSS color string），未设置时 fallback 到 #ffc107 */
  readonly highlightColor: string | undefined
  /** 全局高亮颜色变更回调；默认 popover 改色时触发 */
  readonly onHighlightColorChange?: (color: string) => void
  /** 当前选中的 range ID（受控），用于定位要改色/删除的 range */
  readonly selectedRangeId?: string | null
  /** 受控 ranges 列表，用于查找当前选中 range 以更新其 markerStyle */
  readonly ranges?: ReaderSelectionRange[]
  /** range 更新回调（对应 Reader 的 onUpdateRange），用于改单个 range 颜色 */
  readonly onUpdateRange?: (range: ReaderSelectionRange) => void
  /** range 删除回调（对应 Reader 的 onRemoveRange），用于删除高亮 */
  readonly onRemoveRange?: (id: string) => void
  readonly onCommentSelection?: () => void
  /**
   * 已有高亮评论回调。
   * 提供时 DefaultHighlightPopover 会渲染评论按钮，点击后调用并传入当前选中的 range。
   */
  readonly onCommentHighlight?: (
    range: ReaderSelectionRange
  ) => Promise<ReaderSelectionRange>
}

const getPopoverClassName = (darkMode: boolean | undefined): string => {
  if (darkMode === true) {
    return 'hn-theme hamster-reader-popover hamster-reader-popover--dark'
  }
  if (darkMode === false) {
    return 'hn-theme hamster-reader-popover hamster-reader-popover--light'
  }
  return 'hn-theme hamster-reader-popover'
}

// ---------------------------------------------------------------------------
// MobileSafeHighlightButton -- 从 demo/MobileSafeHighlightButton.tsx 挪入
// ---------------------------------------------------------------------------

/**
 * 移动端安全的高亮按钮
 *
 * 移动端（pointerType !== 'mouse'）上 click 事件可能不可靠，
 * 因此在 pointerdown 时就触发 confirm()，并通过 skipNextClick 标志
 * 阻止后续 click 事件的重复触发。
 *
 * 桌面端（pointerType === 'mouse'）正常走 click 事件。
 */
function SelectionActionButton({
  onAction,
  children
}: {
  onAction: () => void
  children: string
}) {
  // 标记下一个 click 事件已被 pointerdown 处理，需跳过
  const skipNextClickRef = useRef(false)
  // skipNextClick 的重置定时器
  const resetTimerRef = useRef<number | null>(null)

  const clearResetTimer = useCallback(() => {
    if (resetTimerRef.current === null) return
    window.clearTimeout(resetTimerRef.current)
    resetTimerRef.current = null
  }, [])

  useEffect(() => clearResetTimer, [clearResetTimer])

  const markNextClickAsHandled = useCallback(() => {
    skipNextClickRef.current = true
    clearResetTimer()
    // 500ms 后自动重置，避免标志位卡住
    resetTimerRef.current = window.setTimeout(() => {
      skipNextClickRef.current = false
      resetTimerRef.current = null
    }, 500)
  }, [clearResetTimer])

  const handlePointerDown = useCallback(
    (event: ReactPointerEvent<HTMLButtonElement>) => {
      // 桌面端鼠标不处理，走 click
      if (event.pointerType === 'mouse') return

      // 移动端：阻止默认行为 + 立即确认高亮
      event.preventDefault()
      event.stopPropagation()
      markNextClickAsHandled()
      onAction()
    },
    [markNextClickAsHandled, onAction]
  )

  const handleClick = useCallback(() => {
    // 如果 pointerdown 已处理过，跳过本次 click
    if (skipNextClickRef.current) {
      skipNextClickRef.current = false
      clearResetTimer()
      return
    }

    onAction()
  }, [clearResetTimer, onAction])

  return (
    <Button
      size='small'
      variant='ghost'
      type='button'
      className='hamster-reader-popover-btn'
      onPointerDown={handlePointerDown}
      onClick={handleClick}
    >
      {children}
    </Button>
  )
}

// ---------------------------------------------------------------------------
// 颜色选择器
// ---------------------------------------------------------------------------

/**
 * 背景颜色选择器
 *
 * 改色时做两件事：
 * 1. 调用 onHighlightColorChange 更新全局高亮色（影响后续新建的高亮）
 * 2. 如果当前有选中的 range，通过 onUpdateRange 更新该 range 的 markerStyle
 */
function normalizedHexColor(color: string | undefined): string | undefined {
  if (color?.startsWith('#')) return color
  const rgb = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/.exec(color ?? '')
  return rgb
    ? '#' +
        rgb
          .slice(1)
          .map((channel) =>
            Math.min(255, Number(channel)).toString(16).padStart(2, '0')
          )
          .join('')
    : undefined
}

function HighlightColorPalette({
  value,
  onChange
}: {
  readonly value: string
  readonly onChange: (color: string) => void
}) {
  const customInputRef = useRef<HTMLInputElement>(null)
  const isCustomColor = !DEFAULT_BOTTOM_BAR_COLORS.some(
    ({ color }) => color.toLowerCase() === value.toLowerCase()
  )

  return (
    <div className='hamster-reader-popover-color'>
      <div
        className='hamster-reader-popover-color-palette'
        role='group'
        aria-label='Highlight color'
      >
        {DEFAULT_BOTTOM_BAR_COLORS.map(({ name, color }) => (
          <Button
            size='small'
            variant='ghost'
            key={name}
            type='button'
            className='hamster-reader-popover-color-swatch'
            aria-label={`Highlight color ${color}`}
            aria-pressed={color.toLowerCase() === value.toLowerCase()}
            data-color={color}
            title={color}
            style={{ backgroundColor: color }}
            onClick={() => onChange(color)}
          >
            {null}
          </Button>
        ))}
        <Button
          size='small'
          variant='ghost'
          type='button'
          className='hamster-reader-popover-color-swatch hamster-reader-popover-color-swatch--custom'
          aria-label='自由选色'
          aria-pressed={isCustomColor}
          data-color={value}
          title={isCustomColor ? `自由选色，当前 ${value}` : '自由选色'}
          style={isCustomColor ? { background: value } : undefined}
          onClick={() => customInputRef.current?.click()}
        >
          <Icon name='add' />
        </Button>
        <input
          ref={customInputRef}
          className='hamster-reader-popover-color-input'
          type='color'
          aria-label='自定义高亮颜色'
          value={value}
          tabIndex={-1}
          onChange={(event) => onChange(event.currentTarget.value)}
        />
      </div>
    </div>
  )
}

function HighlightColorPicker({
  highlightColor,
  onHighlightColorChange,
  selectedRangeId,
  ranges,
  onUpdateRange
}: DefaultPopoverContext) {
  const selectedRange = ranges?.find((range) => range.id === selectedRangeId)
  const rangeColor = selectedRange?.markerStyle?.backgroundColor
  const colorValue =
    normalizedHexColor(rangeColor) ??
    normalizedHexColor(highlightColor) ??
    '#ffc107'

  return (
    <HighlightColorPalette
      value={colorValue}
      onChange={(newColor) => {
        onHighlightColorChange?.(newColor)
        if (selectedRangeId && ranges && onUpdateRange) {
          const selectedRange = ranges.find((r) => r.id === selectedRangeId)
          if (selectedRange) {
            onUpdateRange({
              ...selectedRange,
              markerStyle: {
                ...selectedRange.markerStyle,
                backgroundColor: newColor
              }
            })
          }
        }
      }}
    />
  )
}

// ---------------------------------------------------------------------------
// DefaultSelectionPopover -- 选区弹出（选择中，未确认高亮）
// ---------------------------------------------------------------------------

/**
 * 默认选区 Popover
 *
 * 在用户选择文字时弹出，提供：
 * - 高亮按钮：调用 selectionRef.confirm() 将当前选区确认为高亮
 * - 背景颜色选择器：设置全局高亮色 + 更新当前选中 range 颜色
 */
export function DefaultSelectionPopover(props: DefaultPopoverContext) {
  return (
    <div
      className={getPopoverClassName(props.darkMode)}
      data-mode={props.darkMode === false ? 'light' : 'dark'}
      role='toolbar'
      aria-label='选区操作'
      // 阻止 mousedown 默认行为：点击按钮时不会抢走选区焦点、不会折叠选区
      onMouseDown={(e) => e.preventDefault()}
    >
      <SelectionActionButton
        onAction={() => props.selectionRef.current?.confirm()}
      >
        高亮
      </SelectionActionButton>
      {props.onCommentSelection && (
        <SelectionActionButton onAction={props.onCommentSelection}>
          评论
        </SelectionActionButton>
      )}
      <HighlightColorPicker {...props} selectedRangeId={null} />
    </div>
  )
}

// ---------------------------------------------------------------------------
// DefaultHighlightPopover -- 高亮弹出（已确认高亮被点击时）
// ---------------------------------------------------------------------------

/**
 * 默认高亮 Popover
 *
 * 在用户点击已有高亮时弹出，提供：
 * - 删除按钮：通过 onRemoveRange 删除当前选中的高亮
 * - 背景颜色选择器：设置全局高亮色 + 更新当前选中 range 颜色
 */
export function DefaultHighlightPopover(props: DefaultPopoverContext) {
  const handleRemove = useCallback(() => {
    const id = props.selectedRangeId
    if (id && !props.selectionRef?.current?.removeRange?.(id))
      props.onRemoveRange?.(id)
  }, [props.selectedRangeId, props.onRemoveRange, props.selectionRef])

  const [commenting, setCommenting] = useState(false)

  const selectedRange = useMemo(() => {
    if (!props.selectedRangeId || !props.ranges) return undefined
    return props.ranges.find((range) => range.id === props.selectedRangeId)
  }, [props.selectedRangeId, props.ranges])

  const handleComment = useCallback(() => {
    if (
      commenting ||
      !selectedRange ||
      typeof props.onCommentHighlight !== 'function'
    ) {
      return
    }
    setCommenting(true)
    const result = props.onCommentHighlight(selectedRange)
    if (result && typeof result.then === 'function') {
      result.then(
        () => setCommenting(false),
        () => setCommenting(false)
      )
    } else {
      setCommenting(false)
    }
  }, [commenting, selectedRange, props.onCommentHighlight])

  return (
    <div
      className={getPopoverClassName(props.darkMode)}
      data-mode={props.darkMode === false ? 'light' : 'dark'}
      role='toolbar'
      aria-label='高亮操作'
      onMouseDown={(e) => e.preventDefault()}
    >
      {typeof props.onCommentHighlight === 'function' && (
        <Button
          size='small'
          variant='ghost'
          type='button'
          className='hamster-reader-popover-btn'
          onClick={handleComment}
          disabled={commenting || !selectedRange}
        >
          评论
        </Button>
      )}
      <Button
        size='small'
        variant='danger'
        ghost
        type='button'
        className='hamster-reader-popover-btn'
        onClick={handleRemove}
      >
        删除
      </Button>
      <HighlightColorPicker {...props} />
    </div>
  )
}

export type DefaultRectanglePopoverProps = {
  readonly darkMode?: boolean
  readonly rectangle?: ReaderSelectionRectangle
  readonly selectedRectId?: string | null
  readonly highlightColor?: string
  readonly onHighlightColorChange?: (color: string) => void
  readonly onUpdateRect?: (rectangle: ReaderSelectionRectangle) => void
  readonly onRemoveRect?: (id: string) => void
  readonly onCommentRect?: (
    rectangle: ReaderSelectionRectangle
  ) => Promise<ReaderSelectionRectangle>
}

export function DefaultRectanglePopover({
  darkMode,
  rectangle,
  selectedRectId,
  highlightColor,
  onHighlightColorChange,
  onUpdateRect,
  onRemoveRect,
  onCommentRect
}: DefaultRectanglePopoverProps) {
  const [commenting, setCommenting] = useState(false)
  const rectangleId = rectangle?.id ?? selectedRectId

  const handleRemove = useCallback(() => {
    if (rectangleId) onRemoveRect?.(rectangleId)
  }, [onRemoveRect, rectangleId])

  const handleComment = useCallback(() => {
    if (commenting || !onCommentRect || !rectangle) return
    setCommenting(true)
    onCommentRect(rectangle).then(
      () => setCommenting(false),
      () => setCommenting(false)
    )
  }, [commenting, onCommentRect, rectangle])

  const rectangleColor = rectangle?.markerStyle?.backgroundColor
  const colorValue =
    normalizedHexColor(rectangleColor) ??
    normalizedHexColor(highlightColor) ??
    '#ffc107'

  return (
    <div
      className={getPopoverClassName(darkMode)}
      data-mode={darkMode === false ? 'light' : 'dark'}
      role='toolbar'
      aria-label='矩形高亮操作'
      onMouseDown={(event) => event.preventDefault()}
    >
      {onCommentRect && rectangle && (
        <Button
          size='small'
          variant='ghost'
          type='button'
          className='hamster-reader-popover-btn'
          onClick={handleComment}
          disabled={commenting}
        >
          评论
        </Button>
      )}
      <Button
        size='small'
        variant='danger'
        ghost
        type='button'
        className='hamster-reader-popover-btn'
        onClick={handleRemove}
      >
        删除
      </Button>
      {rectangle && (
        <HighlightColorPalette
          value={colorValue}
          onChange={(newColor) => {
            onHighlightColorChange?.(newColor)
            onUpdateRect?.({
              ...rectangle,
              markerStyle: {
                ...rectangle.markerStyle,
                backgroundColor: newColor
              }
            })
          }}
        />
      )}
    </div>
  )
}
