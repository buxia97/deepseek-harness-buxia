/** File preview: line-numbered text with click / shift-click range selection. */

import { useMemo } from 'react'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots'
import type { LineSelection } from './contract.ts'
import type { NS } from './locales.ts'
import { highlightLine, type HighlightToken } from './highlight.ts'
import { languageOf } from './insert.ts'
import css from './FilePreview.module.css'

/** One resolved file preview (ready text state). */
export interface PreviewData {
  /** Full preview text (possibly truncated by the host). */
  content: string
  /** Whether the host cut the content at the byte cap. */
  truncated: boolean
}

/** One resolved image preview (a browser object URL). */
export interface ImageData {
  /** Object URL of the fetched image bytes. */
  objectUrl: string
  /** True when the file exceeds the preview byte cap (image not fully shown). */
  truncated: boolean
  /** Total file size in bytes. */
  size: number
}

/** Preview status the view computes from its fetch state. */
export type PreviewStatus =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'error'; message: string }
  | { kind: 'ready'; data: PreviewData }
  | { kind: 'image'; data: ImageData }

/** FilePreview props (pure presentation; the view owns fetching and actions). */
export interface FilePreviewProps {
  /** Absolute path of the previewed file ('' when none selected). */
  path: string
  /** Base name shown in the header. */
  name: string
  /** Current preview status. */
  status: PreviewStatus
  /** Selected line range (1-based inclusive), or null. */
  selection: LineSelection | null
  /** Update the line selection (store action). */
  onSelectLines: (selection: LineSelection | null) => void
  /** Clear the line selection (store action). */
  onClearSelection: () => void
  /** Open the preview right-click menu at a viewport point. */
  onContextMenu: (x: number, y: number) => void
  /** Localized copy. */
  t: TranslateNS<typeof NS>
}

/** Map a highlight kind to its CSS token class ('' for plain). */
function tokenClass(kind: HighlightToken['kind']): string {
  switch (kind) {
    case 'comment': return css.tokenComment ?? ''
    case 'string': return css.tokenString ?? ''
    case 'number': return css.tokenNumber ?? ''
    case 'keyword': return css.tokenKeyword ?? ''
    case 'boolean': return css.tokenBoolean ?? ''
    case 'function': return css.tokenFunction ?? ''
    case 'type': return css.tokenType ?? ''
    case 'operator': return css.tokenOperator ?? ''
    case 'punct': return css.tokenPunct ?? ''
    default: return ''
  }
}

/** Render one line's code, colorized when a fence language is known. */
function LineCode({ text, language }: { text: string; language: string }) {
  const tokens = useMemo(() => highlightLine(text, language), [text, language])
  return (
    <code className={css.lineCode}>
      {tokens.length === 0
        ? null
        : tokens.map((token, index) => {
          const cls = tokenClass(token.kind)
          return cls === ''
            ? <span key={index}>{token.text}</span>
            : <span key={index} className={cls}>{token.text}</span>
        })}
    </code>
  )
}

/** Render the line grid of a ready text preview. */
function LineGrid({
  lines,
  language,
  selection,
  onSelectLines,
}: {
  lines: readonly string[]
  language: string
  selection: LineSelection | null
  onSelectLines: (selection: LineSelection | null) => void
}) {
  const toggle = (line: number, extend: boolean): void => {
    if (extend && selection !== null) {
      const start = Math.min(selection.start, line)
      const end = Math.max(selection.end, line)
      onSelectLines({ start, end })
      return
    }
    if (selection !== null && selection.start === line && selection.end === line) {
      onSelectLines(null)
      return
    }
    onSelectLines({ start: line, end: line })
  }

  return (
    <div className={css.lines} role="listbox" aria-label="lines">
      {lines.map((line, index) => {
        const number = index + 1
        const selected = selection !== null && number >= selection.start && number <= selection.end
        return (
          <div
            key={number}
            className={selected ? `${css.line} ${css.lineSelected}` : css.line}
            role="option"
            aria-selected={selected}
            data-line={number}
            // The whole row is the click target — the narrow line-number
            // gutter alone was an easy miss and left the insert button gray.
            onClick={(event) => { toggle(number, event.shiftKey) }}
          >
            <span className={css.lineNumber} aria-hidden="true">{number}</span>
            <LineCode text={line === '' ? '\u00A0' : line} language={language} />
          </div>
        )
      })}
    </div>
  )
}

/** Render a fetched image preview. */
function ImagePane({ data, t }: { data: ImageData; t: TranslateNS<typeof NS> }) {
  return (
    <div className={css.imageWrap}>
      <div className={css.imageMeta}>
        {data.size > 0 ? t('preview.imageSize', { size: String(Math.round(data.size / 1024)) }) : ''}
        {data.truncated ? ` ${t('preview.imageTruncated')}` : ''}
      </div>
      <img className={css.image} src={data.objectUrl} alt="" draggable={false} />
    </div>
  )
}

/**
 * Render the file preview pane: a header row plus either a line grid or an
 * embedded image. Clicking a line selects it (the whole row is the hit
 * target); shift-click extends the range; clicking the same single line
 * again clears the selection. Right-click opens the insert menu.
 * @param props - preview inputs.
 * @returns the pane element.
 */
export function FilePreview({
  path,
  name,
  status,
  selection,
  onSelectLines,
  onClearSelection,
  onContextMenu,
  t,
}: FilePreviewProps) {
  const language = useMemo(() => languageOf(path), [path])
  const lines = useMemo(
    () => (status.kind === 'ready' ? status.data.content.split('\n') : []),
    [status],
  )

  return (
    <div
      className={css.pane}
      role="region"
      aria-label={t('preview.aria')}
      onContextMenu={(event) => {
        if (path === '') return
        event.preventDefault()
        onContextMenu(event.clientX, event.clientY)
      }}
    >
      <div className={css.header}>
        <span className={css.path} title={path}>{path === '' ? t('preview.noSelection') : name}</span>
        {selection !== null && (
          <span className={css.range}>
            {t('selection.range', { start: String(selection.start), end: String(selection.end) })}
          </span>
        )}
        {status.kind === 'ready' && selection === null && (
          <span className={css.hint}>{t('preview.selectHint')}</span>
        )}
        {selection !== null && (
          <button
            type="button"
            className={css.clear}
            onClick={onClearSelection}
          >
            {t('selection.clear')}
          </button>
        )}
        {status.kind === 'ready' && (
          <span className={css.count}>
            {t('preview.lineCount', { name, count: String(lines.length) })}
            {status.data.truncated ? ` ${t('preview.truncated')}` : ''}
          </span>
        )}
      </div>
      <div className={css.body}>
        {status.kind === 'idle' && <div className={css.bodyHint}>{t('preview.noSelection')}</div>}
        {status.kind === 'loading' && <div className={css.bodyHint}>…</div>}
        {status.kind === 'error' && <div className={css.bodyHint}>{t('preview.loadFailed')}: {status.message}</div>}
        {status.kind === 'image' && <ImagePane data={status.data} t={t} />}
        {status.kind === 'ready' && (
          <LineGrid lines={lines} language={language} selection={selection} onSelectLines={onSelectLines} />
        )}
      </div>
    </div>
  )
}
