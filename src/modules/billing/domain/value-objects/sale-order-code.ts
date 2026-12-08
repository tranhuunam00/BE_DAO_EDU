import { BillingError } from '../errors/billing.error';

const MONTH_PATTERN = /^(\d{4})-(0[1-9]|1[0-2])$/;
const CODE_PATTERN = /^\d{2}(0[1-9]|1[0-2])\d{6}$/;
const MAX_SEQUENCE = 999_999;

/**
 * Mã Sale Order (cũng là Receipt ID trên báo cáo) của hóa đơn học phí:
 * YY (năm) + MM (tháng của đợt thu) + 6 chữ số thứ tự lần lượt theo từng hóa đơn trong tháng.
 * Ví dụ: hóa đơn thứ 1 của tháng 10/2026 -> 2610000001.
 */
export const SaleOrderCode = {
  prefix(month: string): string {
    const match = MONTH_PATTERN.exec(month ?? '');
    if (!match) {
      throw new BillingError('INVALID_MONTH', 'Tháng thanh toán không hợp lệ');
    }
    return `${match[1].slice(-2)}${match[2]}`;
  },

  format(month: string, sequence: number): string {
    const prefix = SaleOrderCode.prefix(month);
    if (!Number.isInteger(sequence) || sequence < 1 || sequence > MAX_SEQUENCE) {
      throw new BillingError(
        'INVALID_REQUEST',
        `Số thứ tự mã Sale Order phải từ 1 đến ${MAX_SEQUENCE}`,
      );
    }
    return `${prefix}${String(sequence).padStart(6, '0')}`;
  },

  isValid(code: string | null | undefined): boolean {
    return CODE_PATTERN.test(code ?? '');
  },

  /** Số tiếp theo sau mã lớn nhất đã cấp trong tháng (mã cũ / tháng khác bị bỏ qua). */
  nextSequence(month: string, lastCode: string | null | undefined): number {
    const prefix = SaleOrderCode.prefix(month);
    if (!lastCode || !SaleOrderCode.isValid(lastCode) || !lastCode.startsWith(prefix)) {
      return 1;
    }
    return Number(lastCode.slice(4)) + 1;
  },
};
