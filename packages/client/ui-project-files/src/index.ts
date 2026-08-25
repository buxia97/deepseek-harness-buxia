/**
 * Project file explorer, node half: the host end of the browser file tree.
 * Registers the `/project-files` webserver prefix — two read-only GET
 * endpoints (`list` and `read`) served over the same-origin GUI. Every
 * request passes a browser-trust fence mirroring the /api carrier's
 * (DNS-rebinding and cross-site defense, see api-request-trust.ts in
 * @deepseek-ai/dsh-client-connection for the canonical implementation), and
 * every filesystem operation is confined to an explicitly named project root
 * (realpath containment in src/host/files.ts), so the surface can read only
 * what the GUI's own session already addresses.
 *
 * The browser half (src/client/) renders the directory tree and previews.
 */
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
// Empty type import carries the webServer Context merge.
import type { WebRoute } from '@deepseek-ai/dsh-host-webserver'
import {
  DEFAULT_MAX_READ_BYTES, listProjectLevel, mediaContentType, ProjectFilesError, readProjectFile,
  readProjectFileMedia, resolveReadLimit,
} from './host/files.ts'

/** Default byte cap for one media (image) preview read. */
export const DEFAULT_MAX_IMAGE_BYTES = 20 * 1024 * 1024

/** Stable Cordis plugin name. */
export const name = 'client-ui-project-files'

/** Services required before the file surface can mount. */
export const inject = ['webServer']

/** The webserver prefix this plugin claims (route table ownership). */
export const ROUTE_PREFIX = '/project-files'

/** Plugin config: serving caps and any non-loopback authorities. */
export interface Config {
  /**
   * Authorities this deployment serves beyond loopback (the /api trust
   * fence's vocabulary). Defaults to the web-app runtime's `webRuntime`
   * value when omitted, so a LAN deployment needs no extra configuration.
   */
  trustedHosts?: string[]
  /** Byte cap for one file read (clamped to the host backend's ceiling). */
  maxReadBytes?: number
  /** Byte cap for one media (image) preview read. */
  maxImageBytes?: number
  /** Row cap for one directory level. */
  maxListEntries?: number
}

export const Config: z<Config> = z.object({
  trustedHosts: z.array(String).default([]),
  maxReadBytes: z.natural().min(1).default(DEFAULT_MAX_READ_BYTES),
  maxImageBytes: z.natural().min(1).default(DEFAULT_MAX_IMAGE_BYTES),
  maxListEntries: z.natural().min(1).default(5_000),
})

declare module '@deepseek-ai/cordis' {
  interface Context {
    /**
     * Bind-derived LAN trust published by the web-app bundle's runtime glue
     * (ctx.provide('webRuntime', …) with a string key — this optional
     * declaration is the only typed face). Absent outside the Web surface.
     */
    webRuntime?: {
      readonly lanAddresses?: readonly string[]
      readonly trustedHosts?: readonly string[]
    }
  }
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
 * Browser-trust fence for the `/project-files` surface — a compact mirror of
 * the /api carrier's fence (api-request-trust.ts): the Host header must be
 * loopback or a declared trusted authority (DNS-rebinding defense), an
 * explicit cross-site fetch label is refused, and a browser-supplied Origin
 * must match the Host authority exactly. Read-only GETs only, so no
 * cross-site write concern exists beyond the read itself.
 * @param req - the incoming request.
 * @param trustedHosts - non-loopback authorities this deployment serves.
 * @returns whether the request may reach the file surface.
 */
export function isTrustedProjectFilesRequest(req: IncomingMessage, trustedHosts: readonly string[]): boolean {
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

function writeError(res: ServerResponse, status: number, code: string, message: string, path?: string): void {
  writeJson(res, status, { error: { code, message, ...path === undefined ? {} : { path } } })
}

/** One query parameter, present and non-empty. */
function param(url: URL, key: string): string | undefined {
  const value = url.searchParams.get(key)
  return value === null || value === '' ? undefined : value
}

/**
 * Mount the file surface: one prefix route owning both endpoints.
 * @param ctx - host plugin context carrying webServer (and optionally webRuntime).
 * @param config - resolved plugin config (schema defaults applied).
 */
export function apply(ctx: Context, config?: Config): void {
  const trustedHosts = [...(config?.trustedHosts ?? []), ...(ctx.get('webRuntime')?.trustedHosts ?? [])]
  const maxReadBytes = config?.maxReadBytes ?? DEFAULT_MAX_READ_BYTES
  const maxImageBytes = config?.maxImageBytes ?? DEFAULT_MAX_IMAGE_BYTES
  const maxListEntries = config?.maxListEntries ?? 5_000

  const route: WebRoute = {
    kind: 'prefix',
    path: ROUTE_PREFIX,
    handler: async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
      if (!isTrustedProjectFilesRequest(req, trustedHosts)) {
        writeError(res, 403, 'forbidden', 'forbidden')
        return
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        writeError(res, 405, 'method-not-allowed', 'only GET is supported')
        return
      }
      const url = new URL(req.url ?? '/', 'http://project-files.local')
      const pathname = url.pathname
      const root = param(url, 'root')
      const target = param(url, 'path')
      if (root === undefined || target === undefined) {
        writeError(res, 400, 'bad-request', 'missing required query parameters: root, path')
        return
      }
      try {
        if (pathname === `${ROUTE_PREFIX}/list`) {
          const listing = await listProjectLevel(root, target, maxListEntries)
          if (req.method === 'HEAD') {
            res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
            res.end()
            return
          }
          writeJson(res, 200, listing)
          return
        }
        if (pathname === `${ROUTE_PREFIX}/read`) {
          const content = await readProjectFile(
            root,
            target,
            resolveReadLimit(url.searchParams.get('maxBytes'), maxReadBytes),
          )
          if (req.method === 'HEAD') {
            res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
            res.end()
            return
          }
          writeJson(res, 200, content)
          return
        }
        if (pathname === `${ROUTE_PREFIX}/raw`) {
          const contentType = mediaContentType(target)
          if (contentType === null) {
            writeError(res, 415, 'not-media', `not a previewable media file: ${target}`, target)
            return
          }
          const media = await readProjectFileMedia(root, target, maxImageBytes)
          if (media.oversized) {
            writeError(res, 413, 'image-too-large', `image exceeds the preview cap: ${target}`, target)
            return
          }
          res.writeHead(req.method === 'HEAD' ? 204 : 200, {
            'content-type': contentType,
            'content-length': String(media.content.length),
            'cache-control': 'no-store',
          })
          if (req.method === 'HEAD') {
            res.end()
            return
          }
          res.end(media.content)
          return
        }
        writeError(res, 404, 'not-found', `unknown endpoint ${pathname}`)
      } catch (error) {
        if (error instanceof ProjectFilesError) {
          const status = error.code === 'bad-path' || error.code === 'outside-root' ? 400 : 404
          writeError(res, status, error.code, error.message, error.path)
          return
        }
        ctx.logger.warn(error)
        writeError(res, 500, 'internal', `project-files handler failure: ${String(error)}`)
      }
    },
  }
  ctx.effect(() => ctx.webServer.register(route), 'client-ui-project-files: /project-files route')
}
