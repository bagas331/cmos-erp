import { randomBytes, scrypt, timingSafeEqual } from 'crypto';

const PREFIX = 'scrypt$';
const OPTIONS = { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

function derive(password: string, salt: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, 64, OPTIONS, (error, key) => error ? reject(error) : resolve(key));
  });
}

export function isPasswordHash(value: string): boolean {
  return /^scrypt\$[a-f0-9]{32}\$[a-f0-9]{128}$/.test(value);
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16).toString('hex');
  return `${PREFIX}${salt}$${(await derive(password, salt)).toString('hex')}`;
}

/** Legacy plaintext is accepted only for migration after a successful server login. */
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  if (isPasswordHash(stored)) {
    const [, salt, encoded] = stored.split('$');
    return timingSafeEqual(await derive(password, salt), Buffer.from(encoded, 'hex'));
  }
  // Also spend the password derivation cost for missing/legacy accounts.
  await derive(password, '00000000000000000000000000000000');
  if (!stored || stored.startsWith(PREFIX)) return false;
  const left = Buffer.from(password);
  const right = Buffer.from(stored);
  return left.length === right.length && timingSafeEqual(left, right);
}
