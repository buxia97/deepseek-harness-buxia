/**
 * Turn-changes wire contracts: the host record shapes and the composed
 * component props of the view tab and dock entries.
 */
import type {
  PropsLocale, PropsRuntime,
} from '@deepseek-ai/dsh-client-ui-slots'
// Type-only: pulls the 'conversation.view' / 'conversation.composer.dock'
// SlotMap rows and the session standard kit into this program.
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { NS } from './locales.ts'

/** One changed file (mirrors the host ChangedFile). */
export interface ChangedFile {
  /** cwd-relative path (forward slashes). */
  path: string
  /** 'A' | 'M' | 'D' or a raw git status pair. */
  status: string
}

/** One turn's change record (mirrors the host TurnChangeRecord). */
export interface TurnChangeRecord {
  turn: number
  files: readonly ChangedFile[]
  mode: 'git' | 'fs' | 'none'
  truncated: boolean
}

/** The /turn-changes route response for one session. */
export interface TurnChangesPayload {
  cwd: string | null
  entries: readonly TurnChangeRecord[]
}

/** A typed failure of the change surface. */
export class TurnChangesClientError extends Error {
  /**
   * @param code - stable wire code from the host route.
   * @param message - human-readable detail.
   */
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message)
    this.name = 'TurnChangesClientError'
  }
}

/** Business face injected into the turn-changes entries. */
export interface TurnChangesInjected {
  /** Open a cwd-relative path with the host OS default application. */
  openPath: (path: string) => void
}

/** Full props of the turn-changes view tab entry. */
export type TurnChangesViewProps =
  PropsRuntime<'conversation.view'>
  & TurnChangesInjected
  & PropsLocale<typeof NS>

/** Full props of the turn-changes dock entry. */
export type TurnChangesDockProps =
  PropsRuntime<'conversation.composer.dock'>
  & TurnChangesInjected
  & PropsLocale<typeof NS>
