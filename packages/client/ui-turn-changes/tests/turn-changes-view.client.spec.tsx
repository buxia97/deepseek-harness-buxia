// @vitest-environment jsdom
/**
 * Turn-changes dock and view behavior over stubbed framework hooks and a
 * stubbed change surface: chips render from the latest turn, clicking a chip
 * opens the joined host path, and the view lists per-turn files with status
 * labels.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { TurnChangesDockProps, TurnChangesViewProps } from '../src/client/contract.ts'
import { zh as turnChangesZh } from '../src/client/locales.ts'
import { TurnChangesDock } from '../src/client/TurnChangesDock.tsx'
import { TurnChangesView } from '../src/client/TurnChangesView.tsx'

const CWD = 'C:\\proj'

const t = (key: string): string => (turnChangesZh as Record<string, string>)[key] ?? key

function stubFetch(payload: unknown): ReturnType<typeof vi.fn> {
  const mock = vi.fn(async () => new Response(JSON.stringify(payload), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  }))
  globalThis.fetch = mock as typeof fetch
  return mock
}

const sessionState = {
  turnEnds: new Map<number, number>([[1, 10]]),
}

function renderDock(): { openPath: ReturnType<typeof vi.fn>; container: HTMLElement } {
  const openPath = vi.fn()
  const props = {
    sessionId: 's1',
    useSession: (selector: (state: typeof sessionState) => unknown) => selector(sessionState),
    openPath,
    t,
  } as unknown as TurnChangesDockProps
  const { container } = render(<TurnChangesDock {...props} />)
  return { openPath, container }
}

beforeEach(() => {
  stubFetch({
    cwd: CWD,
    entries: [
      {
        turn: 1,
        files: [
          { path: 'src/a.ts', status: 'M' },
          { path: 'new.txt', status: '??' },
          { path: 'gone.txt', status: 'D' },
        ],
        mode: 'fs',
        truncated: false,
      },
    ],
  })
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('TurnChangesDock', () => {
  it('renders the latest turn chips and opens files through the host opener', async () => {
    const { openPath } = renderDock()
    const chip = await screen.findByRole('button', { name: /src\/a\.ts/ })
    await waitFor(() => expect(chip).toBeTruthy())
    fireEvent.click(chip)
    expect(openPath).toHaveBeenCalledWith('C:\\proj\\src\\a.ts')
    expect(screen.getByText('new.txt')).toBeTruthy()
    expect(screen.getByText('gone.txt')).toBeTruthy()
  })

  it('shows the none message when the latest turn changed nothing', async () => {
    stubFetch({
      cwd: CWD,
      entries: [{ turn: 1, files: [], mode: 'fs', truncated: false }],
    })
    renderDock()
    await screen.findByText('本任务未改动任何文件')
  })

  it('renders nothing when the session has no records', async () => {
    stubFetch({ cwd: CWD, entries: [] })
    const { container } = renderDock()
    await waitFor(() => expect(container.childElementCount).toBe(0))
  })
})

describe('TurnChangesView', () => {
  it('lists per-turn files with status labels and opens them', async () => {
    const openPath = vi.fn()
    const props = {
      sessionId: 's1',
      useSession: (selector: (state: typeof sessionState) => unknown) => selector(sessionState),
      openPath,
      t,
    } as unknown as TurnChangesViewProps
    render(<TurnChangesView {...props} />)
    const path = await screen.findByRole('button', { name: 'src/a.ts' })
    await waitFor(() => expect(path).toBeTruthy())
    expect(screen.getByText('#1')).toBeTruthy()
    expect(screen.getByText('修改')).toBeTruthy()
    expect(screen.getByText('未跟踪')).toBeTruthy()
    expect(screen.getByText('删除')).toBeTruthy()
    fireEvent.click(path)
    expect(openPath).toHaveBeenCalledWith('C:\\proj\\src\\a.ts')
  })

  it('shows the empty state when no turns are recorded', async () => {
    stubFetch({ cwd: CWD, entries: [] })
    const props = {
      sessionId: 's1',
      useSession: (selector: (state: typeof sessionState) => unknown) => selector(sessionState),
      openPath: vi.fn(),
      t,
    } as unknown as TurnChangesViewProps
    render(<TurnChangesView {...props} />)
    await screen.findByText('还没有已完成的 AI 任务')
  })
})
