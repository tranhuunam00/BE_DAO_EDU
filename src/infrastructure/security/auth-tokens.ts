import { createHash, randomUUID, timingSafeEqual } from 'crypto';
import { Role } from '../../domain/value-objects/role.enum';

export const ACCESS_TOKEN_TTL = '15m';
export const REFRESH_TOKEN_TTL = '7d';

export interface AccessTokenPayload {
  sub: string;
  email: string;
  role: Role;
  typ: 'access';
}

export interface RefreshTokenPayload {
  sub: string;
  typ: 'refresh';
  jti: string;
}

export function buildAccessPayload(user: {
  id: string;
  email: string;
  role: Role | string;
}): AccessTokenPayload {
  return { sub: user.id, email: user.email, role: user.role as Role, typ: 'access' };
}

export function buildRefreshPayload(userId: string): RefreshTokenPayload {
  // jti ngẫu nhiên: mỗi refresh token là duy nhất, kể cả khi ký trong cùng một giây.
  return { sub: userId, typ: 'refresh', jti: randomUUID() };
}

/**
 * Hash toàn bộ refresh token bằng SHA-256.
 * Không dùng bcrypt: bcrypt chỉ xét 72 byte đầu, mà 72 byte đầu của mọi JWT
 * cùng một user là giống nhau, nên token cũ (đã xoay vòng) và cả access token
 * đều "khớp" với hash đã lưu.
 */
export function hashRefreshToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

export function refreshTokenMatches(token: string, storedHash: string | null | undefined): boolean {
  if (!storedHash) return false;
  const actual = Buffer.from(hashRefreshToken(token), 'hex');
  const expected = Buffer.from(storedHash, 'hex');
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

const VALID_ROLES = new Set<string>(Object.values(Role));

export function isAccessTokenPayload(payload: unknown): payload is AccessTokenPayload {
  const p = payload as Partial<AccessTokenPayload> | null;
  return (
    !!p &&
    p.typ === 'access' &&
    typeof p.sub === 'string' &&
    p.sub.length > 0 &&
    typeof p.role === 'string' &&
    VALID_ROLES.has(p.role)
  );
}
