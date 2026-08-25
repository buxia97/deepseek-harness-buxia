/**
 * Project-files view contracts: the injected business face and the composed
 * component props of the conversation view entry.
 */
import type {
  PropsLocale, PropsRuntime, PropsStore,
} from '@deepseek-ai/dsh-client-ui-slots'
// Type-only: pulls the 'conversation.view' SlotMap row and the session
// standard kit (useInput/inputActions) into this program.
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { NS } from './locales.ts'
import type { createProjectFilesStore } from './stores.ts'

/** One row of the wire listing (mirrors the host ProjectFileEntry). */
export interface ProjectFileEntry {
  name: string
  path: string
  kind: 'dir' | 'file' | 'other'
  size?: number
  hidden: boolean
}

/** One directory level plus containment facts (mirrors the host ProjectFileListing). */
export interface ProjectFileListing {
  path: string
  root: string
  entries: readonly ProjectFileEntry[]
  truncated: boolean
}

/** One file read (mirrors the host ProjectFileContent). */
export interface ProjectFileContent {
  path: string
  content: string
  truncated: boolean
  size: number
}

/** A typed failure of the browser file surface. */
export class ProjectFilesClientError extends Error {
  /**
   * @param code - stable wire code from the host route.
   * @param path - the offending path.
   * @param message - human-readable detail.
   */
  constructor(
    readonly code: string,
    readonly path: string | undefined,
    message: string,
  ) {
    super(message)
    this.name = 'ProjectFilesClientError'
  }
}

/** Selected line range in the preview (1-based, inclusive). */
export interface LineSelection {
  readonly start: number
  readonly end: number
}

/** Business face injected into the project-files view entry. */
export interface ProjectFilesViewInjected {
  /** Open a filesystem path with the host OS default application. */
  openPath: (path: string) => void
}

/** Full props of the project-files view entry. */
export type ProjectFilesViewProps =
  PropsRuntime<'conversation.view'>
  & PropsStore<ReturnType<typeof createProjectFilesStore>>
  & ProjectFilesViewInjected
  & PropsLocale<typeof NS>
