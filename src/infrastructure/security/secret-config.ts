import { ConfigService } from '@nestjs/config';

/**
 * Giá trị secret từng nằm trong source code (hoặc trong file mẫu).
 * Ai đọc được repo cũng biết chúng, nên không bao giờ được chấp nhận làm secret thật.
 */
const KNOWN_PUBLIC_SECRETS = new Set([
  'SUPER_SECRET_KEY_FOR_DEV_ONLY_12345',
  'your_jwt_secret_key_here',
  'changeme',
  'secret',
]);

/**
 * Đọc một secret bắt buộc. Thiếu, quá ngắn hoặc là giá trị công khai đã biết
 * thì ném lỗi để ứng dụng KHÔNG khởi động (fail-closed), thay vì chạy với secret yếu.
 */
export function requireSecret(
  config: ConfigService,
  key: string,
  minLength = 32,
): string {
  const value = config.get<string>(key)?.trim();
  if (!value) {
    throw new Error(`Thiếu cấu hình bắt buộc: ${key}`);
  }
  if (KNOWN_PUBLIC_SECRETS.has(value)) {
    throw new Error(`${key} đang dùng giá trị mặc định công khai. Hãy sinh secret ngẫu nhiên mới.`);
  }
  if (value.length < minLength) {
    throw new Error(`${key} quá ngắn (tối thiểu ${minLength} ký tự).`);
  }
  return value;
}

/** Đọc một cấu hình bắt buộc (không phải secret mạnh, ví dụ host/username). */
export function requireConfig(config: ConfigService, key: string): string {
  const value = config.get<string>(key)?.trim();
  if (!value) {
    throw new Error(`Thiếu cấu hình bắt buộc: ${key}`);
  }
  return value;
}

export function getJwtSecret(config: ConfigService): string {
  return requireSecret(config, 'JWT_SECRET', 32);
}
