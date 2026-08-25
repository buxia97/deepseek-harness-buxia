/**
 * Project file explorer, browser half: contributes the「项目文件」conversation
 * view tab. Pure-consumer registration — all live data arrives through the
 * framework standard kit (useSession/useSessions/useWorkspaces/useInput/
 * inputActions) and the declared viewing store; the node half owns the file
 * surface and the injected openPath callback routes through ctx.workspaces.
 */
import type { Context } from '@deepseek-ai/cordis'
// Type-only: pulls the locale plugin's Context merge (ctx.locale).
import type {} from '@deepseek-ai/dsh-client-locale/client'
// Type-only: the 'conversation.view' SlotMap row (declared by the slot's
// owning package) must be in the program for the register call to type.
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { ProjectFilesViewInjected } from './contract.ts'
import { en, NS, zh } from './locales.ts'
import { createProjectFilesStore } from './stores.ts'
import { ProjectFilesView } from './ProjectFilesView.tsx'

/** Required services: the conversation slot, locale, and the workspaces action face. */
export const inject = ['slots', 'locale', 'workspaces']

/**
 * Client plugin body: register the project-files view tab. The registration
 * rides the slot service's declaration-injection, so plugin unload removes
 * the tab.
 * @param ctx - client root context.
 */
export function apply(ctx: Context): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'ui-project-files: dictionaries')
  // Registration-time text (the view tab label) reads through the bound
  // translate as a thunk, so it follows the active locale without
  // re-registration.
  const t = ctx.locale.bind(NS)
  ctx.slots.inject('conversation.view', () => ctx.slots.register({
    name: 'conversation.view',
    id: 'project-files',
    order: 20,
    label: () => t('view.files'),
    locale: NS,
    store: createProjectFilesStore,
    inject: (): ProjectFilesViewInjected => ({
      openPath: (path: string) => { void ctx.workspaces.openPath(path) },
    }),
  }, ProjectFilesView))
}
