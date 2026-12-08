import {
  buildTransferContent,
  isGeneratedTransferContent,
} from '../domain/services/transfer-content';
import { PaymentTransactionContext, TuitionBill } from './ports/payment-persistence.port';

/**
 * Nội dung chuyển khoản của một hóa đơn: đã sinh theo mẫu EDUCARE… thì giữ nguyên
 * (phụ huynh có thể đã chuyển với nội dung đó), chưa có hoặc là mẫu cũ thì sinh mới.
 */
export async function resolveTransferContent(
  context: PaymentTransactionContext,
  bill: TuitionBill,
  existing?: string | null,
): Promise<string> {
  if (isGeneratedTransferContent(existing)) return existing as string;
  return buildTransferContent({
    sequence: await context.nextTransferSequence(),
    billMonth: bill.month,
    studentName: bill.studentName ?? null,
  });
}
