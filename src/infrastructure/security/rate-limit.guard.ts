import {
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
  SetMetadata,
  UseGuards,
  applyDecorators,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request, Response } from 'express';

export interface RateLimitOptions {
  /** Số request tối đa trong một cửa sổ thời gian. */
  limit: number;
  windowMs: number;
  /** Ngoài IP, đếm thêm theo một trường trong body (vd: email đăng nhập) để chặn dò mật khẩu phân tán. */
  bodyKey?: string;
  /** Giới hạn riêng cho khóa body (mặc định bằng `limit`). */
  bodyLimit?: number;
}

const RATE_LIMIT_KEY = 'dao_rate_limit';

/**
 * Bộ đếm in-memory dùng chung cho cả process.
 * Hợp lệ vì PM2 chạy 1 instance (ecosystem.config.cjs: instances: 1, fork).
 * Nếu scale lên nhiều instance phải chuyển sang store dùng chung (Redis), nếu không giới hạn sẽ nhân theo số instance.
 */
const buckets = new Map<string, { count: number; resetAt: number }>();
let lastSweep = Date.now();

function sweep(now: number) {
  if (now - lastSweep < 60_000) return;
  lastSweep = now;
  for (const [key, bucket] of buckets) {
    if (bucket.resetAt <= now) buckets.delete(key);
  }
}

function hit(key: string, opts: RateLimitOptions, now: number) {
  const bucket = buckets.get(key);
  if (!bucket || bucket.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + opts.windowMs });
    return { allowed: true, retryAfterMs: 0 };
  }
  bucket.count += 1;
  return { allowed: bucket.count <= opts.limit, retryAfterMs: bucket.resetAt - now };
}

/** Chỉ dùng cho test: xóa toàn bộ bộ đếm. */
export function resetRateLimits() {
  buckets.clear();
}

@Injectable()
export class RateLimitGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const opts = this.reflector.get<RateLimitOptions>(RATE_LIMIT_KEY, context.getHandler());
    if (!opts) return true;

    const req = context.switchToHttp().getRequest<Request>();
    const res = context.switchToHttp().getResponse<Response>();
    const now = Date.now();
    sweep(now);

    const route = `${context.getClass().name}.${context.getHandler().name}`;
    const ip = req.ip || req.socket?.remoteAddress || 'unknown';
    const keys: Array<{ key: string; limit: number }> = [{ key: `${route}:ip:${ip}`, limit: opts.limit }];
    if (opts.bodyKey) {
      const raw = (req.body as Record<string, unknown> | undefined)?.[opts.bodyKey];
      if (typeof raw === 'string' && raw.trim()) {
        keys.push({ key: `${route}:acct:${raw.trim().toLowerCase()}`, limit: opts.bodyLimit ?? opts.limit });
      }
    }

    let retryAfterMs = 0;
    let allowed = true;
    for (const { key, limit } of keys) {
      const result = hit(key, { ...opts, limit }, now);
      if (!result.allowed) {
        allowed = false;
        retryAfterMs = Math.max(retryAfterMs, result.retryAfterMs);
      }
    }

    if (!allowed) {
      const retryAfterSec = Math.max(1, Math.ceil(retryAfterMs / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      throw new HttpException(
        {
          statusCode: HttpStatus.TOO_MANY_REQUESTS,
          message: `Bạn thao tác quá nhiều lần. Vui lòng thử lại sau ${Math.ceil(retryAfterSec / 60)} phút.`,
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    return true;
  }
}

/** Gắn giới hạn tần suất cho một endpoint. */
export const RateLimit = (opts: RateLimitOptions) =>
  applyDecorators(SetMetadata(RATE_LIMIT_KEY, opts), UseGuards(RateLimitGuard));
