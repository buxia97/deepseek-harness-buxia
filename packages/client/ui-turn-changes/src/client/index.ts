/**
 * Turn-changes plugin, browser half: contributes the「本次改动」conversation
 * view tab and a composer-dock readout over the host's per-turn change
 * records. Pure-consumer registration — session facts arrive through the
 * framework standard kit; the injected openPath routes through ctx.workspaces.
 */
import type { Context } from '@deepseek-ai/cordis'
// Type-only: pulls the locale plugin's Context merge (ctx.locale).
import type {} from '@deepseek-ai/dsh-client-locale/client'
// Type-only: the 'conversation.view' and 'conversation.composer.dock'
// SlotMap rows (declared by ui-conversation) must be in the program for the
// register calls to type.
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { TurnChangesInjected } from './contract.ts'
import { en, NS, zh } from './locales.ts'
import { TurnChangesDock } from './TurnChangesDock.tsx'
import { TurnChangesView } from './TurnChangesView.tsx'

/** Required services: the conversation slot, locale, and the workspaces action face. */
export const inject = ['slots', 'locale', 'workspaces']

/** The injected business face both registrations share. */
function injected(ctx: Context): TurnChangesInjected {
  return {
    openPath: (path: string) => { void ctx.workspaces.openPath(path) },
  }
}

/**
 * Client plugin body: register the turn-changes view tab and dock row.
 * @param ctx - client root context.
 */
export function apply(ctx: Context): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'ui-turn-changes: dictionaries')
  const t = ctx.locale.bind(NS)
  const face = injected(ctx)
  ctx.slots.inject('conversation.view', () => ctx.slots.register({
    name: 'conversation.view',
    id: 'turn-changes',
    order: 30,
    label: () => t('view.changes'),
    locale: NS,
    inject: (): TurnChangesInjected => face,
  }, TurnChangesView))
  ctx.slots.inject('conversation.composer.dock', () => ctx.slots.register({
    name: 'conversation.composer.dock',
    id: 'turn-changes',
    locale: NS,
    inject: (): TurnChangesInjected => face,
  }, TurnChangesDock))
}
