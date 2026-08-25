/**
 * Package-owned invariant companion for `@deepseek-ai/dsh-auto-learn`.
 * @module @deepseek-ai/dsh-auto-learn/invariant
 */

/* jscpd:ignore-start */
import type { Context } from '@deepseek-ai/cordis'
import type { InvariantInstaller } from '@deepseek-ai/dsh-invariants'

const PACKAGE_NAME = '@deepseek-ai/dsh-auto-learn'

/** Cordis companion plugin name. */
export const name = 'auto-learn-invariant'
/** Service required before the companion can reserve package ownership. */
export const inject = ['invariants']

/**
 * No runtime invariant: the plugin is best-effort by design and contains every
 * failure at its own boundary (tracker, distillation, write), so there is no
 * independent event sequence or mutable data relation to guard.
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
