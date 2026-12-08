import {
  PaymentPersistencePort,
  PaymentTransactionContext,
  TuitionBill,
} from '../../../../../src/modules/payments/application/ports/payment-persistence.port';
import {
  PaymentConfigPort,
  PaymentQrCodePort,
} from '../../../../../src/modules/payments/application/ports/payment-services.port';
import { PaymentLog } from '../../../../../src/modules/payments/domain/entities/payment-log';
import { TuitionPaymentRequest } from '../../../../../src/modules/payments/domain/entities/tuition-payment-request';
import { ClaimTuitionTransferUseCase } from '../../../../../src/modules/payments/application/use-cases/claim-tuition-transfer.use-case';
import { GetTransferInfoUseCase } from '../../../../../src/modules/payments/application/use-cases/get-transfer-info.use-case';
import { SendTuitionPaymentRequestUseCase } from '../../../../../src/modules/payments/application/use-cases/send-tuition-payment-request.use-case';
import {
  STATIC_TRANSFER_QR_PATH,
  StaticQrCodeAdapter,
} from '../../../../../src/modules/payments/infrastructure/services/static-qr-code.adapter';

describe('Payments application use cases', () => {
  const createContext = () => {
    const persistence = new InMemoryPaymentPersistence();
    persistence.bills.set('bill-1', {
      id: 'bill-1',
      month: '2026-06',
      totalAmount: 1250000,
      paidAmount: 0,
      status: 'Unpaid',
      paymentDate: null,
      note: null,
      studentUserId: 'student-user',
      periodName: 'Học phí tháng 6',
      studentName: 'Nguyễn Trần Trúc Lâm',
      billCode: '2606000007',
    });
    const config: PaymentConfigPort = {
      getBankAccount: () => ({
        bankCode: '970418',
        accountNumber: '2152486504',
        accountName: 'DAO EDU',
      }),
    };
    const qrCode: PaymentQrCodePort = {
      build: ({ transferContent }) => `https://qr.test/${transferContent}`,
    };
    return { persistence, config, qrCode };
  };

  it('uses the centre static transfer QR instead of an external QR service', async () => {
    const { persistence, config } = createContext();
    const result = await new SendTuitionPaymentRequestUseCase(
      persistence,
      config,
      new StaticQrCodeAdapter(),
    ).execute('bill-1');

    expect(result.qrUrl).toBe(STATIC_TRANSFER_QR_PATH);
    expect(result.amount).toBe(1250000);
  });

  it('creates a request and notification through ports', async () => {
    const { persistence, config, qrCode } = createContext();
    const useCase = new SendTuitionPaymentRequestUseCase(
      persistence,
      config,
      qrCode,
    );

    const result = await useCase.execute('bill-1');

    expect(result.status).toBe('pending');
    expect(result.transferContent).toBe('EDUCARE2606000007 NGUYEN TRAN TRUC LAM TT HOC PHI T6');
    expect(persistence.notifications).toHaveLength(1);
    expect(persistence.bills.get('bill-1')?.status).toBe('Unpaid');
  });

  it('gửi lại yêu cầu thanh toán giữ nguyên nội dung chuyển khoản đã sinh', async () => {
    const { persistence, config, qrCode } = createContext();
    const useCase = new SendTuitionPaymentRequestUseCase(persistence, config, qrCode);
    const first = await useCase.execute('bill-1');
    const second = await useCase.executeGenerateOnly('bill-1');
    expect(second.transferContent).toBe(first.transferContent);
  });

  it('records a student claim without marking the bill paid', async () => {
    const { persistence, config, qrCode } = createContext();
    await new SendTuitionPaymentRequestUseCase(
      persistence,
      config,
      qrCode,
    ).execute('bill-1');

    const result = await new ClaimTuitionTransferUseCase(persistence).execute({
      billId: 'bill-1',
      studentUserId: 'student-user',
    });

    expect(result.status).toBe('processing');
    expect(persistence.bills.get('bill-1')?.status).toBe('Unpaid');
    expect(persistence.paymentLogs[0].event).toBe('transfer_claimed');
  });

  it('thông báo cho mọi admin khi phụ huynh bấm "Tôi đã chuyển khoản", link mở đúng đợt thu đã lọc', async () => {
    const { persistence, config } = createContext();
    persistence.adminUserIds = ['admin-1', 'admin-2'];
    persistence.bills.set('bill-1', {
      ...persistence.bills.get('bill-1')!,
      periodId: 'period-6',
    });

    await new ClaimTuitionTransferUseCase(persistence, config).execute({
      billId: 'bill-1',
      studentUserId: 'student-user',
    });

    const adminNotifications = persistence.notifications.filter(
      (n) => n.type === 'tuition_transfer_claimed',
    );
    expect(adminNotifications.map((n) => n.userId)).toEqual(['admin-1', 'admin-2']);
    const [first] = adminNotifications;
    expect(first.priority).toBe('urgent');
    expect(first.title).toBe('Phụ huynh báo đã nộp học phí');
    expect(first.message).toContain('Nguyễn Trần Trúc Lâm');
    expect(first.message).toContain('1.250.000 đ');
    expect(first.message).toContain('EDUCARE2606000007');
    const link = new URL(`http://x${first.linkPath as string}`);
    expect(link.pathname).toBe('/admin/accounting');
    expect(link.searchParams.get('tab')).toBe('periods');
    expect(link.searchParams.get('periodId')).toBe('period-6');
    expect(link.searchParams.get('paymentFilter')).toBe('claimed');
    expect(link.searchParams.get('search')).toBe('Nguyễn Trần Trúc Lâm');
    expect(first.metadata).toMatchObject({ billId: 'bill-1', periodId: 'period-6', amount: 1250000 });
  });

  it('không gửi thông báo admin khi hóa đơn đã thanh toán, và không lỗi khi chưa có admin', async () => {
    const { persistence, config } = createContext();
    persistence.adminUserIds = ['admin-1'];
    persistence.bills.set('bill-1', { ...persistence.bills.get('bill-1')!, status: 'Paid' });
    await new ClaimTuitionTransferUseCase(persistence, config).execute({
      billId: 'bill-1',
      studentUserId: 'student-user',
    });
    expect(persistence.notifications).toHaveLength(0);

    persistence.adminUserIds = [];
    persistence.bills.set('bill-1', { ...persistence.bills.get('bill-1')!, status: 'Unpaid' });
    persistence.requests.clear();
    const result = await new ClaimTuitionTransferUseCase(persistence, config).execute({
      billId: 'bill-1',
      studentUserId: 'student-user',
    });
    expect(result.status).toBe('processing');
    expect(persistence.notifications).toHaveLength(0);
  });

  it('auto-creates a payment request with static QR config when student claims transfer without prior admin QR creation', async () => {
    const { persistence, config } = createContext();
    persistence.bills.set('bill-no-qr', {
      id: 'bill-no-qr',
      month: '2026-07',
      totalAmount: 1800000,
      paidAmount: 0,
      status: 'Unpaid',
      paymentDate: null,
      note: null,
      studentUserId: 'student-no-qr',
      periodName: 'Học phí tháng 7',
    });

    // Student claims directly without admin ever clicking "Lấy QR"
    const useCase = new ClaimTuitionTransferUseCase(persistence, config);
    const result = await useCase.execute({
      billId: 'bill-no-qr',
      studentUserId: 'student-no-qr',
    });

    expect(result.status).toBe('processing');
    expect(result.claimedAt).toBeDefined();
    expect(result.amount).toBe(1800000);
    expect(result.accountNumber).toBe('2152486504');
    expect(result.transferContent).toMatch(/^EDUCARE2607\d{6} TT HOC PHI T7$/);
    expect(persistence.bills.get('bill-no-qr')?.status).toBe('Unpaid');
    expect(persistence.requests.get('bill-no-qr')).toBeDefined();
    expect(persistence.requests.get('bill-no-qr')?.status).toBe('processing');
    expect(persistence.paymentLogs.at(-1)?.event).toBe('transfer_claimed');
  });

  it('nội dung CK = EDUCARE + mã Sale Order của hóa đơn + tên + TT HOC PHI T{tháng}', async () => {
    const { persistence, config } = createContext();
    const info = await new GetTransferInfoUseCase(persistence, config).execute({
      billId: 'bill-1', actorRole: 'STUDENT', actorUserId: 'student-user',
    });
    expect(info.transferContent).toBe('EDUCARE2606000007 NGUYEN TRAN TRUC LAM TT HOC PHI T6');
  });

  it('PH chưa báo chuyển khoản: nội dung cũ được cập nhật theo mã Sale Order', async () => {
    const { persistence, config } = createContext();
    const useCase = new GetTransferInfoUseCase(persistence, config);
    await useCase.execute({ billId: 'bill-1', actorRole: 'ADMIN', actorUserId: 'admin' });
    const request = persistence.requests.get('bill-1')!;
    request.assignTransferContent('EDUCARE2606000001 NGUYEN TRAN TRUC LAM TT HOC PHI 6');
    await persistence.saveRequest(request);

    const info = await useCase.execute({ billId: 'bill-1', actorRole: 'STUDENT', actorUserId: 'student-user' });
    expect(info.transferContent).toBe('EDUCARE2606000007 NGUYEN TRAN TRUC LAM TT HOC PHI T6');
  });

  it('PH đã báo chuyển khoản: giữ nguyên nội dung cũ để đối soát', async () => {
    const { persistence, config } = createContext();
    const useCase = new GetTransferInfoUseCase(persistence, config);
    await useCase.execute({ billId: 'bill-1', actorRole: 'ADMIN', actorUserId: 'admin' });
    const request = persistence.requests.get('bill-1')!;
    request.assignTransferContent('EDUCARE2606000001 NGUYEN TRAN TRUC LAM TT HOC PHI 6');
    await persistence.saveRequest(request);
    await new ClaimTuitionTransferUseCase(persistence, config).execute({ billId: 'bill-1', studentUserId: 'student-user' });

    const info = await useCase.execute({ billId: 'bill-1', actorRole: 'ADMIN', actorUserId: 'admin' });
    expect(info.status).toBe('processing');
    expect(info.transferContent).toBe('EDUCARE2606000001 NGUYEN TRAN TRUC LAM TT HOC PHI 6');
  });

  it('PERFORMANCE BENCHMARK: claims 500 static QR tuition transfer requests within SLA 250ms', async () => {
    const { persistence, config } = createContext();
    const useCase = new ClaimTuitionTransferUseCase(persistence, config);

    // Seed 500 bills without prior QR
    for (let i = 1; i <= 500; i++) {
      persistence.bills.set(`bill-bulk-${i}`, {
        id: `bill-bulk-${i}`,
        month: '2026-07',
        totalAmount: 1000000 + i * 1000,
        paidAmount: 0,
        status: 'Unpaid',
        paymentDate: null,
        note: null,
        studentUserId: `student-bulk-${i}`,
        periodName: 'Học phí tháng 7',
      });
    }

    const t0 = performance.now();
    for (let i = 1; i <= 500; i++) {
      await useCase.execute({
        billId: `bill-bulk-${i}`,
        studentUserId: `student-bulk-${i}`,
      });
    }
    const duration = performance.now() - t0;

    // SLA benchmark limit: 500 operations in < 250ms
    expect(duration).toBeLessThan(250);
    expect(persistence.requests.size).toBe(500);
  });
});

