/**
 * Optional Session projection-cache capability.
 *
 * Cold lead rehydration and global single-active admission must not read the
 * complete log of every Session a Host ever persisted: on a long-lived
 * deployment that corpus is unbounded. The projection cache keeps the last
 * published projection row per Session, so its cached `devLead` value is a
 * cheap pre-filter: a disabled row is skipped without touching the log, an
 * enabled row is a real candidate, and only rows the cache cannot classify pay
 * for an exact fold.
 *
 * The negative verdict is safe only because the service eagerly checkpoints
 * this cache after every durable mode/watch/reset write, and DSH's cache
 * contract says a stored row is never wrong, only behind the log. A crash
 * between the log flush and that eager checkpoint can still leave a stale
 * negative row; the lead is then recovered when its Session is opened
 * (live indexing), not by the cold scan.
 *
 * DSH 0.3 serves the zero-I/O pre-filter through
 * `ctx.sessionProjections.getProjectionsFromCache()`, backed by the Session
 * data provider and its optional persisted cache. The eager write remains a
 * best-effort use of the optional `sessionProjectionCache` service, so this
 * module keeps only the small structural write slice and detects it through
 * the Cordis context, exactly like the worktree capability.
 *
 * @module @yankeguo/dsh-devlead
 */

import type { Context } from '@deepseek-ai/cordis'
import type { Session, SessionHeader } from '@deepseek-ai/dsh-session'
import type { ProjectionSnapshot } from '@deepseek-ai/dsh-session-projection'

/** Structural view of the optional `sessionProjectionCache` service. */
export interface SessionProjectionCacheLike {
  /**
   * Durably checkpoint one live Session now, when the composed cache supports
   * an eager write. DevLead uses this after its own durable mode/watch/reset
   * records so the cache's pre-filter cannot stay behind them for the whole
   * throttled write interval.
   * @param session - live Session to checkpoint.
   * @returns fulfillment after the durable checkpoint attempt.
   */
  write(session: Session): Promise<void>
}

/**
 * Detect one context's optional Session projection-cache service.
 *
 * The service is read from the Cordis context at call time (it is not an
 * injected dependency), then narrowed structurally: a Host that never composes
 * the cache reports no capability, and a foreign object registered under the
 * same name is only trusted when it exposes a callable `write`.
 * @param ctx - context whose optional service is consulted.
 * @returns the structurally narrowed cache, or undefined when absent or unusable.
 */
export function projectionCacheOf(ctx: Context): SessionProjectionCacheLike | undefined {
  const candidate: unknown = ctx.get('sessionProjectionCache')
  if (typeof candidate !== 'object' || candidate === null) return undefined
  const write = (candidate as { write?: unknown }).write
  if (typeof write !== 'function') return undefined
  const service = candidate as {
    write: (session: Session) => Promise<void>
  }
  // Bind the real service: its method may read `this`, and the structural view
  // must not detach it.
  return {
    write: session => service.write(session),
  }
}

/** Occupancy pre-filter verdict of one cached projection row. */
export type DevLeadActivePrefilter = 'active' | 'inactive' | 'unknown'

/**
 * Classify one cached projection row for global single-active admission.
 *
 * An enabled row is always `active`, even with an empty watch set: the mode
 * itself is the global resource. A disabled row is `inactive`; a
 * missing/malformed row is `unknown` and the caller must
 * read the exact log. The same eager-checkpoint invariant documented on the
 * module keeps a negative row from hiding a just-enabled Session beyond the
 * one durable write.
 * @param ctx - context carrying the Session projection registry and its data cache.
 * @param header - persisted Session header from the query listing.
 * @returns the occupancy verdict.
 */
export function devLeadActivePrefilterOf(
  ctx: Context,
  header: SessionHeader,
): DevLeadActivePrefilter {
  let snapshot: ProjectionSnapshot | undefined
  try {
    snapshot = ctx.sessionProjections.getProjectionsFromCache(header, ['devLead'])
  } catch {
    return 'unknown'
  }
  if (snapshot === undefined) return 'unknown'
  const devLead: unknown = snapshot.values.devLead
  if (typeof devLead !== 'object' || devLead === null) return 'unknown'
  const enabled = (devLead as { enabled?: unknown }).enabled
  if (enabled === true) return 'active'
  return enabled === false ? 'inactive' : 'unknown'
}
