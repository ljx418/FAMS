/**
 * The read-only shell paths.
 *
 * Contract: FAMS mainline integration contract v1.1 section 4 and the R1 addendum.
 *
 * The research history, the in-app guide, the actual performance view, the four view
 * selection, the research selection and the three read only backtest modes are read only
 * paths of this batch. The shell of these paths must not start the old health check, the
 * unread alert poll or the controller status request: a backend that is still preparing
 * must never hide the material that is already readable.
 *
 * The other business paths keep their old behaviour. Nothing is intercepted in the
 * browser to make an old endpoint look available.
 */

/** The paths that must not start an old background request. */
export const READ_ONLY_SHELL_PATHS = [
  '/user-guide',
  '/actual-performance',
  '/strategy-research/history',
  '/strategy-run',
  '/strategy-research',
] as const

/**
 * The backtest modes that are read only.
 *
 * `research` is the research backtest selection, the two history modes open the accepted
 * archived history. An exact saved portfolio result is read only; creating a new
 * portfolio backtest and the advice review stay business paths.
 */
export const READ_ONLY_BACKTEST_MODES = [
  'research',
  'permanent-history',
  'industry-etf-history',
] as const

/**
 * True when the current route is one of the read only paths of this batch.
 *
 * The bare backtest URL is the four view selection and is read only as well.
 */
export function isReadOnlyShellPath(pathname: string, search: string): boolean {
  const routePath = pathname.replace(/\/+$/, '').toLowerCase() || '/'
  if ((READ_ONLY_SHELL_PATHS as readonly string[]).includes(routePath)) return true
  if (routePath === '/backtest') {
    const params = new URLSearchParams(search)
    if (params.has('runId')) return true
    const modes = params.getAll('mode')
    // Invalid mode combinations still need to reach the local rejection, not business preparation.
    if (modes.length > 1) return true
    const mode = params.get('mode')
    if (mode === null) return true
    return (READ_ONLY_BACKTEST_MODES as readonly string[]).includes(mode)
      || !['portfolio', 'review', 'history'].includes(mode)
  }
  return false
}