class InMemoryPaymentPersistence
  extends PaymentPersistencePort
  implements PaymentTransactionContext
{
  bills = new Map<string, TuitionBill>();
  requests = new Map<string, TuitionPaymentRequest>();
  paymentLogs: PaymentLog[] = [];
  notifications: Array<Record<string, unknown>> = [];

  transaction<T>(
    work: (context: PaymentTransactionContext) => Promise<T>,
  ): Promise<T> {
    return work(this);
  }

  async findRequestDetailsByBillId(billId: string) {
    const request = this.requests.get(billId);
    const bill = this.bills.get(billId);
    if (!request || !bill) return null;
    return {
      request: request.toPrimitives(),
      studentUserId: bill.studentUserId,
      logs: this.paymentLogs.filter(
        (log) => log.paymentRequestId === request.id,
      ),
    };
  }

  private transferSeq = 0;
  async nextTransferSequence() {
    this.transferSeq += 1;
    return this.transferSeq;
  }

  async findBillById(id: string) {
    return this.bills.get(id) || null;
  }

  async findRequestByBillId(billId: string) {
    return this.requests.get(billId) || null;
  }

  async saveRequest(request: TuitionPaymentRequest) {
    const primitives = request.toPrimitives();
    if (!primitives.id) {
      primitives.id = `request-${this.requests.size + 1}`;
      request = new TuitionPaymentRequest(primitives);
    }
    this.requests.set(request.billId, request);
    return request;
  }

  async listPaymentLogs(paymentRequestId: string) {
    return this.paymentLogs.filter(
      (log) => log.paymentRequestId === paymentRequestId,
    );
  }

  async savePaymentLog(log: PaymentLog) {
    const saved = {
      ...log,
      id: log.id || `log-${this.paymentLogs.length + 1}`,
      createdAt: log.createdAt || new Date(),
    };
    this.paymentLogs.push(saved);
    return saved;
  }

  async saveNotification(input: Record<string, unknown>) {
    this.notifications.push(input);
  }

  adminUserIds: string[] = [];
  async listActiveAdminUserIds() {
    return [...this.adminUserIds];
  }
}
