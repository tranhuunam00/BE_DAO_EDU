import {
  buildTransferContent,
  hasSaleOrderCode,
  isGeneratedTransferContent,
} from '../domain/services/transfer-content';
import { PaymentTransactionContext, TuitionBill } from './ports/payment-persistence.port';

/**
 * Nội dung chuyển khoản của một hóa đơn: EDUCARE{mã Sale Order} TÊN TT HOC PHI T{tháng}.
 * - `keepExisting`: phụ huynh đã báo chuyển khoản / đã đối soát -> giữ nguyên nội dung đã dùng.
 * - Hóa đơn có mã Sale Order mới: luôn trả về nội dung theo mã đó (cập nhật nội dung cũ khác mẫu).
 * - Hóa đơn chưa có mã mới (chưa chạy migration): giữ nội dung EDUCARE… đã sinh, nếu chưa có thì
 *   dùng số thứ tự dự phòng.
 */
export async function resolveTransferContent(
  context: PaymentTransactionContext,
  bill: TuitionBill,
  existing?: string | null,
  keepExisting = false,
): Promise<string> {
  if (existing && keepExisting) return existing;
  if (hasSaleOrderCode(bill.billCode)) {
    return buildTransferContent({
      saleOrderCode: bill.billCode,
      billMonth: bill.month,
      studentName: bill.studentName ?? null,
    });
  }
  if (isGeneratedTransferContent(existing)) return existing as string;
  return buildTransferContent({
    sequence: await context.nextTransferSequence(),
    billMonth: bill.month,
    studentName: bill.studentName ?? null,
  });
}
