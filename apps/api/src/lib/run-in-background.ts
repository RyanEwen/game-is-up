/**
 * Starts work without waiting for it. Discord event handlers and timers must
 * not hold up the gateway, but a promise nothing awaits becomes an unhandled
 * rejection when it fails, and on this Node version that stops the process.
 * Every fire-and-forget call goes through here so a failure is logged and the
 * API keeps running.
 */
import { logger } from './logger.js'

/**
 * Run `work` in the background, logging (never rethrowing) a failure.
 *
 * @param label What failed, as the log message says it.
 * @param work The already-started promise.
 * @param context Extra fields for the log line (ids, never secrets).
 */
export function runInBackground(
  label: string,
  work: Promise<unknown>,
  context: Record<string, unknown> = {},
) {
  void work.catch((error: unknown) => {
    logger.error(label, { ...context, error })
  })
}

/**
 * The process-wide backstop: log any rejection nothing handled instead of
 * letting Node stop the API. Per-call `runInBackground` stays the main guard;
 * this only catches what a future change forgets. Synchronous crashes
 * (uncaught exceptions) are left to Node and Docker's restart.
 */
export function installUnhandledRejectionLogger() {
  process.on('unhandledRejection', (reason) => {
    logger.error('Unhandled promise rejection (kept running)', {
      error: reason,
    })
  })
}
