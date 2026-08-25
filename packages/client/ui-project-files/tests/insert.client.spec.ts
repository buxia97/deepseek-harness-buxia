// @vitest-environment node
/**
 * Browser half pure logic: chat-insertion builders, the viewing store, the
 * wire client's request/error mapping, and the typed failure class.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ProjectFilesClientError } from '../src/client/contract.ts'
import { listProjectLevel, readProjectFile } from '../src/client/fs-client.ts'
import {
  appendToDraft, buildFileInsertion, buildLinesInsertion, buildPathInsertion,
  languageOf, looksBinary,
} from '../src/client/insert.ts'
import { createProjectFilesStore } from '../src/client/stores.ts'

describe('languageOf', () => {
  it('maps common extensions and falls back to text', () => {
    expect(languageOf('C:/p/a.ts')).toBe('typescript')
    expect(languageOf('/p/a.py')).toBe('python')
    expect(languageOf('/p/a.jsx')).toBe('jsx')
    expect(languageOf('/p/a.UNKNOWN')).toBe('text')
    expect(languageOf('/p/Dockerfile')).toBe('dockerfile')
    expect(languageOf('/p/readme')).toBe('text')
  })
})

describe('buildPathInsertion', () => {
  it('wraps the path in inline code', () => {
    expect(buildPathInsertion('C:/p/a.ts')).toBe('`C:/p/a.ts`')
  })
})

describe('buildLinesInsertion', () => {
  const content = 'a\nb\nc\nd'

  it('builds a fenced block with a range header and picked lines', () => {
    const text = buildLinesInsertion('/p/a.ts', content, 2, 3)
    expect(text).toBe('```typescript\n// /p/a.ts (2-3)\nb\nc\n```')
  })

  it('clamps the range to the content length', () => {
    const text = buildLinesInsertion('/p/a.ts', content, 3, 99)
    expect(text).toBe('```typescript\n// /p/a.ts (3-4)\nc\nd\n```')
  })

  it('falls back to a path insertion for an empty range', () => {
    expect(buildLinesInsertion('/p/a.ts', content, 5, 2)).toBe('`/p/a.ts`')
  })

  it('uses a comment prefix per language', () => {
    expect(buildLinesInsertion('/p/a.css', 'a\nb', 1, 1)).toBe('```css\n/* /p/a.css (1-1) */\na\n```')
    expect(buildLinesInsertion('/p/a.yml', 'a\nb', 1, 1)).toBe('```yaml\n# /p/a.yml (1-1)\na\n```')
  })

  it('uses a plain path header for unknown languages', () => {
    expect(buildLinesInsertion('/p/readme', 'a\nb', 1, 1)).toBe('```text\n/p/readme (1-1)\na\n```')
  })

  it('strips Windows carriage returns from picked lines', () => {
    const text = buildLinesInsertion('/p/a.ts', 'line1\r\nline2\r\nline3\r\n', 1, 2)
    expect(text).toBe('```typescript\n// /p/a.ts (1-2)\nline1\nline2\n```')
  })
})

describe('buildFileInsertion', () => {
  it('builds a fenced block with a path header', () => {
    expect(buildFileInsertion('/p/a.ts', 'x\ny')).toBe('```typescript\n// /p/a.ts\nx\ny\n```')
  })

  it('drops the body when the preview is truncated and empty', () => {
    expect(buildFileInsertion('/p/a.ts', '', true)).toBe('```typescript\n// /p/a.ts\n```')
  })

  it('keeps a truncated non-empty body', () => {
    expect(buildFileInsertion('/p/a.ts', 'partial', true)).toBe('```typescript\n// /p/a.ts\npartial\n```')
  })
})

describe('appendToDraft', () => {
  it('appends on a fresh line with trailing newline', () => {
    expect(appendToDraft('hello', '`/p/a.ts`')).toBe('hello\n\n`/p/a.ts`\n')
  })

  it('starts the draft with the insertion when empty', () => {
    expect(appendToDraft('', '`/p/a.ts`')).toBe('`/p/a.ts`\n')
  })

  it('trims trailing whitespace before appending', () => {
    expect(appendToDraft('hello   ', 'x')).toBe('hello\n\nx\n')
  })
})

describe('looksBinary', () => {
  it('detects NUL bytes and replacement-char floods', () => {
    expect(looksBinary('a\u0000b')).toBe(true)
    expect(looksBinary('\uFFFD\uFFFD\uFFFD\uFFFDx')).toBe(true)
    expect(looksBinary('plain text')).toBe(false)
    expect(looksBinary('')).toBe(false)
  })
})

