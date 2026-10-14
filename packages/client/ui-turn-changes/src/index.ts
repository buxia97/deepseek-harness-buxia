/**
 * Turn-changes plugin, node half: watches every session's `turn/start` /
 * `turn/end` boundary on the host session/event bus and records the files the
 * turn touched (git status when the project is a repo, bounded stat-walk
 * fingerprint otherwise — see src/host/changes.ts). The records are served to
 * the browser half over the read-only `/turn-changes` webserver route, behind
 * the same browser-trust fence as `/project-files`.
 */
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
// Type-only: Session/SessionEvent vocabulary plus the host session/event
// Context merge this plugin subscribes to.
import type { Session, SessionEvent } from '@deepseek-ai/dsh-session'
// Empty type import carries the webServer Context merge.
import type { WebRoute } from '@deepseek-ai/dsh-host-webserver'
import {
  DEFAULT_MAX_TURNS_PER_SESSION, diffSnapshots, FS_MAX_DEPTH, FS_MAX_FILES,
  snapshotWorkspace, type TurnChangeRecord, type WorkspaceSnapshot,
} from './host/changes.ts'

/** Stable Cordis plugin name. */
export const name = 'client-ui-turn-changes'

/** Services required before the change tracker can mount. */
export const inject = ['webServer']

/** The webserver prefix this plugin claims (route table ownership). */
export const ROUTE_PREFIX = '/turn-changes'

/** Plugin config: history cap and snapshot tuning. */
export interface Config {
  /**
   * Authorities this deployment serves beyond loopback (the /api trust
   * fence's vocabulary). Defaults to the web-app runtime's `webRuntime`.
   */
  trustedHosts?: string[]
  /** Cap on turn records kept per session (oldest dropped first). */
  maxTurnsPerSession?: number
  /** Cap on files walked per filesystem snapshot. */
  fsMaxFiles?: number
  /** Cap on directory depth per filesystem snapshot. */
  fsMaxDepth?: number
  /** Cap on one git call, ms. */
  gitTimeoutMs?: number
}

export const Config: z<Config> = z.object({
  trustedHosts: z.array(String).default([]),
  maxTurnsPerSession: z.natural().min(1).default(DEFAULT_MAX_TURNS_PER_SESSION),
  fsMaxFiles: z.natural().min(1).default(FS_MAX_FILES),
  fsMaxDepth: z.natural().min(1).default(FS_MAX_DEPTH),
  gitTimeoutMs: z.natural().min(100).default(10_000),
})

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Bind-derived LAN trust published by the web-app bundle's runtime glue. */
    webRuntime?: {
      readonly lanAddresses?: readonly string[]
      readonly trustedHosts?: readonly string[]
    }
  }
}

/** Per-session tracker state: serialized snapshot chain plus recorded turns. */
interface SessionTracker {
  cwd: string
  /** Serializes snapshots so start/end never interleave. */
  queue: Promise<void>
  /** The turn-start snapshot awaiting its turn-end diff, or null. */
  before: WorkspaceSnapshot | null
  /** Recorded per-turn changes, newest first. */
  records: TurnChangeRecord[]
}

function isLoopbackHostname(hostname: string): boolean {
  return hostname === 'localhost'
    || hostname === '127.0.0.1'
    || hostname === '[::1]'
    || hostname === '::1'
}

function header(req: IncomingMessage, name: string): string | undefined {
  const value = req.headers[name]
  return typeof value === 'string' ? value : undefined
}

/**
 * Browser-trust fence for the `/turn-changes` surface — the compact mirror
 * of the /api carrier's fence used by the project-files plugin.
 * @param req - the incoming request.
 * @param trustedHosts - non-loopback authorities this deployment serves.
 * @returns whether the request may reach the change surface.
 */
export function isTrustedTurnChangesRequest(req: IncomingMessage, trustedHosts: readonly string[]): boolean {
  const host = header(req, 'host')
  if (host === undefined) return false
  let hostUrl: URL
  try {
    hostUrl = new URL(`http://${host}`)
  } catch {
    return false
  }
  if (!isLoopbackHostname(hostUrl.hostname) && !trustedHosts.includes(hostUrl.host)) return false
  if (header(req, 'sec-fetch-site') === 'cross-site') return false
  const origin = header(req, 'origin')
  if (origin === undefined) return true
  try {
    return new URL(origin).host === hostUrl.host
  } catch {
    return false
  }
}

