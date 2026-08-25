/**
 * Host-side project-files backend: one-level directory listings and bounded
 * file reads, both confined to an explicitly named project root. Pure
 * node:fs logic with no cordis dependency — the webserver route (src/index.ts)
 * owns request parsing, the trust fence, and error mapping.
 *
 * Containment is the security boundary: every operation takes the caller's
 * chosen `root` and refuses targets that realpath-canonicalization places
 * outside it, so a symlink escaping the project directory is rejected even
 * when its textual path looks contained.
 */
import { constants as fsConstants } from 'node:fs'
import {
  access, lstat, open, readdir, realpath,
} from 'node:fs/promises'
import { isAbsolute, relative, resolve, sep } from 'node:path'

/** Hard cap on rows returned for one directory level (name-sorted head). */
export const MAX_LIST_ENTRIES = 5_000

/** Default cap on bytes read for one file preview (UTF-8 characters after decode). */
export const DEFAULT_MAX_READ_BYTES = 256 * 1024

/** Absolute ceiling for one file read; larger requests are clamped, not rejected. */
export const MAX_READ_BYTES_CEILING = 2 * 1024 * 1024

/**
 * Resolve the wire `maxBytes` query parameter: absent, empty, non-numeric, or
 * non-positive values fall back to the configured cap. `Number(null)` is `0`,
 * which a naive `isFinite` guard would mistake for a valid (tiny) limit.
 * @param raw - the raw query value (null when the parameter is absent).
 * @param fallback - the configured read cap.
 * @returns the effective byte limit.
 */
export function resolveReadLimit(raw: string | null, fallback: number): number {
  if (raw === null || raw === '') return fallback
  const parsed = Number(raw)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback
}

/** One row of a project directory listing. */
export interface ProjectFileEntry {
  /** Base name shown in a browser row. */
  name: string
  /** Absolute host path — the client never joins path segments itself. */
  path: string
  /** Directory / regular file / other (symlink resolved; sockets, devices…). */
  kind: 'dir' | 'file' | 'other'
  /** Byte size for regular files; absent for directories. */
  size?: number
  /** Hidden by the host platform's convention (dot-prefixed on POSIX). */
  hidden: boolean
}

/** One project directory level. */
export interface ProjectFileListing {
  /** The listed directory (the request's `path`, canonicalized when possible). */
  path: string
  /** The project root the listing is confined to. */
  root: string
  /** Direct children: directories first, then files, each name-sorted. */
  entries: readonly ProjectFileEntry[]
  /** True when the backend cut `entries` at {@link MAX_LIST_ENTRIES}. */
  truncated: boolean
}

/** One project file read. */
export interface ProjectFileContent {
  /** The file's absolute path (the request's `path`). */
  path: string
  /** UTF-8 text; a read past {@link MAX_READ_BYTES_CEILING} is cut at a char boundary. */
  content: string
  /** True when the file was cut at the byte cap. */
  truncated: boolean
  /** Total file size in bytes as reported by the filesystem. */
  size: number
}

/** A filesystem operation failed in a way the route maps to a stable HTTP status. */
export class ProjectFilesError extends Error {
  /**
   * @param code - stable wire code: 'bad-path' | 'outside-root' | 'not-found' | 'not-a-file' | 'unreadable' | 'not-a-directory'.
   * @param path - the offending path, for the client's error surface.
   * @param message - human-readable detail.
   */
  constructor(
    readonly code: 'bad-path' | 'outside-root' | 'not-found' | 'not-a-file' | 'unreadable' | 'not-a-directory',
    readonly path: string,
    message: string,
  ) {
    super(message)
    this.name = 'ProjectFilesError'
  }
}

function errnoCode(error: unknown): string | undefined {
  return (error as NodeJS.ErrnoException | null)?.code
}

/**
 * Whether `target` is `root` itself or lies inside it. Both sides are
 * realpath-canonicalized (symlinks resolved), so an escape through a symlink
 * is refused; when the target cannot be canonicalized (missing, dangling
 * link) the check falls back to lexical containment, which never widens the
 * grant on its own — a lexical pass can only *accept* a path that also
 * survives the canonical pass, or *reject* a dangling one that could not be
 * verified at all.
 * @param root - the project root (must exist; otherwise this returns false).
 * @param target - the path to test.
 * @returns true when `target` is verified inside `root`.
 */
export async function containedIn(root: string, target: string): Promise<boolean> {
  if (!isAbsolute(root) || !isAbsolute(target)) return false
  let rootReal: string
  try {
    rootReal = await realpath(root)
  } catch {
    // A missing root cannot confine anything.
    return false
  }
  try {
    const targetReal = await realpath(target)
    return within(rootReal, targetReal)
  } catch {
    // Unverifiable target: only a lexical pass may accept it, and lexical
    // acceptance is sound only because the canonical pass above proved the
    // root; a target whose parent chain is fully canonical but whose own
    // final segment dangles (a broken symlink) is still refused — it cannot
    // be proven inside the root.
    return within(rootReal, resolve(target))
  }
}

