import crypto from 'crypto';

interface OtpRecord {
  code: string;
  expiresAt: number;
  attempts: number;
}

interface RateLimitBucket {
  count: number;
  resetAt: number;
}

const MAX_VERIFY_ATTEMPTS = 5;
const SEND_WINDOW_MS = 15 * 60 * 1000;
const MAX_SENDS_PER_EMAIL = 5;
const MAX_SENDS_PER_IP = 20;
const VERIFY_WINDOW_MS = 15 * 60 * 1000;
const MAX_VERIFY_PER_IP = 30;

// In-memory global stores preserved across route handler invocations in Next.js process
const globalForOtp = globalThis as unknown as {
  activeOtps?: Map<string, OtpRecord>;
  rateLimits?: Map<string, RateLimitBucket>;
};

export const activeOtps = globalForOtp.activeOtps ?? new Map<string, OtpRecord>();
const rateLimits = globalForOtp.rateLimits ?? new Map<string, RateLimitBucket>();

globalForOtp.activeOtps = activeOtps;
globalForOtp.rateLimits = rateLimits;

function pruneExpired(): void {
  const now = Date.now();
  if (activeOtps.size > 1000) {
    for (const [k, v] of activeOtps.entries()) {
      if (now > v.expiresAt) activeOtps.delete(k);
    }
  }
  if (rateLimits.size > 2000) {
    for (const [k, v] of rateLimits.entries()) {
      if (now > v.resetAt) rateLimits.delete(k);
    }
  }
}

function consumeRateLimit(key: string, maxRequests: number, windowMs: number): boolean {
  pruneExpired();
  const now = Date.now();
  const existing = rateLimits.get(key);
  if (!existing || now > existing.resetAt) {
    rateLimits.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (existing.count >= maxRequests) {
    return false;
  }
  existing.count += 1;
  return true;
}

export function checkOtpSendRateLimit(email: string, ip: string): boolean {
  const emailOk = consumeRateLimit(`send:email:${email.trim().toLowerCase()}`, MAX_SENDS_PER_EMAIL, SEND_WINDOW_MS);
  const ipOk = consumeRateLimit(`send:ip:${ip || 'unknown'}`, MAX_SENDS_PER_IP, SEND_WINDOW_MS);
  return emailOk && ipOk;
}

export function checkOtpVerifyRateLimit(ip: string): boolean {
  return consumeRateLimit(`verify:ip:${ip || 'unknown'}`, MAX_VERIFY_PER_IP, VERIFY_WINDOW_MS);
}

export function saveOtp(email: string, code: string, ttlMinutes = 10): void {
  pruneExpired();
  const cleanEmail = email.trim().toLowerCase();
  activeOtps.set(cleanEmail, {
    code,
    expiresAt: Date.now() + ttlMinutes * 60 * 1000,
    attempts: 0,
  });
}

export function verifyOtp(email: string, code: string): boolean {
  const cleanEmail = email.trim().toLowerCase();
  const cleanCode = code.trim();

  const record = activeOtps.get(cleanEmail);
  if (!record) return false;

  if (Date.now() > record.expiresAt) {
    activeOtps.delete(cleanEmail);
    return false;
  }

  record.attempts += 1;
  if (record.attempts > MAX_VERIFY_ATTEMPTS) {
    activeOtps.delete(cleanEmail);
    return false;
  }

  const a = Buffer.from(record.code, 'utf8');
  const b = Buffer.from(cleanCode, 'utf8');
  if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
    activeOtps.delete(cleanEmail);
    return true;
  }

  if (record.attempts >= MAX_VERIFY_ATTEMPTS) {
    activeOtps.delete(cleanEmail);
  }

  return false;
}