function writeJson(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body)
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
  res.end(payload)
}

/**
 * Mount the change tracker: per-session turn-boundary listeners plus the
 * read-only `/turn-changes` route.
 * @param ctx - host plugin context carrying webServer.
 * @param config - resolved plugin config (schema defaults applied).
 */
export function apply(ctx: Context, config?: Config): void {
  const trustedHosts = [...(config?.trustedHosts ?? []), ...(ctx.get('webRuntime')?.trustedHosts ?? [])]
  const maxTurns = config?.maxTurnsPerSession ?? DEFAULT_MAX_TURNS_PER_SESSION
  const snapshotOptions = {
    ...config?.fsMaxFiles !== undefined ? { fsMaxFiles: config.fsMaxFiles } : {},
    ...config?.fsMaxDepth !== undefined ? { fsMaxDepth: config.fsMaxDepth } : {},
    ...config?.gitTimeoutMs !== undefined ? { gitTimeoutMs: config.gitTimeoutMs } : {},
  }

  const trackers = new Map<string, SessionTracker>()

  const trackerOf = (session: Session): SessionTracker | undefined => {
    const cwd = session.header.cwd
    if (cwd === undefined) return undefined
    let tracker = trackers.get(session.id)
    if (tracker === undefined || tracker.cwd !== cwd) {
      tracker = { cwd, queue: Promise.resolve(), before: null, records: [] }
      trackers.set(session.id, tracker)
    }
    return tracker
  }

  /** Enqueue one snapshot stage on the tracker's serialized chain. */
  const enqueue = (tracker: SessionTracker, stage: () => Promise<void>): void => {
    tracker.queue = tracker.queue.then(stage).catch((error: unknown) => {
      ctx.logger.warn(`ui-turn-changes: ${tracker.cwd}: ${String(error)}`)
    })
  }

  const handleTurnStart = (tracker: SessionTracker): void => {
    enqueue(tracker, async () => {
      tracker.before = await snapshotWorkspace(tracker.cwd, snapshotOptions)
    })
  }

  const handleTurnEnd = (tracker: SessionTracker, turn: number): void => {
    enqueue(tracker, async () => {
      const before = tracker.before
      tracker.before = null
      if (before === null) return // no start snapshot (resume mid-turn): skip
      const after = await snapshotWorkspace(tracker.cwd, snapshotOptions)
      const files = diffSnapshots(before, after)
      if (after.mode === 'fs' && after.error !== '') return
      tracker.records.unshift({ turn, files, mode: after.mode, truncated: after.truncated })
      if (tracker.records.length > maxTurns) tracker.records.length = maxTurns
    })
  }

  ctx.on('session/event', (session: Session, event: SessionEvent) => {
    if (event.type !== 'turn/start' && event.type !== 'turn/end') return
    const tracker = trackerOf(session)
    if (tracker === undefined) return
    if (event.type === 'turn/start') handleTurnStart(tracker)
    else handleTurnEnd(tracker, event.data.turn)
  })
  ctx.on('session/disposed', (session: Session) => {
    trackers.delete(session.id)
  })

  const route: WebRoute = {
    kind: 'prefix',
    path: ROUTE_PREFIX,
    handler: async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
      if (!isTrustedTurnChangesRequest(req, trustedHosts)) {
        writeJson(res, 403, { error: { code: 'forbidden', message: 'forbidden' } })
        return
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        writeJson(res, 405, { error: { code: 'method-not-allowed', message: 'only GET is supported' } })
        return
      }
      const url = new URL(req.url ?? '/', 'http://turn-changes.local')
      const sessionId = url.searchParams.get('sessionId')
      if (sessionId === null || sessionId === '') {
        writeJson(res, 400, { error: { code: 'bad-request', message: 'missing required query parameter: sessionId' } })
        return
      }
      const tracker = trackers.get(sessionId)
      const body = tracker === undefined
        ? { cwd: null, entries: [] }
        : { cwd: tracker.cwd, entries: tracker.records }
      if (req.method === 'HEAD') {
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
        res.end()
        return
      }
      writeJson(res, 200, body)
    },
  }
  ctx.effect(() => ctx.webServer.register(route), 'client-ui-turn-changes: /turn-changes route')
}
