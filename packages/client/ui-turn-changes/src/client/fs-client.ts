/**
 * Browser change-surface client: same-origin fetch over the node half's
 * `/turn-changes` route.
 */
import { TurnChangesClientError, type TurnChangesPayload } from './contract.ts'

const ENDPOINT = '/turn-changes'

/**
 * Fetch one session's per-turn change records.
 * @param sessionId - the session to read.
 * @param signal - aborts the request.
 * @returns the payload (empty when the host never tracked the session).
 */
export async function fetchTurnChanges(
  sessionId: string,
  signal?: AbortSignal,
): Promise<TurnChangesPayload> {
  const url = `${ENDPOINT}?sessionId=${encodeURIComponent(sessionId)}`
  const response = await fetch(url, {
    headers: { accept: 'application/json' },
    ...signal === undefined ? {} : { signal },
  })
  const body = (await response.json().catch(() => null)) as
    | { error?: { code?: unknown; message?: unknown } }
    | TurnChangesPayload
    | null
  if (!response.ok || body === null) {
    const errorBody = body !== null ? body as { error?: { code?: unknown; message?: unknown } } : null
    const code = errorBody !== null && typeof errorBody.error?.code === 'string'
      ? errorBody.error.code
      : `http-${response.status}`
    const message = errorBody !== null && typeof errorBody.error?.message === 'string'
      ? errorBody.error.message
      : `HTTP ${response.status}`
    throw new TurnChangesClientError(code, message)
  }
  if (!('cwd' in body)) {
    const code = typeof body.error?.code === 'string' ? body.error.code : 'bad-response'
    const message = typeof body.error?.message === 'string' ? body.error.message : 'invalid change payload'
    throw new TurnChangesClientError(code, message)
  }
  return body
}
