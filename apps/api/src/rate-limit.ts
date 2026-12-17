import type { NextFunction, Request, Response } from "express";

type Bucket = { count: number; resetAt: number };
export function createFixedWindowLimiter(maxAttempts = 8, windowMs = 15 * 60 * 1000, now: () => number = Date.now, keyFor: (request: Request) => string = request => request.ip || request.socket.remoteAddress || "unknown") {
  const buckets = new Map<string, Bucket>();
  return (request: Request, response: Response, next: NextFunction): void => {
    const currentTime = now();
    const key = keyFor(request);
    if (buckets.size > 10_000) for (const [candidate, bucket] of buckets) if (bucket.resetAt <= currentTime) buckets.delete(candidate);
    let bucket = buckets.get(key);
    if (!bucket || bucket.resetAt <= currentTime) { bucket = { count: 0, resetAt: currentTime + windowMs }; buckets.set(key, bucket); }
    bucket.count += 1;
    response.setHeader("X-RateLimit-Limit", String(maxAttempts));
    response.setHeader("X-RateLimit-Remaining", String(Math.max(0, maxAttempts - bucket.count)));
    if (bucket.count > maxAttempts) {
      response.setHeader("Retry-After", String(Math.ceil((bucket.resetAt - currentTime) / 1000)));
      response.status(429).json({ error: { code: "RATE_LIMITED", message: "Too many requests. Try again after the retry window." } });
      return;
    }
    next();
  };
}

export function createProgressiveDelay(baseDelayMs: number, maxDelayMs: number, windowMs: number, keyFor: (request: Request) => string, now: () => number = Date.now) {
  const buckets = new Map<string, Bucket>();
  return (request: Request, _response: Response, next: NextFunction): void => {
    const currentTime = now();
    const key = keyFor(request);
    if (buckets.size > 10_000) for (const [candidate, bucket] of buckets) if (bucket.resetAt <= currentTime) buckets.delete(candidate);
    let bucket = buckets.get(key);
    if (!bucket || bucket.resetAt <= currentTime) { bucket = { count: 0, resetAt: currentTime + windowMs }; buckets.set(key, bucket); }
    bucket.count += 1;
    const delay = Math.min(maxDelayMs, baseDelayMs * (2 ** Math.min(bucket.count - 1, 8)));
    if (delay > 0) setTimeout(next, delay);
    else next();
  };
}
