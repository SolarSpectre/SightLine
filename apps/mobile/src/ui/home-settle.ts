/** How long Start CTAs stay inert after leaving Summary (ms). */
export const HOME_SETTLE_MS = 450;

/**
 * True when a Home Start tap should be ignored because it likely continued a
 * Summary "Back to home" press on the same screen region.
 */
export function isHomeSettling(
  settleUntilMs: number,
  nowMs: number = Date.now(),
): boolean {
  return nowMs < settleUntilMs;
}

export function homeSettleDeadline(
  nowMs: number = Date.now(),
  settleMs: number = HOME_SETTLE_MS,
): number {
  return nowMs + settleMs;
}
