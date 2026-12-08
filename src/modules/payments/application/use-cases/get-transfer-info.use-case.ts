import { TuitionPaymentRequest } from '../../domain/entities/tuition-payment-request';
import { PaymentError } from '../../domain/errors/payment.error';
import { isGeneratedTransferContent } from '../../domain/services/transfer-content';
import { presentPaymentRequest } from '../payment-presenter';
import { PaymentPersistencePort } from '../ports/payment-persistence.port';
import { PaymentConfigPort } from '../ports/payment-services.port';
import { resolveTransferContent } from '../transfer-content.resolver';

/** Ảnh QR tĩnh của trung tâm (FE: public/qr_daogroup.png). */
const STATIC_QR = '/qr_daogroup.png';

/**
 * Thông tin chuyển khoản (kèm nội dung CK tự sinh) để phụ huynh sao chép khi thanh toán bằng QR tĩnh.
 * - Học sinh chỉ xem được hóa đơn của mình.
 * - Hóa đơn chưa có yêu cầu thanh toán: tạo yêu cầu "pending" (không gửi thông báo).
 * - Yêu cầu còn nội dung kiểu cũ và chưa báo chuyển khoản: đổi sang nội dung mới.
 * - Nội dung đã sinh thì giữ nguyên.
 */
export class GetTransferInfoUseCase {
  constructor(
    private readonly persistence: PaymentPersistencePort,
    private readonly config?: PaymentConfigPort,
  ) {}

  execute(input: { billId: string; actorRole: string; actorUserId: string }) {
    return this.persistence.transaction(async (context) => {
      const bill = await context.findBillById(input.billId);
      if (!bill || (input.actorRole === 'STUDENT' && bill.studentUserId !== input.actorUserId)) {
        throw new PaymentError('PAYMENT_REQUEST_NOT_FOUND', 'Không tìm thấy hóa đơn hợp lệ');
      }

      let request = await context.findRequestByBillId(bill.id, true);
      if (!request) {
        const bank = this.config?.getBankAccount() ?? {
          bankCode: '970407',
          accountNumber: '8888383999',
          accountName: 'CONG TY CO PHAN DAOGROUP',
        };
        request = new TuitionPaymentRequest({
          billId: bill.id,
          amount: bill.totalAmount,
          ...bank,
          transferContent: await resolveTransferContent(context, bill, null),
          qrUrl: STATIC_QR,
          status: 'pending',
          sentAt: new Date(),
          claimedAt: null,
          reconciledAt: null,
        });
        request = await context.saveRequest(request);
      } else if (!isGeneratedTransferContent(request.transferContent) && request.status === 'pending') {
        request.assignTransferContent(await resolveTransferContent(context, bill, request.transferContent));
        request = await context.saveRequest(request);
      }

      const logs = request.id ? await context.listPaymentLogs(request.id) : [];
      return presentPaymentRequest(request, logs);
    });
  }
}
