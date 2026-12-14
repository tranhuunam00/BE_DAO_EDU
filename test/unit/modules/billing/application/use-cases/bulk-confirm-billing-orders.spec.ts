import {
  BillingPersistencePort,
  BillingTransactionContext,
} from '../../../../../../src/modules/billing/application/ports/billing-persistence.port';
import {
  BULK_CONFIRM_MAX_ORDERS,
  BulkConfirmBillingOrdersUseCase,
} from '../../../../../../src/modules/billing/application/use-cases/manage-payment-period.use-cases';

type Order = {
  id: string;
  type: 'tuition' | 'salary';
  ownerId: string;
  periodId: string;
  totalAmount: number;
  paidAmount: number;
  status: 'Paid' | 'Unpaid';
  paymentDate: Date | null;
  note: string | null;
  paymentMethod?: string | null;
  processedByUserId?: string | null;
  receiptCode?: string | null;
};

const NOW = new Date('2026-12-14T08:00:00.000Z');

function setup(orders: Order[], periodStatus: 'Active' | 'Closed' = 'Active') {
  const db = new Map(orders.map((o) => [o.id, { ...o }]));
  const context = {
    findPeriod: jest.fn().mockImplementation(async (id: string) =>
      id === 'period-1'
        ? {
            id: 'period-1',
            name: 'Tháng 11',
            type: 'tuition',
            month: '2026-11',
            startDate: '2026-11-01',
            endDate: '2026-11-30',
            status: periodStatus,
          }
        : null,
    ),
    findOrder: jest
      .fn()
      .mockImplementation(async (_type: string, id: string) =>
        db.has(id) ? { ...db.get(id)! } : null,
      ),
    saveOrder: jest.fn().mockImplementation(async (o: Order) => {
      db.set(o.id, { ...o });
    }),
    saveAudit: jest.fn().mockResolvedValue(undefined),
    resetPaymentRequest: jest.fn().mockResolvedValue(undefined),
  } as unknown as jest.Mocked<BillingTransactionContext>;
  const persistence = {
    transaction: jest.fn().mockImplementation(async (work) => work(context)),
  } as unknown as jest.Mocked<BillingPersistencePort>;
  const useCase = new BulkConfirmBillingOrdersUseCase(persistence, () => NOW);
  return { useCase, context, db };
}

const unpaid = (id: string, total: number, periodId = 'period-1'): Order => ({
  id,
  type: 'tuition',
  ownerId: `student-${id}`,
  periodId,
  totalAmount: total,
  paidAmount: 0,
  status: 'Unpaid',
  paymentDate: null,
  note: null,
});

