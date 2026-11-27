import { createHmac, timingSafeEqual } from 'crypto';
import { getSessionSecret } from './server-auth';

export function signActionToken(purpose: string, subject: Record<string, string>, lifetimeSeconds: number): string {
  const payload = Buffer.from(JSON.stringify({ purpose, subject, exp: Math.floor(Date.now() / 1000) + lifetimeSeconds })).toString('base64url');
  return `${payload}.${createHmac('sha256', getSessionSecret()).update(payload).digest('base64url')}`;
}

export function verifyActionToken(token: string, purpose: string): Record<string, string> | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 2) return null;
    const expected = createHmac('sha256', getSessionSecret()).update(parts[0]).digest();
    const signature = Buffer.from(parts[1], 'base64url');
    if (signature.length !== expected.length || !timingSafeEqual(signature, expected)) return null;
    const payload = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
    if (payload.purpose !== purpose || !Number.isFinite(payload.exp) || payload.exp <= Date.now() / 1000) return null;
    if (!payload.subject || typeof payload.subject !== 'object' || Array.isArray(payload.subject)) return null;
    if (!Object.values(payload.subject).every(value => typeof value === 'string')) return null;
    return payload.subject;
  } catch {
    return null;
  }
}
