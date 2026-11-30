/** Regression coverage for Sessions whose settled turn still has running subagents. */

import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  FakeSessionQuery,
  appendTurnEnd,
  appendTurnStart,
  bootService,
  disposeHarnesses,
  flushMicrotasks,
  messageText,
  notificationRecords,
  waitForCondition,
} from './harness.ts'
import { devLeadProjectionSchema } from '../src/fold.ts'

afterEach(async () => {
  await disposeHarnesses()
})

describe('subagent activity in Session views', () => {
  it('distinguishes a completed turn from completed work while a subagent is running', async () => {
    const listDescendants = vi.fn(async () => [{
      kind: 'child',
      id: 'session-reviewer',
      parentId: 'worker',
      depth: 1,
      activity: 'running',
      mode: 'continuable',
      label: 'Review the implementation',
      path: 'reviewer',
    }])
    const query = new FakeSessionQuery()
    const harness = await bootService({
      enabled: true,
      sessionIds: ['worker'],
      sessionQuery: query,
      seedSessions: (sessions) => {
        appendTurnStart(sessions.worker!, 1)
        appendTurnEnd(sessions.worker!, 1)
        query.seedRecord(sessions.worker!.header, sessions.worker!.snapshotEvents())
      },
      beforeServicePlugin: (ctx) => {
        ctx.provide('subagents' as never, { listDescendants } as never)
      },
    })

    const controller = new AbortController()
    const view = await harness.service.getSession(harness.lead.agent, 'worker', controller.signal)

    expect(view).toMatchObject({
      running: false,
      lastTurn: 1,
      lastTransition: 'completed',
      subagents: { running: 1, total: 1, names: ['reviewer'] },
    })
    expect(listDescendants).toHaveBeenCalledWith('worker', controller.signal)
    expect(listDescendants).toHaveBeenCalledTimes(1)
  })

  it('reports a successfully observed empty tree as explicit zeroes', async () => {
    const harness = await bootService({
      enabled: true,
      sessionIds: ['worker'],
      beforeServicePlugin: (ctx) => {
        ctx.provide('subagents' as never, { listDescendants: async () => [] } as never)
      },
    })

    const view = await harness.service.getSession(harness.lead.agent, 'worker')

    expect(view.subagents).toEqual({ running: 0, total: 0 })
  })

  it('omits unknown activity when the runtime is absent or its read fails', async () => {
    const missing = await bootService({ enabled: true, sessionIds: ['missing-runtime'] })
    await expect(missing.service.getSession(missing.lead.agent, 'missing-runtime')).resolves.toMatchObject({
      sessionId: 'missing-runtime',
      running: false,
    })
    expect((await missing.service.getSession(missing.lead.agent, 'missing-runtime')).subagents).toBeUndefined()

    const failed = await bootService({
      enabled: true,
      sessionIds: ['failed-runtime'],
      beforeServicePlugin: (ctx) => {
        ctx.provide('subagents' as never, {
          listDescendants: async () => { throw new Error('catalog unavailable') },
        } as never)
      },
    })
    await expect(failed.service.getSession(failed.lead.agent, 'failed-runtime')).resolves.toMatchObject({
      sessionId: 'failed-runtime',
      running: false,
    })
    expect((await failed.service.getSession(failed.lead.agent, 'failed-runtime')).subagents).toBeUndefined()
  })

  it('counts all children but bounds the running names to five', async () => {
    const entries = [
      ...Array.from({ length: 6 }, (_, index) => ({
        kind: 'child',
        id: `child-${String(index)}`,
        activity: 'running',
        path: `worker/child-${String(index)}`,
      })),
      { kind: 'child', id: 'inactive-child', activity: 'inactive', path: 'worker/inactive' },
      { kind: 'diagnostic', id: 'broken-child', reason: 'unavailable' },
    ]
    const harness = await bootService({
      enabled: true,
      sessionIds: ['worker'],
      beforeServicePlugin: (ctx) => {
        ctx.provide('subagents' as never, { listDescendants: async () => entries } as never)
      },
    })

    const view = await harness.service.getSession(harness.lead.agent, 'worker')

    expect(view.subagents).toEqual({
      running: 6,
      total: 7,
      names: Array.from({ length: 5 }, (_, index) => `worker/child-${String(index)}`),
    })
  })

  it('does not query descendants for any row in a 100-Session listing', async () => {
    const listDescendants = vi.fn(async () => [])
    const sessionIds = Array.from({ length: 100 }, (_, index) => `worker-${String(index).padStart(3, '0')}`)
    const harness = await bootService({
      enabled: true,
      sessionIds,
      config: { maxListedSessions: 200 },
      beforeServicePlugin: (ctx) => {
        ctx.provide('subagents' as never, { listDescendants } as never)
      },
    })

    const views = await harness.service.listSessions(harness.lead.agent, { limit: 100 })

    expect(views).toHaveLength(100)
    expect(listDescendants).not.toHaveBeenCalled()
    expect(views.every(view => view.subagents === undefined)).toBe(true)
  })
})

describe('subagent activity in turn-end notifications', () => {
  it('annotates a completed turn that can still wake itself from running descendants', async () => {
    const listDescendants = vi.fn(async () => [
      { kind: 'child', id: 'child-a', activity: 'running', path: 'worker/a' },
      { kind: 'child', id: 'child-b', activity: 'running', path: 'worker/b' },
      { kind: 'child', id: 'child-c', activity: 'inactive', path: 'worker/c' },
    ])
    const harness = await bootService({
      enabled: true,
      sessionIds: ['worker'],
      watched: ['worker'],
      config: { notificationBatchMs: 0 },
      beforeServicePlugin: (ctx) => {
        ctx.provide('subagents' as never, { listDescendants } as never)
      },
    })

    appendTurnEnd(harness.sessions.worker!, 1)
    await waitForCondition(() => notificationRecords(harness.leadSession).length === 1, 'turn-end notification')
    await flushMicrotasks()

    expect(notificationRecords(harness.leadSession)[0]).toMatchObject({
      transition: 'completed',
      turn: 1,
      subagentsRunning: 2,
    })
    expect(harness.service.notifications(harness.lead.agent)[0]?.subagentsRunning).toBe(2)
    expect(harness.service.view(harness.lead.agent).notifications[0]?.subagentsRunning).toBe(2)
    expect(devLeadProjectionSchema.parse(harness.service.view(harness.lead.agent)).notifications[0]?.subagentsRunning).toBe(2)
    expect(messageText(harness.lead.followups[0]!)).toContain(
      'turn 1 completed (2 subagents still running; it will wake itself)',
    )
  })

  it('keeps the ordinary notification when descendant discovery fails', async () => {
    const harness = await bootService({
      enabled: true,
      sessionIds: ['worker'],
      watched: ['worker'],
      config: { notificationBatchMs: 0 },
      beforeServicePlugin: (ctx) => {
        ctx.provide('subagents' as never, {
          listDescendants: async () => { throw new Error('catalog unavailable') },
        } as never)
      },
    })

    appendTurnEnd(harness.sessions.worker!, 1)
    await waitForCondition(() => notificationRecords(harness.leadSession).length === 1, 'degraded notification')
    await flushMicrotasks()

    const notification = harness.service.notifications(harness.lead.agent)[0]
    expect(notification).toMatchObject({ transition: 'completed', turn: 1 })
    expect(notification?.subagentsRunning).toBeUndefined()
    expect(messageText(harness.lead.followups[0]!)).toContain('turn 1 completed')
    expect(messageText(harness.lead.followups[0]!)).not.toContain('still running')
  })
})
