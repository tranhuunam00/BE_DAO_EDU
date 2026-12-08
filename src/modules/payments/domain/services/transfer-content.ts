/**
 * Nội dung chuyển khoản học phí cho QR tĩnh, phụ huynh sao chép khi chuyển tiền.
 * Mẫu: EDUCARE{mã Sale Order} {TÊN HỌC SINH KHÔNG DẤU} TT HOC PHI T{tháng}
 * Ví dụ: EDUCARE2610000038 DAO QUANG HUY TT HOC PHI T10
 * Mã Sale Order = YY + MM (tháng đợt thu) + 6 số thứ tự, cấp khi lập đợt thu.
 */
export const TRANSFER_CODE_PREFIX = 'EDUCARE';
const MAX_NAME_LENGTH = 40; // giữ toàn bộ nội dung < ~75 ký tự (giới hạn của nhiều ngân hàng)

export function toBankText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[đĐ]/g, 'D')
    .toUpperCase()
    .replace(/[^A-Z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const SALE_ORDER_CODE = /^\d{2}(0[1-9]|1[0-2])\d{6}$/;

export function buildTransferContent(input: {
  saleOrderCode?: string | null;
  /** Dự phòng khi hóa đơn chưa có mã Sale Order theo định dạng mới. */
  sequence?: number;
  billMonth: string; // YYYY-MM
  studentName: string | null;
}): string {
  const [year, month] = input.billMonth.split('-');
  const orderCode = SALE_ORDER_CODE.test(input.saleOrderCode ?? '')
    ? (input.saleOrderCode as string)
    : `${year.slice(-2)}${month}${String((input.sequence ?? 0) % 1_000_000).padStart(6, '0')}`;
  const name = toBankText(input.studentName || '').slice(0, MAX_NAME_LENGTH).trim();
  return [`${TRANSFER_CODE_PREFIX}${orderCode}`, name, `TT HOC PHI T${Number(month)}`]
    .filter(Boolean)
    .join(' ');
}

export function hasSaleOrderCode(code: string | null | undefined): boolean {
  return SALE_ORDER_CODE.test(code ?? '');
}

/** Nội dung theo định dạng mới (đã sinh trước đó) thì giữ nguyên để phụ huynh/kế toán đối soát. */
export function isGeneratedTransferContent(content: string | null | undefined): boolean {
  return !!content && content.startsWith(TRANSFER_CODE_PREFIX);
}
