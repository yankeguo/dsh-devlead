/**
 * Best-effort read of the optional DSH subagent runtime.
 *
 * The real service is named `subagents`; `SubagentRuntime` is its class name.
 * DevLead declares only the structural slice it reads so the optional package
 * stays out of its runtime and type dependencies.
 *
 * @module @yankeguo/dsh-devlead/subagents
 */

import type { Context } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session'
import { SessionId as toSessionId } from '@deepseek-ai/dsh-session'
import type { DevLeadSubagentActivity } from '@yankeguo/dsh-devlead-protocol'

/** Maximum running-subagent names exposed in one detail view. */
export const DEVLEAD_SUBAGENT_NAMES_MAX = 5

/** Structural slice of DSH's optional `subagents` service. */
interface SubagentRuntimeCapability {
  listDescendants(rootSessionId: SessionId, signal?: AbortSignal): Promise<readonly unknown[]>
}

/** Detect the optional service without making it an injected dependency. */
function subagentRuntimeOf(ctx: Context): SubagentRuntimeCapability | undefined {
  const candidate: unknown = ctx.get('subagents')
  if (typeof candidate !== 'object' || candidate === null) return undefined
  if (typeof (candidate as { listDescendants?: unknown }).listDescendants !== 'function') return undefined
  return candidate as SubagentRuntimeCapability
}

/** Whether a compatible runtime is currently composed, checked without I/O. */
export function hasSubagentRuntime(ctx: Context): boolean {
  return subagentRuntimeOf(ctx) !== undefined
}

/** Read one non-empty display name from a runtime child row. */
function subagentName(entry: Record<string, unknown>): string | undefined {
  for (const key of ['path', 'name', 'label']) {
    const value = entry[key]
    if (typeof value === 'string' && value.trim().length > 0) return value
  }
  return undefined
}

/**
 * List one Session's descendants without loading or resuming any Agent.
 *
 * A successful empty listing is reported as zeroes. Missing/incompatible
 * services and read failures return undefined, which callers omit rather than
 * misreporting an unknown tree as empty. Cancellation is never degraded.
 * @param ctx - Host context carrying the optional service.
 * @param sessionId - root Session whose descendants are listed.
 * @param signal - caller cancellation forwarded to the runtime.
 * @returns bounded activity facts, or undefined when unavailable.
 */
export async function sessionSubagentActivity(
  ctx: Context,
  sessionId: string,
  signal?: AbortSignal,
): Promise<DevLeadSubagentActivity | undefined> {
  const runtime = subagentRuntimeOf(ctx)
  if (runtime === undefined) return undefined
  signal?.throwIfAborted()
  let entries: readonly unknown[]
  try {
    entries = await runtime.listDescendants(toSessionId(sessionId), signal)
  } catch (error: unknown) {
    if (signal?.aborted === true) throw error
    return undefined
  }
  signal?.throwIfAborted()
  if (!Array.isArray(entries)) return undefined
  let total = 0
  let running = 0
  const names: string[] = []
  for (const value of entries) {
    if (typeof value !== 'object' || value === null) continue
    const entry = value as Record<string, unknown>
    if (entry.kind !== 'child') continue
    total += 1
    if (entry.activity !== 'running') continue
    running += 1
    if (names.length >= DEVLEAD_SUBAGENT_NAMES_MAX) continue
    const name = subagentName(entry)
    if (name !== undefined) names.push(name)
  }
  return { running, total, ...(names.length === 0 ? {} : { names }) }
}
