// @vitest-environment node
/**
 * Turn-changes browser pure logic: wire fetch + error mapping, closed-turn
 * detection, host-path joining, and the dock status glyphs.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TurnChangesClientError } from '../src/client/contract.ts'
import { fetchTurnChanges } from '../src/client/fs-client.ts'
import { statusGlyph } from '../src/client/TurnChangesDock.tsx'
import { joinHostPath, latestClosedTurn } from '../src/client/use-turn-changes.ts'

describe('TurnChangesClientError', () => {
  it('carries the wire code', () => {
    const error = new TurnChangesClientError('bad-request', 'nope')
    expect(error.code).toBe('bad-request')
    expect(error.message).toBe('nope')
    expect(error.name).toBe('TurnChangesClientError')
  })
})

describe('fetchTurnChanges', () => {
  const originalFetch = globalThis.fetch
  afterEach(() => {
    globalThis.fetch = originalFetch
    vi.restoreAllMocks()
  })

  it('fetches one session and decodes the payload', async () => {
    const payload = {
      cwd: 'C:/p',
      entries: [{ turn: 1, files: [{ path: 'a.ts', status: 'M' }], mode: 'fs', truncated: false }],
    }
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      expect(url).toContain('/turn-changes?')
      expect(url).toContain('sessionId=s1')
      return new Response(JSON.stringify(payload), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    }) as typeof fetch
    const result = await fetchTurnChanges('s1')
    expect(result).toEqual(payload)
  })

  it('maps a non-OK response to a typed error', async () => {
    globalThis.fetch = vi.fn(async () => new Response(
      JSON.stringify({ error: { code: 'forbidden', message: 'nope' } }),
      { status: 403, headers: { 'content-type': 'application/json' } },
    )) as typeof fetch
    await expect(fetchTurnChanges('s1')).rejects.toMatchObject({
      name: 'TurnChangesClientError',
      code: 'forbidden',
    })
  })

  it('maps a non-JSON failure to an http status code', async () => {
    globalThis.fetch = vi.fn(async () => new Response('bad', { status: 500 })) as typeof fetch
    await expect(fetchTurnChanges('s1')).rejects.toMatchObject({ code: 'http-500' })
  })
})

describe('latestClosedTurn', () => {
  it('returns the highest closed turn from the turnEnds index', () => {
    const turnEnds = new Map<number, number>([
      [1, 10],
      [3, 30],
      [5, 50],
    ])
    expect(latestClosedTurn(turnEnds)).toBe(5)
  })

  it('returns 0 when no turn has closed', () => {
    expect(latestClosedTurn(new Map())).toBe(0)
  })
})

describe('joinHostPath', () => {
  it('joins with backslashes for Windows cwds', () => {
    expect(joinHostPath('C:\\proj', 'src/a.ts')).toBe('C:\\proj\\src\\a.ts')
    expect(joinHostPath('C:\\proj\\', 'a.ts')).toBe('C:\\proj\\a.ts')
  })

  it('joins with forward slashes for posix cwds', () => {
    expect(joinHostPath('/home/u/p', 'src/a.ts')).toBe('/home/u/p/src/a.ts')
    expect(joinHostPath('/home/u/p/', 'a.ts')).toBe('/home/u/p/a.ts')
  })
})

describe('statusGlyph', () => {
  it('maps added, deleted, renamed, and modified codes', () => {
    expect(statusGlyph('A')).toBe('+')
    expect(statusGlyph('??')).toBe('+')
    expect(statusGlyph('AM')).toBe('+')
    expect(statusGlyph('D')).toBe('-')
    expect(statusGlyph('R')).toBe('→')
    expect(statusGlyph('M')).toBe('~')
    expect(statusGlyph('UU')).toBe('~')
  })
})
