/**
 * Browser file-surface client: same-origin fetch wrappers over the node
 * half's `/project-files` webserver routes. The node half enforces the trust
 * fence and project-root containment; this module only shapes requests and
 * maps failures onto {@link ProjectFilesClientError}.
 */
import type { ProjectFileContent, ProjectFileListing } from './contract.ts'
import { ProjectFilesClientError } from './contract.ts'

const LIST_ENDPOINT = '/project-files/list'
const READ_ENDPOINT = '/project-files/read'

function query(params: Record<string, string>): string {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) search.set(key, value)
  return search.toString()
}

async function getJson<T>(url: string, signal: AbortSignal | undefined): Promise<T> {
  const response = await fetch(url, {
    headers: { accept: 'application/json' },
    ...signal === undefined ? {} : { signal },
  })
  const body = (await response.json().catch(() => null)) as
    | { error?: { code?: unknown; message?: unknown; path?: unknown } }
    | null
  if (!response.ok) {
    const code = typeof body?.error?.code === 'string' ? body.error.code : `http-${response.status}`
    const message = typeof body?.error?.message === 'string' ? body.error.message : `HTTP ${response.status}`
    const path = typeof body?.error?.path === 'string' ? body.error.path : undefined
    throw new ProjectFilesClientError(code, path, message)
  }
  if (body === null || body.error !== undefined) {
    throw new ProjectFilesClientError('bad-response', undefined, 'invalid project-files response')
  }
  return body as unknown as T
}

/**
 * List one directory level inside the project root.
 * @param root - the project root (containment anchor).
 * @param path - the absolute directory to list.
 * @param signal - aborts the request (superseded tree expansion).
 * @returns the level's rows.
 */
export async function listProjectLevel(
  root: string,
  path: string,
  signal?: AbortSignal,
): Promise<ProjectFileListing> {
  return getJson<ProjectFileListing>(`${LIST_ENDPOINT}?${query({ root, path })}`, signal)
}

/**
 * Read one file inside the project root, bounded by the host.
 * @param root - the project root (containment anchor).
 * @param path - the absolute file to read.
 * @param signal - aborts the request (superseded preview).
 * @returns the file text plus truncation facts.
 */
export async function readProjectFile(
  root: string,
  path: string,
  signal?: AbortSignal,
): Promise<ProjectFileContent> {
  return getJson<ProjectFileContent>(`${READ_ENDPOINT}?${query({ root, path })}`, signal)
}

/** Result of a raw media (image) fetch. */
export interface ProjectFileMedia {
  /** Uncorrupted image bytes. */
  blob: Blob
  /** File size in bytes (from the response content-length). */
  size: number
}

const RAW_ENDPOINT = '/project-files/raw'

/**
 * Fetch a media file's raw bytes inside the project root (image preview).
 * @param root - the project root (containment anchor).
 * @param path - the absolute media file to read.
 * @param signal - aborts the request (superseded preview).
 * @returns the image blob plus its byte size.
 */
export async function readProjectFileRaw(
  root: string,
  path: string,
  signal?: AbortSignal,
): Promise<ProjectFileMedia> {
  const response = await fetch(`${RAW_ENDPOINT}?${query({ root, path })}`, {
    headers: { accept: '*/*' },
    ...signal === undefined ? {} : { signal },
  })
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as
      | { error?: { code?: unknown; message?: unknown; path?: unknown } }
      | null
    const code = typeof body?.error?.code === 'string' ? body.error.code : `http-${response.status}`
    const message = typeof body?.error?.message === 'string' ? body.error.message : `HTTP ${response.status}`
    const p = typeof body?.error?.path === 'string' ? body.error.path : undefined
    throw new ProjectFilesClientError(code, p, message)
  }
  const blob = await response.blob()
  const length = response.headers.get('content-length')
  const size = length !== null ? (Number(length) || 0) : blob.size
  return { blob, size }
}