describe('BulkConfirmBillingOrdersUseCase', () => {
  it('marks every selected order paid with exactly its total amount', async () => {
    const { useCase, db, context } = setup([
      unpaid('b1', 1200000),
      unpaid('b2', 2100000),
      unpaid('b3', 900000),
    ]);
    const result = await useCase.execute({
      periodId: 'period-1',
      actorId: 'admin-1',
      items: [
        { orderId: 'b1', paymentMethod: 'cash' },
        { orderId: 'b2', paymentMethod: 'bank_transfer' },
      ],
    });
    expect(result.succeeded).toEqual(['b1', 'b2']);
    expect(result.failed).toEqual([]);
    expect(db.get('b1')).toMatchObject({
      status: 'Paid',
      paidAmount: 1200000,
      paymentMethod: 'cash',
      processedByUserId: 'admin-1',
      paymentDate: NOW,
    });
    expect(db.get('b2')).toMatchObject({
      status: 'Paid',
      paidAmount: 2100000,
      paymentMethod: 'bank_transfer',
    });
    // Không chọn thì không bị đụng tới.
    expect(db.get('b3')).toMatchObject({ status: 'Unpaid', paidAmount: 0 });
    expect(context.saveAudit).toHaveBeenCalledTimes(2);
    expect(context.saveAudit).toHaveBeenCalledWith(
      expect.objectContaining({ event: 'PAYMENT_CONFIRMED', orderId: 'b1' }),
    );
  });

  it('never pays an order twice: already-paid orders are reported as failed', async () => {
    const paid: Order = {
      ...unpaid('b2', 500000),
      status: 'Paid',
      paidAmount: 500000,
      paymentDate: new Date('2026-12-01'),
      paymentMethod: 'bank_transfer',
      receiptCode: 'PT-261201-0001',
    };
    const { useCase, db, context } = setup([unpaid('b1', 100000), paid]);
    const result = await useCase.execute({
      periodId: 'period-1',
      actorId: 'admin-1',
      items: [
        { orderId: 'b1', paymentMethod: 'cash' },
        { orderId: 'b2', paymentMethod: 'cash' },
      ],
    });
    expect(result.succeeded).toEqual(['b1']);
    expect(result.failed).toEqual([
      { orderId: 'b2', message: 'Giao dịch đã được thanh toán' },
    ]);
    // Đơn đã thu giữ nguyên phương thức/ngày/phiếu thu cũ.
    expect(db.get('b2')).toMatchObject({
      paymentMethod: 'bank_transfer',
      receiptCode: 'PT-261201-0001',
    });
    expect(context.saveOrder).toHaveBeenCalledTimes(1);
  });

  it('processes a duplicated order id only once', async () => {
    const { useCase, context } = setup([unpaid('b1', 100000)]);
    const result = await useCase.execute({
      periodId: 'period-1',
      actorId: 'admin-1',
      items: [
        { orderId: 'b1', paymentMethod: 'cash' },
        { orderId: 'b1', paymentMethod: 'cash' },
      ],
    });
    expect(result.succeeded).toEqual(['b1']);
    expect(result.failed).toEqual([]);
    expect(context.saveOrder).toHaveBeenCalledTimes(1);
  });

  it('rejects orders that belong to another period', async () => {
    const { useCase, db } = setup([
      unpaid('b1', 100000),
      unpaid('other', 300000, 'period-2'),
    ]);
    const result = await useCase.execute({
      periodId: 'period-1',
      actorId: 'admin-1',
      items: [
        { orderId: 'b1', paymentMethod: 'cash' },
        { orderId: 'other', paymentMethod: 'cash' },
        { orderId: 'missing', paymentMethod: 'cash' },
      ],
    });
    expect(result.succeeded).toEqual(['b1']);
    expect(result.failed.map((f) => f.orderId)).toEqual(['other', 'missing']);
    expect(db.get('other')).toMatchObject({ status: 'Unpaid', paidAmount: 0 });
  });

  it('requires a payment method for every order', async () => {
    const { useCase, db } = setup([unpaid('b1', 100000)]);
    const result = await useCase.execute({
      periodId: 'period-1',
      actorId: 'admin-1',
      items: [{ orderId: 'b1', paymentMethod: '  ' }],
    });
    expect(result.succeeded).toEqual([]);
    expect(result.failed).toEqual([
      { orderId: 'b1', message: 'Phải chọn phương thức thanh toán' },
    ]);
    expect(db.get('b1')!.status).toBe('Unpaid');
  });

  it('refuses a closed period before touching any order', async () => {
    const { useCase, context } = setup([unpaid('b1', 100000)], 'Closed');
    await expect(
      useCase.execute({
        periodId: 'period-1',
        actorId: 'admin-1',
        items: [{ orderId: 'b1', paymentMethod: 'cash' }],
      }),
    ).rejects.toThrow('Không thể thay đổi giao dịch trong đợt đã khóa');
    expect(context.saveOrder).not.toHaveBeenCalled();
  });

  it('refuses an unknown period, empty selection, too many orders or bad date', async () => {
    const { useCase, context } = setup([unpaid('b1', 100000)]);
    const base = { actorId: 'admin-1', periodId: 'period-1' };
    await expect(
      useCase.execute({
        ...base,
        periodId: 'nope',
        items: [{ orderId: 'b1', paymentMethod: 'cash' }],
      }),
    ).rejects.toThrow('Không tìm thấy đợt thanh toán');
    await expect(useCase.execute({ ...base, items: [] })).rejects.toThrow(
      'Chưa chọn đơn nào',
    );
    await expect(
      useCase.execute({ ...base, items: undefined as any }),
    ).rejects.toThrow('Chưa chọn đơn nào');
    await expect(
      useCase.execute({
        ...base,
        items: Array.from({ length: BULK_CONFIRM_MAX_ORDERS + 1 }, (_, i) => ({
          orderId: `x${i}`,
          paymentMethod: 'cash',
        })),
      }),
    ).rejects.toThrow('tối đa');
    await expect(
      useCase.execute({
        ...base,
        paymentDate: 'not-a-date',
        items: [{ orderId: 'b1', paymentMethod: 'cash' }],
      }),
    ).rejects.toThrow('Ngày giao dịch không hợp lệ');
    expect(context.saveOrder).not.toHaveBeenCalled();
  });

  it('uses the chosen payment date for all orders', async () => {
    const { useCase, db } = setup([unpaid('b1', 100000), unpaid('b2', 200000)]);
    await useCase.execute({
      periodId: 'period-1',
      actorId: 'admin-1',
      paymentDate: '2026-12-10T03:00:00.000Z',
      items: [
        { orderId: 'b1', paymentMethod: 'cash' },
        { orderId: 'b2', paymentMethod: 'cash', note: 'Thu tại lớp' },
      ],
    });
    expect(db.get('b1')!.paymentDate).toEqual(
      new Date('2026-12-10T03:00:00.000Z'),
    );
    expect(db.get('b2')).toMatchObject({
      paymentDate: new Date('2026-12-10T03:00:00.000Z'),
      note: 'Thu tại lớp',
    });
  });
});
