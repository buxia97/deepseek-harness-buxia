/**
 * Package-owned invariant companion for `@deepseek-ai/dsh-client-ui-project-files`.
 * @module @deepseek-ai/dsh-client-ui-project-files/invariant
 */

/* jscpd:ignore-start */
import type { Context } from '@deepseek-ai/cordis'
import type { InvariantInstaller } from '@deepseek-ai/dsh-invariants'

const PACKAGE_NAME = '@deepseek-ai/dsh-client-ui-project-files'

/** Cordis companion plugin name. */
export const name = 'client-ui-project-files-invariant'
/** Service required before the companion can reserve package ownership. */
export const inject = ['invariants']

/**
 * No runtime invariant: the node half owns only the read-only
 * `/project-files` webserver route (registration/disposal observed by the
 * webserver's duplicate-route contract), and the browser half is a pure view
 * registration over the conversation view ring.
 */
const install: InvariantInstaller = () => {}

/**
 * Register this package's invariant companion.
 * @param ctx - Cordis context carrying the invariant service.
 * @returns the installed registration's disposer after setup succeeds.
 */
export const apply = (ctx: Context): Promise<() => void> =>
  Promise.resolve(ctx.invariants.register(PACKAGE_NAME, install))
/* jscpd:ignore-end */
