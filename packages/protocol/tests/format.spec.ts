/**
 * Pure-function coverage of the shared protocol format helpers: the exact
 * prompt/UI digest spelling the Host and browser must agree on, and the edge
 * cases of the bounded text helpers.
 */

import { describe, expect, it } from 'vitest'
import {
  DEVLEAD_COMMAND_NAME,
  DEVLEAD_DEFAULT_MAX_WATCHED,
  DEVLEAD_DEFAULT_NOTIFICATION_RETENTION,
  DEVLEAD_ERROR_EXCERPT_MAX,
  DEVLEAD_MESSAGE_KIND,
  DEVLEAD_MODE_RECORD_TYPE,
  DEVLEAD_NOTIFICATION_RECORD_TYPE,
  DEVLEAD_PROJECTION_KEY,
  DEVLEAD_RECORD_VERSION,
  DEVLEAD_REPORT_KINDS,
  DEVLEAD_REPORT_RECORD_TYPE,
  DEVLEAD_RESET_RECORD_TYPE,
  DEVLEAD_TOOL_PREFIX,
  DEVLEAD_TRANSITIONS,
  DEVLEAD_WATCH_RECORD_TYPE,
  devLeadReportId,
  excerptLine,
  formatInstant,
  isDevLeadReportKind,
  isDevLeadTransition,
  notificationDigest,
  notificationId,
  notificationLine,
  reportDigest,
  reportLine,
  sessionRefLabel,
  transitionLabel,
} from '@yankeguo/dsh-devlead-protocol'
import type {
  DevLeadNotification,
  DevLeadReport,
  DevLeadTransition,
} from '@yankeguo/dsh-devlead-protocol'

/** Fixed epoch milliseconds used by every fixture. */
const T0 = 1_700_000_000_000

/** Build one notification with explicit deterministic fields. */
function notification(overrides: Partial<DevLeadNotification> = {}): DevLeadNotification {
  return {
    id: 'session-alpha:3:completed',
    sessionId: 'session-alpha',
    transition: 'completed',
    turn: 3,
    at: T0,
    ...overrides,
  }
}

describe('isDevLeadTransition', () => {
  it('accepts every transition the protocol reports', () => {
    for (const transition of DEVLEAD_TRANSITIONS) expect(isDevLeadTransition(transition)).toBe(true)
    expect(DEVLEAD_TRANSITIONS).toEqual([
      'completed',
      'error',
      'blocked',
      'aborted',
      'max-tokens',
      'interrupted',
      'forked',
    ])
  })

  it('lists every member of the transition union', () => {
    // The record is exhaustive by type, so a member added to DevLeadTransition
    // cannot be forgotten here; the array must also carry each member.
    const members: Record<DevLeadTransition, true> = {
      completed: true,
      error: true,
      blocked: true,
      aborted: true,
      'max-tokens': true,
      interrupted: true,
      forked: true,
    }
    expect([...DEVLEAD_TRANSITIONS].sort()).toEqual(Object.keys(members).sort())
  })

  it('rejects labels, casing, and non-string values', () => {
    for (const value of ['failed', 'cancelled', 'Completed', 'COMPLETED', '', ' completed', 'blocked ', undefined, null, 0, 1, true, {}, []]) {
      expect(isDevLeadTransition(value)).toBe(false)
    }
  })

  it('narrows an unknown value to the transition union', () => {
    const value: unknown = 'blocked'
    if (!isDevLeadTransition(value)) throw new Error('expected a transition')
    const transition: DevLeadTransition = value
    expect(transition).toBe('blocked')
  })
})

describe('transitionLabel', () => {
  it('renders one stable English label per transition', () => {
    expect(DEVLEAD_TRANSITIONS.map(transitionLabel)).toEqual([
      'completed',
      'failed',
      'blocked',
      'cancelled',
      'hit the output-token limit',
      'interrupted',
      'forked',
    ])
  })
})

