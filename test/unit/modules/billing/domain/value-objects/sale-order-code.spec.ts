import { BillingError } from '../../../../../../src/modules/billing/domain/errors/billing.error';
import { SaleOrderCode } from '../../../../../../src/modules/billing/domain/value-objects/sale-order-code';

/**
 * Mã Sale Order / Receipt ID của hóa đơn học phí: YY (năm) + MM (tháng của đợt thu)
 * + 6 chữ số thứ tự lần lượt theo từng hóa đơn trong tháng. Ví dụ 2610000001.
 */
describe('SaleOrderCode', () => {
  it('ghép YY + MM của tháng đợt thu + số thứ tự 6 chữ số', () => {
    expect(SaleOrderCode.format('2026-10', 1)).toBe('2610000001');
    expect(SaleOrderCode.format('2026-10', 6)).toBe('2610000006');
    expect(SaleOrderCode.format('2026-11', 42)).toBe('2611000042');
    expect(SaleOrderCode.format('2027-01', 999999)).toBe('2701999999');
  });

  it('prefix là YYMM của tháng đợt thu', () => {
    expect(SaleOrderCode.prefix('2026-10')).toBe('2610');
    expect(SaleOrderCode.prefix('2030-02')).toBe('3002');
  });

  it('số tiếp theo = số lớn nhất đã cấp trong tháng + 1, bắt đầu từ 1', () => {
    expect(SaleOrderCode.nextSequence('2026-10', null)).toBe(1);
    expect(SaleOrderCode.nextSequence('2026-10', '2610000041')).toBe(42);
  });

  it('bỏ qua mã cũ dạng INV-… hoặc mã của tháng khác khi tính số tiếp theo', () => {
    expect(SaleOrderCode.nextSequence('2026-10', 'INV-2610-0041')).toBe(1);
    expect(SaleOrderCode.nextSequence('2026-10', '2609000041')).toBe(1);
  });

  it('nhận diện đúng mã theo định dạng mới', () => {
    expect(SaleOrderCode.isValid('2610000001')).toBe(true);
    expect(SaleOrderCode.isValid('INV-2610-0001')).toBe(false);
    expect(SaleOrderCode.isValid('261000001')).toBe(false);
    expect(SaleOrderCode.isValid('2613000001')).toBe(false);
  });

  it.each([
    ['2026-13', 1],
    ['2026-1', 1],
    ['', 1],
    ['2026-10', 0],
    ['2026-10', 1000000],
    ['2026-10', 1.5],
  ])('từ chối tháng %s / số thứ tự %s không hợp lệ', (month, seq) => {
    expect(() => SaleOrderCode.format(month, seq)).toThrow(BillingError);
  });

  it('PERFORMANCE BENCHMARK: cấp 20.000 mã liên tiếp trong SLA 200ms', () => {
    const t0 = performance.now();
    let last: string | null = null;
    for (let i = 0; i < 20_000; i++) {
      last = SaleOrderCode.format('2026-10', SaleOrderCode.nextSequence('2026-10', last));
    }
    const duration = performance.now() - t0;
    expect(last).toBe('2610020000');
    expect(duration).toBeLessThan(200);
  });
});
