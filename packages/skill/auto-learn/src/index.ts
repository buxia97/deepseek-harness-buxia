/**
 * Automatic bug-solving skill learning for the DeepSeek Harness.
 *
 * Listens to the session firehose, tracks per-session problem windows
 * (`ProblemTracker`), and when a solved problem episode closes, distills it
 * into a user-level skill through an auxiliary LLM call and persists it to
 * `<dshHome>/skills/<name>/SKILL.md`. The local skill provider watches that
 * root, so every future session in every project automatically sees the new
 * skill in its catalog and can invoke it — the harness's own learning loop.
 *
 * The plugin is best-effort by design: observation, distillation, and write
 * failures are contained and logged, never surfaced to the session, and
 * never affect the agent loop.
 *
 * @module @deepseek-ai/dsh-auto-learn
 */

import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type { Session, SessionEvent } from '@deepseek-ai/dsh-session'
import { deriveEventMessage } from '@deepseek-ai/dsh-session/surface'
import { dshHomePath } from '@deepseek-ai/dsh-home-paths'
import type { CallId, Message, ToolResultMessage } from '@deepseek-ai/dsh-llm'
import {
  ProblemTracker,
  type LearnEpisode,
  type LearnFeed,
  type LearnPolicy,
} from './learn.ts'
import {
  distillSkill,
  resolveDistillConfig,
  type AutoLearnModelRoute,
  type AutoLearnRequestEventData,
  type DistillConfig,
  type SkillDraft,
} from './distill.ts'
import {
  userSkillsRoot,
  writeLearnedSkill,
  type WriteOutcome,
} from './write.ts'

export type * from './learn.ts'
export type * from './distill.ts'
export type * from './write.ts'

/** Auto-learn plugin configuration. */
export interface Config {
  /** Whether learning is enabled at all. */
  readonly enabled?: boolean
  /** Maximum user problem lines retained per window. */
  readonly maxProblemLines?: number
  /** Maximum assistant text lines retained per window. */
  readonly maxAssistantLines?: number
  /** Maximum tool failures retained per window. */
  readonly maxFailures?: number
  /** Maximum events (seq distance) a window may span before expiring. */
  readonly maxWindowSpan?: number
  /** Minimum wall-clock gap between two learned episodes per session. */
  readonly minIntervalMs?: number
  /** Maximum episodes learned per session. */
  readonly maxPerSession?: number
  /** Maximum UTF-8 bytes in the final distillation prompt. */
  readonly maxInputBytes?: number
  /** Auxiliary generation output-token cap. */
  readonly maxOutputTokens?: number
  /** End-to-end distillation deadline in milliseconds. */
  readonly timeoutMs?: number
  /** Optional explicit provider route for distillation; paired with `model`. */
  readonly provider?: string
  /** Optional explicit model id for distillation; paired with `provider`. */
  readonly model?: string
  /** Explicit user skills root; defaults to `<dshHome>/skills`. */
  readonly skillsRoot?: string
}

export const Config: z<Config> = z.object({
  enabled: z.boolean().default(true),
  maxProblemLines: z.number().step(1).min(1).default(6),
  maxAssistantLines: z.number().step(1).min(1).default(8),
  maxFailures: z.number().step(1).min(1).default(10),
  maxWindowSpan: z.number().step(1).min(1).default(200),
  minIntervalMs: z.number().step(1).min(1).default(10 * 60 * 1000),
  maxPerSession: z.number().step(1).min(1).default(4),
  maxInputBytes: z.number().step(1).min(1).default(8000),
  maxOutputTokens: z.number().step(1).min(1).default(1200),
  timeoutMs: z.number().step(1).min(1).default(60 * 1000),
  provider: z.string(),
  model: z.string(),
  skillsRoot: z.string(),
})

export const name = 'auto-learn'
export const inject = ['sessions', 'llm']

/** Extract bounded text lines from a message's text blocks. */
function messageText(message: Message | null): string | undefined {
  if (message === null) return undefined
  const text = message.content
    .filter((block): block is Extract<(typeof message.content)[number], { type: 'text' }> => block.type === 'text')
    .map(block => block.text)
    .join('\n')
  return text.length > 0 ? text : undefined
}

/** Extract a bounded tool-result summary from a tool result message. */
function toolResultSummary(message: ToolResultMessage): string {
  const text = message.content[0]?.content ?? []
  const joined = text
    .filter((block): block is Extract<(typeof text)[number], { type: 'text' }> => block.type === 'text')
    .map(block => block.text)
    .join(' ')
  const collapsed = joined.replace(/\s+/g, ' ').trim()
  return collapsed.length > 200 ? `${collapsed.slice(0, 197)}…` : collapsed
}

/** Per-session observation state: tracker plus the callId→toolName map. */
interface SessionObservation {
  readonly tracker: ProblemTracker
  /** Resolves a tool result's callId to its invocation name. */
  readonly toolNames: Map<CallId, string>
}