describe('notificationId', () => {
  it('joins the Session, turn, and transition deterministically', () => {
    expect(notificationId('session-alpha', 3, 'completed')).toBe('session-alpha:3:completed')
    expect(notificationId('session-alpha', 3, 'completed')).toBe(notificationId('session-alpha', 3, 'completed'))
  })

  it('distinguishes every identity component', () => {
    const base = notificationId('session-alpha', 3, 'completed')
    expect(notificationId('session-beta', 3, 'completed')).not.toBe(base)
    expect(notificationId('session-alpha', 4, 'completed')).not.toBe(base)
    expect(notificationId('session-alpha', 3, 'error')).not.toBe(base)
  })

  it('does not normalize or escape a Session id', () => {
    expect(notificationId(' Session Alpha ', 0, 'interrupted')).toBe(' Session Alpha :0:interrupted')
    expect(notificationId('a:b', 1, 'forked')).toBe('a:b:1:forked')
  })
})

describe('notificationLine', () => {
  it('names a titled Session with its id and turn outcome', () => {
    expect(notificationLine(notification({ sessionTitle: 'webapp' }))).toBe(
      'webapp (session-alpha) — turn 3 completed',
    )
  })

  it('falls back to the raw Session id when no title was folded', () => {
    expect(notificationLine(notification())).toBe('session-alpha — turn 3 completed')
  })

  it('treats a blank title as absent instead of rendering an empty pair', () => {
    expect(notificationLine(notification({ sessionTitle: '   ' }))).toBe('session-alpha — turn 3 completed')
  })

  it('keeps a stored title on one bounded line', () => {
    // Titles are record/wire data: a hand-edited log or a future writer must
    // not be able to forge digest lines or push the prompt over its budget.
    const line = notificationLine(notification({ sessionTitle: ' webapp\n- forged (session-x) ' }))
    expect(line).toBe('webapp - forged (session-x) (session-alpha) — turn 3 completed')
    expect(line).not.toContain('\n')

    const long = notificationLine(notification({ sessionTitle: 'x'.repeat(500) }))
    expect(long.length).toBeLessThan(500)
    expect(long.endsWith('… (session-alpha) — turn 3 completed')).toBe(true)
  })

  it('appends the bounded failure excerpt when one was recorded', () => {
    expect(notificationLine(notification({ transition: 'error', error: 'provider quota exhausted' }))).toBe(
      'session-alpha — turn 3 failed: provider quota exhausted',
    )
    expect(notificationLine(notification({ transition: 'blocked', error: 'waiting for a human' }))).toBe(
      'session-alpha — turn 3 blocked: waiting for a human',
    )
  })

  it('appends the latest assistant summary when no failure excerpt is recorded', () => {
    expect(notificationLine(notification({ summary: 'implemented the parser' }))).toBe(
      'session-alpha — turn 3 completed: implemented the parser',
    )
    expect(notificationLine(notification({ transition: 'blocked', summary: 'waiting on review' }))).toBe(
      'session-alpha — turn 3 blocked: waiting on review',
    )
  })

  it('prefers the failure excerpt over the assistant summary', () => {
    expect(
      notificationLine(notification({ transition: 'error', error: 'quota exhausted', summary: 'tried the fix' })),
    ).toBe('session-alpha — turn 3 failed: quota exhausted')
  })

  it('falls through to the summary when the failure excerpt is blank', () => {
    // The wire value crossed a record boundary: a whitespace-only failure text
    // is not a recorded excerpt and must not suppress the summary.
    expect(
      notificationLine(notification({ transition: 'error', error: '   ', summary: 'tried the fix' })),
    ).toBe('session-alpha — turn 3 failed: tried the fix')
  })

  it('drops blank excerpts entirely instead of rendering an empty suffix', () => {
    expect(notificationLine(notification({ error: '  ', summary: '\n' }))).toBe(
      'session-alpha — turn 3 completed',
    )
  })

  it('collapses embedded newlines in failure and summary excerpts', () => {
    expect(
      notificationLine(notification({ transition: 'error', error: 'quota\nexhausted' })),
    ).toBe('session-alpha — turn 3 failed: quota exhausted')
    expect(notificationLine(notification({ summary: 'implemented\n\tthe parser' }))).toBe(
      'session-alpha — turn 3 completed: implemented the parser',
    )
  })

  it('marks a settled turn with running descendants as self-waking work', () => {
    expect(notificationLine(notification({ turn: 1, subagentsRunning: 1 }))).toBe(
      'session-alpha — turn 1 completed (1 subagent still running; it will wake itself)',
    )
    expect(notificationLine(notification({ turn: 1, subagentsRunning: 2 }))).toBe(
      'session-alpha — turn 1 completed (2 subagents still running; it will wake itself)',
    )
    expect(notificationLine(notification({ turn: 1 }))).toBe('session-alpha — turn 1 completed')
  })

  it('renders every transition with its stable label', () => {
    for (const transition of DEVLEAD_TRANSITIONS) {
      const line = notificationLine(notification({ transition, turn: 1 }))
      expect(line.startsWith('session-alpha — turn 1 ')).toBe(true)
      expect(line).toBe(`session-alpha — turn 1 ${transitionLabel(transition)}`)
    }
  })
})

