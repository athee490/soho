import type { NextFunction, Request, Response } from "express";

type Bucket = { count: number; resetAt: number };
export function createFixedWindowLimiter(maxAttempts = 8, windowMs = 15 * 60 * 1000, now: () => number = Date.now) {
  const buckets = new Map<string, Bucket>();
  return (request: Request, response: Response, next: NextFunction): void => {
    const currentTime = now();
    const key = request.ip || request.socket.remoteAddress || "unknown";
    if (buckets.size > 10_000) for (const [candidate, bucket] of buckets) if (bucket.resetAt <= currentTime) buckets.delete(candidate);
    let bucket = buckets.get(key);
    if (!bucket || bucket.resetAt <= currentTime) { bucket = { count: 0, resetAt: currentTime + windowMs }; buckets.set(key, bucket); }
    bucket.count += 1;
    response.setHeader("X-RateLimit-Limit", String(maxAttempts));
    response.setHeader("X-RateLimit-Remaining", String(Math.max(0, maxAttempts - bucket.count)));
    if (bucket.count > maxAttempts) {
      response.setHeader("Retry-After", String(Math.ceil((bucket.resetAt - currentTime) / 1000)));
      response.status(429).json({ error: { code: "RATE_LIMITED", message: "Too many sign-in attempts. Try again after the retry window." } });
      return;
    }
    next();
  };
}