/** Project one session event into the tracker feed shape. */
function feedFromEvent(event: SessionEvent, toolNames: Map<CallId, string>): LearnFeed {
  switch (event.type) {
    case 'user/message': {
      const message = deriveEventMessage(event)
      if (message?.role !== 'user' || message.source.kind !== 'user') {
        return { seq: event.seq, time: event.time }
      }
      const userText = messageText(message)
      return {
        seq: event.seq,
        time: event.time,
        ...userText !== undefined ? { userText } : {},
      }
    }
    case 'assistant/message': {
      const message = deriveEventMessage(event)
      const assistantText = messageText(message)
      return {
        seq: event.seq,
        time: event.time,
        ...assistantText !== undefined ? { assistantText } : {},
      }
    }
    case 'tool/call': {
      toolNames.set(event.data.callId, event.data.name)
      return { seq: event.seq, time: event.time }
    }
    case 'tool/result': {
      const message = deriveEventMessage(event)
      if (message === null || message.role !== 'user' || message.source.kind !== 'tool') {
        return { seq: event.seq, time: event.time }
      }
      const toolMessage = message as ToolResultMessage
      const summary = toolResultSummary(toolMessage)
      const isError = toolMessage.content[0]?.isError === true || event.data.error !== undefined
      const toolName = toolNames.get(toolMessage.source.callId) ?? 'tool'
      return {
        seq: event.seq,
        time: event.time,
        toolResult: {
          toolName,
          ...event.data.error !== undefined ? { error: event.data.error } : {},
          isError,
          summary: summary.length > 0 ? summary : (isError ? 'tool failed' : 'tool succeeded'),
        },
      }
    }
    default:
      return { seq: event.seq, time: event.time }
  }
}

/** Resolve the distillation route from config overrides or the session header. */
function resolveRoute(
  distill: DistillConfig,
  session: Session,
): AutoLearnModelRoute | undefined {
  if (distill.provider !== undefined && distill.model !== undefined) {
    return { provider: distill.provider, model: distill.model }
  }
  const header = session.requestHeader()
  if (header === undefined) return undefined
  return { provider: header.config.provider, model: header.config.model }
}

/**
 * Apply the auto-learn plugin: install per-session trackers and the event
 * subscription.
 * @param ctx - context exposing sessions and the LLM service.
 * @param config - deployment policy.
 */
export function apply(ctx: Context, config: Config): void {
  const resolved = {
    enabled: config.enabled ?? true,
    maxProblemLines: config.maxProblemLines ?? 6,
    maxAssistantLines: config.maxAssistantLines ?? 8,
    maxFailures: config.maxFailures ?? 10,
    maxWindowSpan: config.maxWindowSpan ?? 200,
    minIntervalMs: config.minIntervalMs ?? 10 * 60 * 1000,
    maxPerSession: config.maxPerSession ?? 4,
    maxInputBytes: config.maxInputBytes ?? 8000,
    maxOutputTokens: config.maxOutputTokens ?? 1200,
    timeoutMs: config.timeoutMs ?? 60 * 1000,
    provider: config.provider,
    model: config.model,
    skillsRoot: config.skillsRoot ?? userSkillsRoot(dshHomePath()),
  }
  if (!resolved.enabled) return

  const distill: DistillConfig = resolveDistillConfig({
    maxInputBytes: resolved.maxInputBytes,
    maxOutputTokens: resolved.maxOutputTokens,
    timeoutMs: resolved.timeoutMs,
    ...resolved.provider !== undefined && resolved.model !== undefined
      ? { provider: resolved.provider, model: resolved.model }
      : {},
  })
  const policy: LearnPolicy = {
    maxProblemLines: resolved.maxProblemLines,
    maxAssistantLines: resolved.maxAssistantLines,
    maxFailures: resolved.maxFailures,
    maxWindowSpan: resolved.maxWindowSpan,
    minIntervalMs: resolved.minIntervalMs,
    maxPerSession: resolved.maxPerSession,
  }

  const observations = new WeakMap<Session, SessionObservation>()
  const tails = new WeakMap<Session, Promise<void>>()

  ctx.on('session/event', (session, event) => {
    let observation = observations.get(session)
    if (observation === undefined) {
      observation = { tracker: new ProblemTracker(policy), toolNames: new Map() }
      observations.set(session, observation)
    }
    const episode = observation.tracker.feed(feedFromEvent(event, observation.toolNames))
    if (episode === null) return
    const previous = tails.get(session) ?? Promise.resolve()
    const tail = previous.then(() => learn(ctx, distill, resolved.skillsRoot, session, episode))
      .catch((error: unknown) => {
        ctx.logger.warn(`auto-learn: distillation failed: ${String(error)}`)
      })
    tails.set(session, tail)
  })

  ctx.on('session/disposed', (session) => {
    observations.delete(session)
    tails.delete(session)
  })
}

/** Distill and persist one episode; throws on failure for the tail chain. */
async function learn(
  ctx: Context,
  distill: DistillConfig,
  skillsRoot: string,
  session: Session,
  episode: LearnEpisode,
): Promise<void> {
  const route = resolveRoute(distill, session)
  if (route === undefined) {
    ctx.logger.debug('auto-learn: no model route available; skipping distillation')
    return
  }
  const draft: SkillDraft = await distillSkill(ctx, distill, route, episode, (data: AutoLearnRequestEventData) => {
    session.append('session/auto-learn-request', data)
  }, new AbortController().signal)
  const outcome: WriteOutcome = await writeLearnedSkill(draft, skillsRoot)
  switch (outcome.kind) {
    case 'written':
      ctx.logger.info(`auto-learn: wrote skill ${draft.name} to ${outcome.path}`)
      break
    case 'exists':
      ctx.logger.info(`auto-learn: skill ${draft.name} already exists; skipping`)
      break
    case 'invalid':
      ctx.logger.warn(`auto-learn: distilled skill rejected: ${outcome.reason}`)
      break
  }
}