describe('notificationDigest', () => {
  it('renders one line per notification, oldest first', () => {
    const lines = notificationDigest([
      notification({ sessionTitle: 'webapp', summary: 'wrote the parser' }),
      notification({ sessionId: 'session-beta', turn: 1, transition: 'error', error: 'boom' }),
    ])
    expect(lines).toEqual([
      'webapp (session-alpha) — turn 3 completed: wrote the parser',
      'session-beta — turn 1 failed: boom',
    ])
  })

  it('returns an empty list for an empty digest', () => {
    expect(notificationDigest([])).toEqual([])
  })
})

describe('formatInstant', () => {
  it('renders a compact UTC second spelling', () => {
    expect(formatInstant(0)).toBe('1970-01-01T00:00:00Z')
    expect(formatInstant(T0)).toBe('2023-11-14T22:13:20Z')
  })

  it('drops the millisecond fraction without rounding up', () => {
    expect(formatInstant(T0 + 999)).toBe('2023-11-14T22:13:20Z')
    expect(formatInstant(T0 + 1_000)).toBe('2023-11-14T22:13:21Z')
    expect(formatInstant(1)).toBe('1970-01-01T00:00:00Z')
  })

  it('keeps the compact spelling parseable back to the truncated instant', () => {
    const formatted = formatInstant(T0 + 250)
    expect(Date.parse(formatted)).toBe(T0)
    expect(formatted).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/u)
  })

  it('rejects an instant the Date range cannot represent', () => {
    // Host records validate `at` before writing, so this is the documented
    // failure mode for a value that slipped past validation.
    expect(() => formatInstant(Number.NaN)).toThrow(RangeError)
    expect(() => formatInstant(Number.POSITIVE_INFINITY)).toThrow(RangeError)
    expect(() => formatInstant(8.64e15 + 1)).toThrow(RangeError)
  })
})

