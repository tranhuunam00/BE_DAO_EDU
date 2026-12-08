import { PaymentError } from '../../domain/errors/payment.error';
import { TuitionPaymentRequest } from '../../domain/entities/tuition-payment-request';
import { presentPaymentRequest } from '../payment-presenter';
import { PaymentPersistencePort, PaymentTransactionContext, TuitionBill } from '../ports/payment-persistence.port';
import {
  PaymentConfigPort,
  PaymentQrCodePort,
} from '../ports/payment-services.port';
import { resolveTransferContent } from '../transfer-content.resolver';

export class SendTuitionPaymentRequestUseCase {
  constructor(
    private readonly persistence: PaymentPersistencePort,
    private readonly config: PaymentConfigPort,
    private readonly qrCode: PaymentQrCodePort,
  ) {}

  /** Gửi QR + thông báo cho học sinh (yêu cầu học sinh có tài khoản) */
  execute(billId: string) {
    return this.persistence.transaction(async (context) => {
      const bill = await context.findBillById(billId);
      if (!bill) {
        throw new PaymentError('BILL_NOT_FOUND', 'Không tìm thấy hóa đơn học phí');
      }
      if (bill.status === 'Paid') {
        throw new PaymentError('BILL_ALREADY_PAID', 'Hóa đơn đã được xác nhận thanh toán');
      }
      if (!bill.studentUserId) {
        throw new PaymentError(
          'STUDENT_ACCOUNT_REQUIRED',
          'Học sinh chưa có tài khoản đăng nhập để nhận yêu cầu thanh toán',
        );
      }

      const saved = await this.upsertRequest(context, bill);
      await context.saveNotification({
        userId: bill.studentUserId,
        type: 'tuition_payment_request',
        title: 'Yêu cầu đóng học phí',
        message: `${bill.periodName || `Học phí tháng ${bill.month}`}: ${bill.totalAmount.toLocaleString('vi-VN')} đ`,
        linkPath: '/student/tuition',
        priority: 'urgent',
        metadata: { billId, paymentRequestId: saved.id },
      });
      return presentPaymentRequest(saved);
    });
  }

  /**
   * Tạo / cập nhật QR code mà KHÔNG cần học sinh có tài khoản.
   * Admin tự lấy QR rồi gửi qua Zalo / chia sẻ thủ công.
   * Nếu học sinh CÓ tài khoản thì vẫn gửi thêm thông báo in-app.
   */
  executeGenerateOnly(billId: string) {
    return this.persistence.transaction(async (context) => {
      const bill = await context.findBillById(billId);
      if (!bill) {
        throw new PaymentError('BILL_NOT_FOUND', 'Không tìm thấy hóa đơn học phí');
      }
      if (bill.status === 'Paid') {
        throw new PaymentError('BILL_ALREADY_PAID', 'Hóa đơn đã được xác nhận thanh toán');
      }

      const saved = await this.upsertRequest(context, bill);

      // Gửi thông báo in-app nếu học sinh có tài khoản
      if (bill.studentUserId) {
        await context.saveNotification({
          userId: bill.studentUserId,
          type: 'tuition_payment_request',
          title: 'Yêu cầu đóng học phí',
          message: `${bill.periodName || `Học phí tháng ${bill.month}`}: ${bill.totalAmount.toLocaleString('vi-VN')} đ`,
          linkPath: '/student/tuition',
          priority: 'urgent',
          metadata: { billId, paymentRequestId: saved.id },
        });
      }

      return presentPaymentRequest(saved);
    });
  }

  private async upsertRequest(context: PaymentTransactionContext, bill: TuitionBill) {
    const bank = this.config.getBankAccount();
    const now = new Date();
    let request = await context.findRequestByBillId(bill.id);
    // Nội dung theo mã Sale Order; đã báo chuyển khoản thì giữ nguyên nội dung phụ huynh đã dùng.
    const transferContent = await resolveTransferContent(
      context,
      bill,
      request?.transferContent,
      !!request && request.status !== 'pending',
    );
    const qrUrl = this.qrCode.build({ bank, amount: bill.totalAmount, transferContent });

    if (request) {
      request.reissue({ amount: bill.totalAmount, ...bank, transferContent, qrUrl, sentAt: now });
    } else {
      request = new TuitionPaymentRequest({
        billId: bill.id,
        amount: bill.totalAmount,
        ...bank,
        transferContent,
        qrUrl,
        status: 'pending',
        sentAt: now,
        claimedAt: null,
        reconciledAt: null,
      });
    }
    return context.saveRequest(request);
  }
}
