import { describe, expect, it } from 'vitest'
import {
  ProblemTracker,
  isConfirmSignal,
  isProblemSignal,
  type LearnFeed,
  type LearnPolicy,
} from '../src/learn.ts'

const POLICY: LearnPolicy = {
  maxProblemLines: 4,
  maxAssistantLines: 4,
  maxFailures: 6,
  maxWindowSpan: 100,
  minIntervalMs: 0,
  maxPerSession: 4,
}

function feed(
  seq: number,
  patch: Partial<Omit<LearnFeed, 'seq' | 'time'>> = {},
): LearnFeed {
  return { seq, time: seq * 1000, ...patch }
}

describe('isProblemSignal / isConfirmSignal', () => {
  it('detects problem reports', () => {
    expect(isProblemSignal('页面报错了')).toBe(true)
    expect(isProblemSignal('出现一个 bug')).toBe(true)
    expect(isProblemSignal('error: cannot find module')).toBe(true)
    expect(isProblemSignal('帮忙加一个按钮')).toBe(false)
  })

  it('detects solution confirmations', () => {
    expect(isConfirmSignal('解决了，谢谢')).toBe(true)
    expect(isConfirmSignal('搞定了')).toBe(true)
    expect(isConfirmSignal('it works now')).toBe(true)
    expect(isConfirmSignal('再帮我看看这个')).toBe(false)
  })
})

describe('ProblemTracker', () => {
  it('opens a window on a problem report and learns after confirmation', () => {
    const tracker = new ProblemTracker(POLICY)
    expect(tracker.feed(feed(1, { userText: '页面报错了' }))).toBeNull()
    expect(tracker.isOpen()).toBe(true)
    tracker.feed(feed(2, {
      toolResult: { toolName: 'bash', error: { name: 'Error', code: 'EXIT_1' }, isError: true, summary: 'exit code 1' },
    }))
    tracker.feed(feed(3, { assistantText: '我修复了模板语法' }))
    const episode = tracker.feed(feed(4, { userText: '解决了，谢谢' }))
    expect(episode).not.toBeNull()
    expect(episode?.startSeq).toBe(1)
    expect(episode?.endSeq).toBe(4)
    expect(episode?.failures).toHaveLength(1)
    expect(episode?.failures[0]?.toolName).toBe('bash')
    expect(episode?.failures[0]?.code).toBe('EXIT_1')
    expect(episode?.assistantText).toContain('我修复了模板语法')
    expect(tracker.isOpen()).toBe(false)
  })

  it('opens a window on a failing tool result without a user report', () => {
    const tracker = new ProblemTracker(POLICY)
    tracker.feed(feed(1, {
      toolResult: { toolName: 'pwsh', error: { name: 'Error', code: 'EXIT_1' }, isError: true, summary: 'command failed' },
    }))
    expect(tracker.isOpen()).toBe(true)
    const episode = tracker.feed(feed(2, { userText: '好了' }))
    expect(episode).not.toBeNull()
    expect(episode?.failures[0]?.toolName).toBe('pwsh')
  })

  it('does not learn without any failure in the window', () => {
    const tracker = new ProblemTracker(POLICY)
    tracker.feed(feed(1, { userText: '页面报错了' }))
    expect(tracker.feed(feed(2, { userText: '解决了' }))).toBeNull()
  })

  it('expires a stale window by span', () => {
    const tracker = new ProblemTracker(POLICY)
    tracker.feed(feed(1, { userText: '页面报错了' }))
    tracker.feed(feed(150, { userText: '解决了' }))
    expect(tracker.feed(feed(151, { userText: '解决了' }))).toBeNull()
    expect(tracker.isOpen()).toBe(false)
  })

  it('respects maxPerSession', () => {
    const tracker = new ProblemTracker({ ...POLICY, maxPerSession: 1 })
    tracker.feed(feed(1, { userText: '问题A' }))
    tracker.feed(feed(2, { toolResult: { toolName: 'bash', isError: true, summary: 'fail' } }))
    expect(tracker.feed(feed(3, { userText: '解决了A' }))).not.toBeNull()
    tracker.feed(feed(4, { userText: '问题B' }))
    tracker.feed(feed(5, { toolResult: { toolName: 'bash', isError: true, summary: 'fail' } }))
    expect(tracker.feed(feed(6, { userText: '解决了B' }))).toBeNull()
  })

  it('respects minIntervalMs', () => {
    const tracker = new ProblemTracker({ ...POLICY, minIntervalMs: 5000 })
    tracker.feed(feed(1, { userText: '问题A' }))
    tracker.feed(feed(2, { toolResult: { toolName: 'bash', isError: true, summary: 'fail' } }))
    expect(tracker.feed(feed(3, { userText: '解决了A' }))).not.toBeNull()
    tracker.feed(feed(4, { userText: '问题B' }))
    tracker.feed(feed(5, { toolResult: { toolName: 'bash', isError: true, summary: 'fail' } }))
    // seq 6 is 3000ms after seq 3: inside the 5000ms interval.
    expect(tracker.feed(feed(6, { userText: '解决了B' }))).toBeNull()
  })

  it('records a successful retry as a solution signal', () => {
    const tracker = new ProblemTracker(POLICY)
    tracker.feed(feed(1, { userText: '部署失败' }))
    tracker.feed(feed(2, {
      toolResult: { toolName: 'bash', error: { name: 'Error', code: 'EXIT_1' }, isError: true, summary: 'exit 1' },
    }))
    tracker.feed(feed(3, { toolResult: { toolName: 'bash', isError: false, summary: 'ok' } }))
    const episode = tracker.feed(feed(4, { userText: '好了' }))
    expect(episode?.retrySuccesses).toContain('bash')
    expect(episode?.failures).toHaveLength(1)
  })

  it('bounds the retained lists', () => {
    const tracker = new ProblemTracker({ ...POLICY, maxFailures: 2 })
    tracker.feed(feed(1, { userText: '问题' }))
    for (let i = 2; i <= 5; i++) {
      tracker.feed(feed(i, { toolResult: { toolName: `tool-${i}`, isError: true, summary: `fail ${i}` } }))
    }
    const episode = tracker.feed(feed(6, { userText: '解决了' }))
    expect(episode?.failures).toHaveLength(2)
    expect(episode?.failures[0]?.toolName).toBe('tool-4')
    expect(episode?.failures[1]?.toolName).toBe('tool-5')
  })

  it('reset discards an open window', () => {
    const tracker = new ProblemTracker(POLICY)
    tracker.feed(feed(1, { userText: '页面报错了' }))
    expect(tracker.isOpen()).toBe(true)
    tracker.reset()
    expect(tracker.isOpen()).toBe(false)
  })
})
