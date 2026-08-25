/** Turn-changes dock readout: one compact line under the composer card. */

import { useMemo } from 'react'
import type { TurnChangesDockProps } from './contract.ts'
import { joinHostPath, latestClosedTurn, useTurnChanges } from './use-turn-changes.ts'
import css from './TurnChangesDock.module.css'

/** Compact per-status glyph used in the dock line. */
export function statusGlyph(status: string): string {
  if (status === '??' || status.includes('A')) return '+'
  if (status.includes('D')) return '-'
  if (status.includes('R')) return '→'
  return '~'
}

/** How many dock chips render before the "+N more" tail. */
const MAX_DOCK_CHIPS = 5

/**
 * Render the latest completed turn's changed files under the composer card.
 * @param props - runtime/injected/locale composed props.
 * @returns the dock row, or nothing while no turn has completed.
 */
export function TurnChangesDock(props: TurnChangesDockProps) {
  const { useSession, sessionId, openPath, t } = props
  const refreshKey = useSession(s => latestClosedTurn(s.turnEnds))
  const { status, payload } = useTurnChanges(sessionId, refreshKey)
  const latest = useMemo(() => payload?.entries[0] ?? null, [payload])
  const cwd = payload?.cwd ?? null

  if (status === 'loading' || latest === null) {
    // Quiet while nothing to show: no completed turn yet, or still loading.
    return status === 'loading' ? <div className={css.dock} role="status" aria-label={t('dock.aria')}>…</div> : null
  }
  if (status === 'error') return null
  if (latest.files.length === 0) {
    return <div className={css.dock} role="status" aria-label={t('dock.aria')}>{t('dock.none')}</div>
  }
  const shown = latest.files.slice(0, MAX_DOCK_CHIPS)
  const rest = latest.files.length - shown.length
  const hasCwd = cwd !== null
  return (
    <div className={css.dock} role="status" aria-label={t('dock.aria')} title={t('dock.title')}>
      <span className={css.title}>{t('dock.title')}：</span>
      {shown.map(file => (
        <button
          key={file.path}
          type="button"
          className={css.chip}
          disabled={!hasCwd}
          title={hasCwd ? joinHostPath(cwd, file.path) : file.path}
          onClick={() => { if (hasCwd) openPath(joinHostPath(cwd, file.path)) }}
        >
          <span className={css.glyph} aria-hidden="true">{statusGlyph(file.status)}</span>
          {file.path}
        </button>
      ))}
      {rest > 0 && <span className={css.more}>+{String(rest)}</span>}
    </div>
  )
}
