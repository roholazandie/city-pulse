let memo: string | null = null;

/**
 * A random id for this browser, kept in localStorage, that links its starred events to its
 * push subscription. Falls back to a per-session id when storage is unavailable.
 */
export function deviceId(): string {
  if (memo) return memo;
  try {
    memo = localStorage.getItem("bp-device");
    if (!memo) {
      memo = crypto.randomUUID();
      localStorage.setItem("bp-device", memo);
    }
  } catch {
    memo = crypto.randomUUID();
  }
  return memo;
}
