// @vitest-environment node
/**
 * Host file-surface backend over a real temporary directory tree:
 * containment (including symlink escapes), one-level listings, and bounded
 * reads with UTF-8 boundary-safe truncation.
 */
import {
  chmod, mkdir, mkdtemp, rm, symlink, writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  containedIn, listProjectLevel, ProjectFilesError, readProjectFile, resolveReadLimit,
} from '../src/host/files.ts'

let root: string

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'dsh-project-files-'))
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

describe('containedIn', () => {
  it('accepts the root itself and direct children', async () => {
    await mkdir(join(root, 'src'))
    await writeFile(join(root, 'a.ts'), 'x')
    expect(await containedIn(root, root)).toBe(true)
    expect(await containedIn(root, join(root, 'src'))).toBe(true)
    expect(await containedIn(root, join(root, 'a.ts'))).toBe(true)
  })

  it('rejects siblings, parents, and relative escapes', async () => {
    const sibling = await mkdtemp(join(tmpdir(), 'dsh-project-files-sibling-'))
    try {
      expect(await containedIn(root, sibling)).toBe(false)
      expect(await containedIn(root, join(root, '..'))).toBe(false)
    } finally {
      await rm(sibling, { recursive: true, force: true })
    }
  })

  it('rejects a symlink escaping the root even when its text looks contained', async () => {
    const outside = await mkdtemp(join(tmpdir(), 'dsh-project-files-outside-'))
    try {
      await writeFile(join(outside, 'secret.txt'), 'secret')
      // Junctions need no privilege on Windows; a directory symlink does.
      await symlink(outside, join(root, 'escape'), process.platform === 'win32' ? 'junction' : 'dir')
      expect(await containedIn(root, join(root, 'escape'))).toBe(false)
      expect(await containedIn(root, join(root, 'escape', 'secret.txt'))).toBe(false)
    } finally {
      await rm(outside, { recursive: true, force: true })
    }
  })

  it('refuses a missing root and relative targets', async () => {
    expect(await containedIn(join(root, 'missing'), root)).toBe(false)
    expect(await containedIn(root, 'relative/path')).toBe(false)
    expect(await containedIn('relative/root', root)).toBe(false)
  })
})

describe('listProjectLevel', () => {
  it('lists files and directories dirs-first, name-sorted, with sizes and hidden flags', async () => {
    await mkdir(join(root, 'zdir'))
    await mkdir(join(root, 'adir'))
    await mkdir(join(root, '.hidden'))
    await writeFile(join(root, 'b.ts'), 'hello')
    await writeFile(join(root, 'a.ts'), 'x')
    await writeFile(join(root, '.env'), 'K=V')
    const listing = await listProjectLevel(root, root)
    expect(listing.path).toBe(root)
    expect(listing.root).toBe(root)
    expect(listing.truncated).toBe(false)
    // localeCompare sorts dot-prefixed names before letters on every platform.
    expect(listing.entries.map(entry => entry.name)).toEqual(['.hidden', 'adir', 'zdir', '.env', 'a.ts', 'b.ts'])
    expect(listing.entries.filter(entry => entry.kind === 'dir').map(entry => entry.name))
      .toEqual(['.hidden', 'adir', 'zdir'])
    expect(listing.entries.find(entry => entry.name === 'a.ts')).toMatchObject({ kind: 'file', size: 1 })
    expect(listing.entries.find(entry => entry.name === '.env')?.hidden).toBe(true)
    expect(listing.entries.find(entry => entry.name === 'b.ts')?.hidden).toBe(false)
  })

  it('caps rows at the requested bound and reports truncation', async () => {
    for (let index = 0; index < 5; index += 1) {
      await writeFile(join(root, `f${index}.txt`), 'x')
    }
    const listing = await listProjectLevel(root, root, 3)
    expect(listing.entries).toHaveLength(3)
    expect(listing.truncated).toBe(true)
  })

  it('throws not-found for a missing target', async () => {
    await expect(listProjectLevel(root, join(root, 'nope'))).rejects.toMatchObject({
      code: 'not-found',
    })
  })

  it('throws outside-root for a target outside the project root', async () => {
    const sibling = await mkdtemp(join(tmpdir(), 'dsh-project-files-sibling-'))
    try {
      await expect(listProjectLevel(root, sibling)).rejects.toMatchObject({ code: 'outside-root' })
    } finally {
      await rm(sibling, { recursive: true, force: true })
    }
  })

  it('throws bad-path for a non-absolute target', async () => {
    await expect(listProjectLevel(root, 'relative')).rejects.toMatchObject({ code: 'bad-path' })
  })

  it('throws not-found for a file target (readdir on a regular file)', async () => {
    const file = join(root, 'a.txt')
    await writeFile(file, 'x')
    await expect(listProjectLevel(root, file)).rejects.toMatchObject({ code: 'not-found' })
  })
})