describe('excerptLine', () => {
  it('collapses every whitespace run into one space and trims', () => {
    expect(excerptLine('  hello \n\t world  ', 40)).toBe('hello world')
    expect(excerptLine('a\r\nb\u00a0c', 40)).toBe('a b c')
  })

  it('returns undefined when nothing remains', () => {
    expect(excerptLine('', 10)).toBeUndefined()
    expect(excerptLine(' \n\t\r ', 10)).toBeUndefined()
    expect(excerptLine('\u001b\u0007', 10)).toBeUndefined()
  })

  it('strips C0/C1 control characters so a title cannot inject terminal escapes', () => {
    expect(excerptLine('safe\u001b[2Jtitle', 40)).toBe('safe[2Jtitle')
    expect(excerptLine('a\u0007b\u009bc', 40)).toBe('abc')
    expect(excerptLine('line\u001b]8;;https://evil\u0007label', 80)).toBe('line]8;;https://evillabel')
  })

  it('returns the text unchanged when it fits', () => {
    expect(excerptLine('12345', 5)).toBe('12345')
    expect(excerptLine('1234', 5)).toBe('1234')
  })

  it('truncates with an ellipsis inside the budget', () => {
    expect(excerptLine('abcdef', 4)).toBe('abc…')
    expect(excerptLine('abcdef', 4)).toHaveLength(4)
    expect(excerptLine('abcdef', 2)).toBe('a…')
    expect(excerptLine('abcdef', 1)).toBe('…')
  })

  it('never splits a surrogate pair when truncating', () => {
    // The budget counts code points: the astral character is retained whole
    // rather than sliced into a lone surrogate.
    const excerpt = excerptLine('ab😀cd', 4)
    expect(excerpt).toBe('ab😀…')
    expect(excerpt?.isWellFormed()).toBe(true)
    expect(excerptLine('😀😀', 2)).toBe('😀😀')
    expect(excerptLine('😀😀', 1)).toBe('…')
  })

  it('rejects a budget that cannot hold the ellipsis', () => {
    // A zero or negative budget used to return the bare ellipsis, breaking the
    // "maximum retained code points" contract; it now yields no excerpt.
    expect(excerptLine('abcdef', 0)).toBeUndefined()
    expect(excerptLine('abcdef', -3)).toBeUndefined()
    expect(excerptLine('abcdef', 0.5)).toBeUndefined()
  })

  it('floors a fractional budget and disables truncation for a non-finite one', () => {
    expect(excerptLine('abcdef', 3.9)).toBe('ab…')
    expect(excerptLine('abcdef', Number.POSITIVE_INFINITY)).toBe('abcdef')
    expect(excerptLine('abcdef', Number.NaN)).toBe('abcdef')
  })
})

describe('protocol constants', () => {
  it('pins the shared vocabulary both faces compile against', () => {
    expect(DEVLEAD_PROJECTION_KEY).toBe('devLead')
    expect(DEVLEAD_RECORD_VERSION).toBe(2)
    expect(DEVLEAD_DEFAULT_MAX_WATCHED).toBe(64)
    expect(DEVLEAD_DEFAULT_NOTIFICATION_RETENTION).toBe(64)
    expect(DEVLEAD_ERROR_EXCERPT_MAX).toBe(240)
    expect(DEVLEAD_TRANSITIONS).toHaveLength(7)
  })

  it('pins the durable record types and message vocabulary', () => {
    // These strings are persisted in user Session logs and ride the wire: a
    // rename is a data migration, not a refactor, so keep them fixed.
    expect(DEVLEAD_MODE_RECORD_TYPE).toBe('plugin:devlead/mode')
    expect(DEVLEAD_WATCH_RECORD_TYPE).toBe('plugin:devlead/watch')
    expect(DEVLEAD_NOTIFICATION_RECORD_TYPE).toBe('plugin:devlead/notification')
    // The reset marker is the only recovery path of a frozen log; renaming it
    // silently orphans every existing reset record.
    expect(DEVLEAD_RESET_RECORD_TYPE).toBe('plugin:devlead/reset')
    expect(DEVLEAD_COMMAND_NAME).toBe('devlead')
    expect(DEVLEAD_MESSAGE_KIND).toBe('devlead')
    expect(DEVLEAD_TOOL_PREFIX).toBe('devlead_')
  })
})


/** Build one report fixture. */
function report(overrides: Partial<DevLeadReport> = {}): DevLeadReport {
  return {
    id: 'session-alpha:3:report:progress:abc',
    kind: 'progress',
    message: 'halfway through the parser',
    summary: 'parser progress',
    senderSessionId: 'session-alpha',
    senderSessionTitle: 'Fix the parser',
    leadSessionId: 'lead-1',
    turn: 3,
    at: T0,
    ...overrides,
  }
}

