/**
 * Shared turn-changes fetch hook: component-internal behavioral hook that
 * pulls one session's change records and refetches when the latest closed
 * turn advances. Subscribes to nothing external (no framework extension).
 */
import { useEffect, useState } from 'react'
import type { TurnChangesPayload } from './contract.ts'
import { fetchTurnChanges } from './fs-client.ts'

/** Fetch state for one session's change records. */
export interface TurnChangesFetch {
  status: 'idle' | 'loading' | 'ready' | 'error'
  payload: TurnChangesPayload | null
}

/**
 * Latest closed turn number in a conversation snapshot (0 when none). The
 * snapshot's `turnEnds` map is keyed by completed turn numbers.
 * @param turnEnds - the snapshot's completed-turn index.
 * @returns the highest closed turn, 0 when no turn has closed.
 */
export function latestClosedTurn(turnEnds: ReadonlyMap<number, number>): number {
  let max = 0
  for (const turn of turnEnds.keys()) {
    if (turn > max) max = turn
  }
  return max
}

/**
 * Fetch one session's change records; refetches when `refreshKey` changes.
 * @param sessionId - the session to read.
 * @param refreshKey - a monotonic value that bumps when new data may exist
 * (the latest closed turn number, or a manual refresh counter).
 * @returns the fetch state.
 */
export function useTurnChanges(sessionId: string, refreshKey: number): TurnChangesFetch {
  const [state, setState] = useState<TurnChangesFetch>({ status: 'idle', payload: null })
  useEffect(() => {
    if (sessionId === '') {
      setState({ status: 'idle', payload: null })
      return
    }    const controller = new AbortController()
    setState({ status: 'loading', payload: null })
    fetchTurnChanges(sessionId, controller.signal)
      .then((payload) => {
        if (!controller.signal.aborted) setState({ status: 'ready', payload })
      })
      .catch(() => {
        if (!controller.signal.aborted) setState({ status: 'error', payload: null })
      })
    return () => { controller.abort() }
  }, [sessionId, refreshKey])
  return state
}

/**
 * Join a host absolute directory with a forward-slash relative path into an
 * absolute host path for opening.
 * @param cwd - the host working directory (may use backslashes).
 * @param rel - the cwd-relative path (forward slashes).
 * @returns the joined absolute path.
 */
export function joinHostPath(cwd: string, rel: string): string {
  const sep = cwd.includes('\\') ? '\\' : '/'
  return `${cwd}${cwd.endsWith('/') || cwd.endsWith('\\') ? '' : sep}${rel.split('/').join(sep)}`
}
