import {
  TuitionPaymentRequest,
  TuitionPaymentRequestProps,
} from '../../domain/entities/tuition-payment-request';
import { PaymentLog } from '../../domain/entities/payment-log';

export interface TuitionBill {
  id: string;
  month: string;
  totalAmount: number;
  paidAmount: number;
  status: string;
  paymentDate: Date | null;
  note: string | null;
  paymentMethod?: string | null;
  receiptCode?: string | null;
  studentUserId: string | null;
  periodName: string | null;
  periodId?: string | null;
  /** Mã Sale Order (YYMM + 6 số), dùng làm mã trong nội dung chuyển khoản. */
  billCode?: string | null;
  studentName?: string | null;
}

export interface PaymentTransactionContext {
  findBillById(id: string): Promise<TuitionBill | null>;
  findRequestByBillId(
    billId: string,
    lock?: boolean,
  ): Promise<TuitionPaymentRequest | null>;
  saveRequest(request: TuitionPaymentRequest): Promise<TuitionPaymentRequest>;
  /** Số thứ tự tiếp theo cho mã nội dung chuyển khoản (Postgres sequence, không trùng). */
  nextTransferSequence(): Promise<number>;
  listPaymentLogs(paymentRequestId: string): Promise<PaymentLog[]>;
  savePaymentLog(log: PaymentLog): Promise<PaymentLog>;
  saveNotification(input: {
    userId: string;
    type: string;
    title: string;
    message: string;
    linkPath: string | null;
    priority?: 'normal' | 'important' | 'urgent';
    metadata?: Record<string, unknown>;
  }): Promise<void>;
  /** user id của mọi tài khoản ADMIN đang hoạt động (ban quản lý / kế toán). */
  listActiveAdminUserIds(): Promise<string[]>;
}

export abstract class PaymentPersistencePort {
  abstract transaction<T>(
    work: (context: PaymentTransactionContext) => Promise<T>,
  ): Promise<T>;
  abstract findRequestDetailsByBillId(billId: string): Promise<{
    request: TuitionPaymentRequestProps;
    studentUserId: string | null;
    logs: PaymentLog[];
  } | null>;
}