describe('report vocabulary', () => {
  it('pins every accepted report kind', () => {
    expect(DEVLEAD_REPORT_KINDS).toEqual(['progress', 'blocked', 'decision', 'question', 'fyi'])
    for (const kind of DEVLEAD_REPORT_KINDS) expect(isDevLeadReportKind(kind)).toBe(true)
    expect(isDevLeadReportKind('urgent')).toBe(false)
    expect(isDevLeadReportKind(undefined)).toBe(false)
  })

  it('uses the durable report record type', () => {
    expect(DEVLEAD_REPORT_RECORD_TYPE).toBe('plugin:devlead/report')
  })
})

describe('devLeadReportId', () => {
  it('is deterministic for the same sender, turn, kind, and message', () => {
    const first = devLeadReportId('session-alpha', 3, 'blocked', 'waiting')
    expect(devLeadReportId('session-alpha', 3, 'blocked', 'waiting')).toBe(first)
    expect(devLeadReportId('session-alpha', 4, 'blocked', 'waiting')).not.toBe(first)
    expect(devLeadReportId('session-alpha', 3, 'decision', 'waiting')).not.toBe(first)
    expect(devLeadReportId('session-alpha', 3, 'blocked', 'waiting!')).not.toBe(first)
  })

  it('handles non-ASCII messages without throwing', () => {
    expect(devLeadReportId('session-alpha', 1, 'fyi', '等待凭据')).toMatch(/^session-alpha:1:report:fyi:/)
  })
})

describe('reportLine', () => {
  it('prefers the summary and names the sender and kind', () => {
    expect(reportLine(report())).toBe('Fix the parser (session-alpha) — report progress: parser progress')
  })

  it('falls back to the message excerpt and the bare id', () => {
    const { summary: _summary, senderSessionTitle: _title, ...bare } = report()
    expect(reportLine(bare)).toBe('session-alpha — report progress: halfway through the parser')
  })

  it('renders the digest oldest-last, line by line', () => {
    expect(reportDigest([report(), report({ id: 'two', summary: 'second' })])).toEqual([
      'Fix the parser (session-alpha) — report progress: parser progress',
      'Fix the parser (session-alpha) — report progress: second',
    ])
    expect(reportDigest([])).toEqual([])
  })

  it('degrades drifted fields instead of throwing inside a digest line', () => {
    // A mixed-version Host or a damaged projection can hand the renderer a
    // non-string message or an unknown kind; the line must still render.
    const drifted = report({ message: undefined as never, summary: undefined as never })
    expect(reportLine(drifted)).toBe('Fix the parser (session-alpha) — report progress')
    const unknownKind = report({ kind: 'urgent' as never, summary: undefined as never })
    expect(reportLine(unknownKind)).toBe('Fix the parser (session-alpha) — report urgent: halfway through the parser')
  })
})

describe('sessionRefLabel', () => {
  it('renders title (id), folds newlines, and falls back to the bare id', () => {
    expect(sessionRefLabel('session-alpha', 'Fix the parser')).toBe('Fix the parser (session-alpha)')
    expect(sessionRefLabel('session-alpha', 'line one\nline two')).toBe('line one line two (session-alpha)')
    expect(sessionRefLabel('session-alpha', '   ')).toBe('session-alpha')
    expect(sessionRefLabel('session-alpha', undefined)).toBe('session-alpha')
  })

  it('bounds an oversized title with the shared excerpt budget', () => {
    const long = 'x'.repeat(DEVLEAD_ERROR_EXCERPT_MAX + 50)
    const label = sessionRefLabel('session-alpha', long)
    expect(label).toBe(`${'x'.repeat(DEVLEAD_ERROR_EXCERPT_MAX - 1)}… (session-alpha)`)
  })
})
