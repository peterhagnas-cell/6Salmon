import { AppError } from './errors.js';

/** Tiny in-memory fixed-window rate limiter per client IP. */
export function createRateLimiter({ max = 40, windowMs = 15 * 60_000 } = {}) {
  const hits = new Map();
  return (req, res, next) => {
    const now = Date.now();
    const key = req.ip || 'unknown';
    let entry = hits.get(key);
    if (!entry || now - entry.start > windowMs) {
      entry = { start: now, count: 0 };
      hits.set(key, entry);
    }
    entry.count += 1;
    if (hits.size > 10_000) {
      for (const [k, v] of hits) if (now - v.start > windowMs) hits.delete(k);
    }
    if (entry.count > max) {
      res.setHeader('Retry-After', Math.ceil((entry.start + windowMs - now) / 1000));
      return next(new AppError(429, 'För många förfrågningar. Vänta en stund och försök igen.'));
    }
    return next();
  };
}