describe('readProjectFile', () => {
  it('reads a file with size facts', async () => {
    const file = join(root, 'a.ts')
    await writeFile(file, 'hello')
    const content = await readProjectFile(root, file)
    expect(content.path).toBe(file)
    expect(content.content).toBe('hello')
    expect(content.size).toBe(5)
    expect(content.truncated).toBe(false)
  })

  it('truncates at the byte cap on a UTF-8 character boundary', async () => {
    const file = join(root, 'a.txt')
    // '你' is 3 bytes; a 4-byte cap must cut after one full character.
    await writeFile(file, '你好世界', 'utf8')
    const content = await readProjectFile(root, file, 4)
    expect(content.truncated).toBe(true)
    expect(content.content).toBe('你')
  })

  it('refuses a directory', async () => {
    await mkdir(join(root, 'dir'))
    await expect(readProjectFile(root, join(root, 'dir'))).rejects.toMatchObject({ code: 'not-a-file' })
  })

  it('throws not-found for a missing file', async () => {
    await expect(readProjectFile(root, join(root, 'nope.ts'))).rejects.toMatchObject({ code: 'not-found' })
  })

  it('throws outside-root for a file outside the project root', async () => {
    const sibling = await mkdtemp(join(tmpdir(), 'dsh-project-files-sibling-'))
    try {
      const file = join(sibling, 'x.txt')
      await writeFile(file, 'x')
      await expect(readProjectFile(root, file)).rejects.toMatchObject({ code: 'outside-root' })
    } finally {
      await rm(sibling, { recursive: true, force: true })
    }
  })

  it('throws bad-path for a non-absolute target', async () => {
    await expect(readProjectFile(root, 'relative')).rejects.toMatchObject({ code: 'bad-path' })
  })

  it('rejects a symlink escaping the root (POSIX file symlinks only)', async () => {
    if (process.platform === 'win32') return
    const outside = await mkdtemp(join(tmpdir(), 'dsh-project-files-outside-'))
    try {
      const secret = join(outside, 'secret.txt')
      await writeFile(secret, 'secret')
      await symlink(secret, join(root, 'link.txt'))
      await expect(readProjectFile(root, join(root, 'link.txt'))).rejects.toMatchObject({ code: 'outside-root' })
    } finally {
      await rm(outside, { recursive: true, force: true })
    }
  })

  it('throws unreadable for a permission-denied file (POSIX only)', async () => {
    if (process.platform === 'win32') return
    const file = join(root, 'a.txt')
    await writeFile(file, 'x')
    await chmod(file, 0o000)
    try {
      await expect(readProjectFile(root, file)).rejects.toMatchObject({ code: 'unreadable' })
    } finally {
      await chmod(file, 0o644)
    }
  })

  it('carries a stable wire code on the error class', () => {
    const error = new ProjectFilesError('outside-root', '/x', 'nope')
    expect(error.code).toBe('outside-root')
    expect(error.path).toBe('/x')
    expect(error.message).toBe('nope')
    expect(error.name).toBe('ProjectFilesError')
  })
})

describe('resolveReadLimit', () => {
  it('falls back for absent, empty, non-numeric, and non-positive values', () => {
    // Number(null) is 0 — the route-level bug this helper exists to prevent.
    expect(resolveReadLimit(null, 4096)).toBe(4096)
    expect(resolveReadLimit('', 4096)).toBe(4096)
    expect(resolveReadLimit('abc', 4096)).toBe(4096)
    expect(resolveReadLimit('0', 4096)).toBe(4096)
    expect(resolveReadLimit('-5', 4096)).toBe(4096)
  })

  it('accepts a positive numeric limit', () => {
    expect(resolveReadLimit('1024', 4096)).toBe(1024)
  })
})
