/**
 * Nội dung chuyển khoản học phí cho QR tĩnh, phụ huynh sao chép khi chuyển tiền.
 * Mẫu: EDUCARE{YY}{MM}{STT 6 số} {TÊN HỌC SINH KHÔNG DẤU} TT HOC PHI {tháng}
 * Ví dụ: EDUCARE2611000068 NGUYEN TRAN TRUC LAM TT HOC PHI 11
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

export function buildTransferContent(input: {
  sequence: number;
  billMonth: string; // YYYY-MM
  studentName: string | null;
}): string {
  const [year, month] = input.billMonth.split('-');
  const code = `${TRANSFER_CODE_PREFIX}${year.slice(-2)}${month}${String(input.sequence % 1_000_000).padStart(6, '0')}`;
  const name = toBankText(input.studentName || '').slice(0, MAX_NAME_LENGTH).trim();
  return [code, name, `TT HOC PHI ${Number(month)}`].filter(Boolean).join(' ');
}

/** Nội dung theo định dạng mới (đã sinh trước đó) thì giữ nguyên để phụ huynh/kế toán đối soát. */
export function isGeneratedTransferContent(content: string | null | undefined): boolean {
  return !!content && content.startsWith(TRANSFER_CODE_PREFIX);
}