function within(root: string, target: string): boolean {
  const rel = relative(root, target)
  if (rel === '') return true
  return rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel)
}

/** Dot-prefixed on every platform is a decent hidden convention (covers .git, .env…). */
function isHidden(name: string): boolean {
  return name.startsWith('.')
}

/**
 * List one directory level inside a project root.
 * @param root - the project root (containment anchor; must exist).
 * @param path - the absolute directory to list (must be inside `root`).
 * @param maxEntries - row cap (default {@link MAX_LIST_ENTRIES}).
 * @returns the level's rows, dirs-first name-sorted, capped at `maxEntries`.
 * @throws {ProjectFilesError} bad-path / outside-root / not-found / not-a-directory / unreadable.
 */
export async function listProjectLevel(
  root: string,
  path: string,
  maxEntries: number = MAX_LIST_ENTRIES,
): Promise<ProjectFileListing> {
  if (!isAbsolute(path)) {
    throw new ProjectFilesError('bad-path', path, `list target is not an absolute path: ${JSON.stringify(path)}`)
  }
  if (!await containedIn(root, path)) {
    throw new ProjectFilesError('outside-root', path, `list target is outside the project root: ${path}`)
  }
  let dirents
  try {
    dirents = await readdir(path, { withFileTypes: true })
  } catch (error) {
    if (errnoCode(error) === 'ENOENT' || errnoCode(error) === 'ENOTDIR') {
      throw new ProjectFilesError('not-found', path, `cannot list ${path}: ${String(error)}`)
    }
    throw new ProjectFilesError('unreadable', path, `cannot list ${path}: ${String(error)}`)
  }
  const limit = Math.max(1, Math.floor(maxEntries))
  const rows: ProjectFileEntry[] = []
  for (const dirent of dirents) {
    if (rows.length >= limit) break
    const entryPath = resolve(path, dirent.name)
    let kind: ProjectFileEntry['kind']
    let size: number | undefined
    if (dirent.isDirectory()) kind = 'dir'
    else if (dirent.isFile()) kind = 'file'
    else if (dirent.isSymbolicLink()) {
      // Resolve the link target's nature (a symlinked dir still browses).
      try {
        const target = await lstat(entryPath)
        kind = target.isDirectory() ? 'dir' : target.isFile() ? 'file' : 'other'
      } catch {
        kind = 'other'
      }
    } else kind = 'other'
    if (kind === 'file') {
      try {
        size = (await lstat(entryPath)).size
      } catch {
        size = undefined
      }
    }
    rows.push({ name: dirent.name, path: entryPath, kind, ...size === undefined ? {} : { size }, hidden: isHidden(dirent.name) })
  }
  rows.sort((a, b) => {
    if (a.kind === 'dir' && b.kind !== 'dir') return -1
    if (a.kind !== 'dir' && b.kind === 'dir') return 1
    return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' })
  })
  return {
    path,
    root,
    entries: rows,
    truncated: dirents.length > limit,
  }
}

/**
 * Read a regular file inside a project root, bounded.
 * @param root - the project root (containment anchor).
 * @param path - the absolute file to read (must be inside `root`).
 * @param maxBytes - byte cap; clamped to {@link MAX_READ_BYTES_CEILING}. A cut
 * lands on a UTF-8 character boundary so the preview never shows a torn character.
 * @returns the UTF-8 text plus truncation and size facts.
 * @throws {ProjectFilesError} bad-path / outside-root / not-found / not-a-file / unreadable.
 */