describe('createProjectFilesStore', () => {
  it('keeps selection and expansion and clears them on a root change', () => {
    const store = createProjectFilesStore().create()
    store.actions.setRoot('C:/p')
    expect(store.getSnapshot().root).toBe('C:/p')
    expect(store.getSnapshot().expanded['C:/p']).toBe(true)
    store.actions.expand('C:/p/src')
    store.actions.selectFile('C:/p/a.ts')
    store.actions.selectLines({ start: 2, end: 4 })
    expect(store.getSnapshot().selectedPath).toBe('C:/p/a.ts')
    expect(store.getSnapshot().expanded['C:/p/src']).toBe(true)
    expect(store.getSnapshot().selection).toEqual({ start: 2, end: 4 })
    store.actions.toggleExpanded('C:/p/src')
    expect(store.getSnapshot().expanded['C:/p/src']).toBe(false)
    store.actions.collapseAll()
    expect(store.getSnapshot().expanded).toEqual({})
    store.actions.setRoot('C:/other')
    expect(store.getSnapshot().selectedPath).toBe('')
    expect(store.getSnapshot().selection).toBeNull()
    expect(store.getSnapshot().expanded['C:/other']).toBe(true)
  })

  it('treats a repeat root as a no-op', () => {
    const store = createProjectFilesStore().create()
    store.actions.setRoot('C:/p')
    store.actions.selectFile('C:/p/a.ts')
    store.actions.setRoot('C:/p')
    expect(store.getSnapshot().selectedPath).toBe('C:/p/a.ts')
  })

  it('selecting a file resets the line selection', () => {
    const store = createProjectFilesStore().create()
    store.actions.selectFile('C:/p/a.ts')
    store.actions.selectLines({ start: 1, end: 2 })
    store.actions.selectFile('C:/p/b.ts')
    expect(store.getSnapshot().selection).toBeNull()
    store.actions.selectLines(null)
    expect(store.getSnapshot().selection).toBeNull()
  })
})

describe('ProjectFilesClientError', () => {
  it('carries the wire code and path', () => {
    const error = new ProjectFilesClientError('outside-root', '/x', 'nope')
    expect(error.code).toBe('outside-root')
    expect(error.path).toBe('/x')
    expect(error.message).toBe('nope')
    expect(error.name).toBe('ProjectFilesClientError')
  })
})

describe('fs-client wire calls', () => {
  const originalFetch = globalThis.fetch
  afterEach(() => {
    globalThis.fetch = originalFetch
    vi.restoreAllMocks()
  })

  it('lists a level through the list endpoint', async () => {
    const listing = { path: '/p', root: '/p', entries: [], truncated: false }
    const fetchMock = vi.fn(async (_input: RequestInfo | URL) => new Response(JSON.stringify(listing), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    }))
    globalThis.fetch = fetchMock as typeof fetch
    const result = await listProjectLevel('/p', '/p')
    expect(result).toEqual(listing)
    expect(fetchMock).toHaveBeenCalledOnce()
    const url = String(fetchMock.mock.calls[0]?.[0])
    expect(url).toContain('/project-files/list?')
    expect(url).toContain('root=%2Fp')
  })

  it('reads a file through the read endpoint', async () => {
    const content = { path: '/p/a.ts', content: 'x', truncated: false, size: 1 }
    globalThis.fetch = vi.fn(async () => new Response(JSON.stringify(content), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    })) as typeof fetch
    const result = await readProjectFile('/p', '/p/a.ts')
    expect(result.content).toBe('x')
  })

  it('maps a non-OK response to a typed error', async () => {
    globalThis.fetch = vi.fn(async () => new Response(
      JSON.stringify({ error: { code: 'outside-root', message: 'nope', path: '/x' } }),
      { status: 400, headers: { 'content-type': 'application/json' } },
    )) as typeof fetch
    await expect(readProjectFile('/p', '/x')).rejects.toMatchObject({
      name: 'ProjectFilesClientError',
      code: 'outside-root',
      path: '/x',
    })
  })

  it('maps a non-JSON failure to an http status code', async () => {
    globalThis.fetch = vi.fn(async () => new Response('forbidden', { status: 403 })) as typeof fetch
    await expect(listProjectLevel('/p', '/p')).rejects.toMatchObject({ code: 'http-403' })
  })

  it('throws a typed error for an error-shaped OK response', async () => {
    globalThis.fetch = vi.fn(async () => new Response(
      JSON.stringify({ error: { code: 'internal', message: 'boom' } }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    )) as typeof fetch
    await expect(readProjectFile('/p', '/p/a.ts')).rejects.toMatchObject({ code: 'bad-response' })
  })
})
