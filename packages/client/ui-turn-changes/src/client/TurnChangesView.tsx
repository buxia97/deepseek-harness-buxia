/** Turn-changes view tab: per-task changed-file history for the session. */

import { useCallback, useMemo, useState } from 'react'
import type { TurnChangesViewProps } from './contract.ts'
import { statusGlyph } from './TurnChangesDock.tsx'
import { joinHostPath, latestClosedTurn, useTurnChanges } from './use-turn-changes.ts'
import css from './TurnChangesView.module.css'

/** Map a raw status to its localized label (raw passthrough for unknown pairs). */
function statusLabelOf(status: string, t: TurnChangesViewProps['t']): string {
  switch (status) {
    case 'M': return t('status.M')
    case 'A': return t('status.A')
    case 'D': return t('status.D')
    case 'R': return t('status.R')
    case '??': return t('status.??')
    default: return status
  }
}

/**
 * Render the「本次改动」conversation view tab: every completed task with the
 * files it changed. Files open through the injected host opener.
 * @param props - runtime/injected/locale composed props.
 * @returns the view element.
 */
export function TurnChangesView(props: TurnChangesViewProps) {
  const { useSession, sessionId, openPath, t } = props
  const closedTurn = useSession(s => latestClosedTurn(s.turnEnds))
  const [manual, setManual] = useState(0)
  const { status, payload } = useTurnChanges(sessionId, closedTurn + manual)
  const cwd = payload?.cwd ?? null
  const open = useCallback(
    (path: string) => {
      if (cwd !== null) openPath(joinHostPath(cwd, path))
    },
    [cwd, openPath],
  )

  const body = useMemo(() => {
    if (status === 'loading') return <div className={css.hint}>…</div>
    if (status === 'error') return <div className={css.hint}>{t('view.loadFailed')}</div>
    const entries = payload?.entries ?? []
    if (entries.length === 0) return <div className={css.hint}>{t('view.empty')}</div>
    return entries.map(record => (
      <section key={record.turn} className={css.turn}>
        <header className={css.turnHeader}>
          <span className={css.turnTitle}>#{String(record.turn)}</span>
          <span className={css.mode}>
            {t('turn.mode', { mode: record.mode })}
            {record.truncated ? ` ${t('truncated')}` : ''}
          </span>
        </header>
        {record.files.length === 0 ? (
          <div className={css.hint}>{t('turn.noFiles')}</div>
        ) : (
          <ul className={css.files}>
            {record.files.map(file => (
              <li key={file.path} className={css.file}>
                <span className={css.glyph} aria-hidden="true">{statusGlyph(file.status)}</span>
                <span className={css.status}>{statusLabelOf(file.status, t)}</span>
                <button
                  type="button"
                  className={css.path}
                  disabled={cwd === null}
                  title={cwd === null ? file.path : joinHostPath(cwd, file.path)}
                  onClick={() => { open(file.path) }}
                >
                  {file.path}
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    ))
  }, [status, payload, cwd, open, t])

  return (
    <div className={css.view} role="tabpanel">
      <div className={css.toolbar} role="toolbar" aria-label={t('view.changes')}>
        <span className={css.title}>{t('view.changes')}</span>
        <button
          type="button"
          className={css.refresh}
          onClick={() => { setManual(m => m + 1) }}
        >
          {t('toolbar.refresh')}
        </button>
      </div>
      <div className={css.body}>{body}</div>
    </div>
  )
}