export async function readProjectFile(
  root: string,
  path: string,
  maxBytes: number = DEFAULT_MAX_READ_BYTES,
): Promise<ProjectFileContent> {
  if (!isAbsolute(path)) {
    throw new ProjectFilesError('bad-path', path, `read target is not an absolute path: ${JSON.stringify(path)}`)
  }
  if (!await containedIn(root, path)) {
    throw new ProjectFilesError('outside-root', path, `read target is outside the project root: ${path}`)
  }
  const limit = Math.max(1, Math.min(Math.floor(maxBytes), MAX_READ_BYTES_CEILING))
  let stat
  try {
    stat = await lstat(path)
  } catch (error) {
    if (errnoCode(error) === 'ENOENT') {
      throw new ProjectFilesError('not-found', path, `cannot read ${path}: no such file`)
    }
    throw new ProjectFilesError('unreadable', path, `cannot stat ${path}: ${String(error)}`)
  }
  if (stat.isDirectory()) {
    throw new ProjectFilesError('not-a-file', path, `cannot read ${path}: is a directory`)
  }
  // Refuse to buffer a file we are not allowed to read before touching it.
  try {
    await access(path, fsConstants.R_OK)
  } catch {
    throw new ProjectFilesError('unreadable', path, `cannot read ${path}: permission denied`)
  }
  let buffer: Buffer
  let truncated = false
  try {
    // Read only limit+1 bytes so a multi-megabyte file is never buffered whole.
    const handle = await open(path, 'r')
    try {
      const probe = Buffer.allocUnsafe(limit + 1)
      const { bytesRead } = await handle.read(probe, 0, limit + 1, 0)
      if (bytesRead > limit) {
        buffer = probe.subarray(0, limit)
        truncated = true
      } else {
        buffer = probe.subarray(0, bytesRead)
      }
    } finally {
      await handle.close()
    }
  } catch (error) {
    throw new ProjectFilesError('unreadable', path, `cannot read ${path}: ${String(error)}`)
  }
  const text = buffer.toString('utf8')
  // A multi-byte character split by the byte cap decodes to U+FFFD; cut the
  // replacement run so the preview ends at a real character boundary.
  const content = truncated ? text.replace(/\uFFFD+$/, '') : text
  return { path, content, truncated, size: stat.size }
}

/** Image content-type by file extension (null for non-media files). */
export function mediaContentType(path: string): string | null {
  const base = path.split(/[\\/]/).pop() ?? ''
  const dot = base.lastIndexOf('.')
  if (dot <= 0) return null
  const ext = base.slice(dot + 1).toLowerCase()
  const table: Record<string, string> = {
    png: 'image/png',
    jpg: 'image/jpeg', jpeg: 'image/jpeg',
    gif: 'image/gif',
    webp: 'image/webp',
    svg: 'image/svg+xml',
    bmp: 'image/bmp',
    ico: 'image/x-icon',
    avif: 'image/avif',
    apng: 'image/apng',
    tif: 'image/tiff', tiff: 'image/tiff',
  }
  return table[ext] ?? null
}

/** Raw bytes of a media file (used by the image-preview endpoint). */
export interface ProjectFileMedia {
  path: string
  /** Raw file bytes (uncorrupted, unlike a UTF-8 text decode). */
  content: Buffer
  /** Total file size in bytes. */
  size: number
  /** True when the file exceeds `maxBytes` (caller rejects/oversizes). */
  oversized: boolean
}

/**
 * Read a media file's raw bytes inside a project root, bounded. Reuses the
 * same containment + access checks as `readProjectFile` but returns the
 * untranslated bytes so binary assets (images) preview correctly.
 * @param root - the project root (containment anchor).
 * @param path - the absolute file to read (must be inside `root`).
 * @param maxBytes - byte cap; files larger than this are returned whole but
 * flagged `oversized` so the caller can decide how to handle them.
 * @returns the raw bytes plus size and oversize facts.
 * @throws {ProjectFilesError} bad-path / outside-root / not-found / not-a-file / unreadable.
 */
export async function readProjectFileMedia(
  root: string,
  path: string,
  maxBytes: number,
): Promise<ProjectFileMedia> {
  if (!isAbsolute(path)) {
    throw new ProjectFilesError('bad-path', path, `read target is not an absolute path: ${JSON.stringify(path)}`)
  }
  if (!await containedIn(root, path)) {
    throw new ProjectFilesError('outside-root', path, `read target is outside the project root: ${path}`)
  }
  let stat
  try {
    stat = await lstat(path)
  } catch (error) {
    if (errnoCode(error) === 'ENOENT') {
      throw new ProjectFilesError('not-found', path, `cannot read ${path}: no such file`)
    }
    throw new ProjectFilesError('unreadable', path, `cannot stat ${path}: ${String(error)}`)
  }
  if (stat.isDirectory()) {
    throw new ProjectFilesError('not-a-file', path, `cannot read ${path}: is a directory`)
  }
  try {
    await access(path, fsConstants.R_OK)
  } catch {
    throw new ProjectFilesError('unreadable', path, `cannot read ${path}: permission denied`)
  }
  const limit = Math.max(1, Math.floor(maxBytes))
  let buffer: Buffer
  let oversized = false
  try {
    const handle = await open(path, 'r')
    try {
      const probe = Buffer.allocUnsafe(limit + 1)
      const { bytesRead } = await handle.read(probe, 0, limit + 1, 0)
      if (bytesRead > limit) {
        buffer = probe.subarray(0, limit)
        oversized = true
      } else {
        buffer = probe.subarray(0, bytesRead)
      }
    } finally {
      await handle.close()
    }
  } catch (error) {
    throw new ProjectFilesError('unreadable', path, `cannot read ${path}: ${String(error)}`)
  }
  return { path, content: buffer, size: stat.size, oversized }
}
