import { rateLimitedError } from "@/shared/errors/domain-error";

const WINDOW_MS = 15 * 60 * 1000;
const MAX_ATTEMPTS = 5;

const attemptMap = new Map<string, number[]>();

function makeKey(username: string, ipAddress?: string | null): string {
  return `${username.trim().toLowerCase()}::${ipAddress ?? "unknown"}`;
}

function pruneTimestamps(timestamps: number[], now: number): number[] {
  const cutoff = now - WINDOW_MS;
  return timestamps.filter((ts) => ts > cutoff);
}

export function checkLoginRateLimit(username: string, ipAddress?: string | null): void {
  const now = Date.now();
  const key = makeKey(username, ipAddress);
  const recent = pruneTimestamps(attemptMap.get(key) ?? [], now);
  attemptMap.set(key, recent);

  if (recent.length >= MAX_ATTEMPTS) {
    throw rateLimitedError("Too many failed login attempts. Please try again in 15 minutes.");
  }
}

export function recordFailedLoginAttempt(username: string, ipAddress?: string | null): void {
  const now = Date.now();
  const key = makeKey(username, ipAddress);
  const recent = pruneTimestamps(attemptMap.get(key) ?? [], now);
  recent.push(now);
  attemptMap.set(key, recent);
}

export function clearFailedLoginAttempts(username: string, ipAddress?: string | null): void {
  attemptMap.delete(makeKey(username, ipAddress));
}

export function resetAllLoginRateLimits(): void {
  attemptMap.clear();
}
