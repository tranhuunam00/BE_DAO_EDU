import {
  buildTransferContent,
  isGeneratedTransferContent,
  toBankText,
} from '../../../../../../src/modules/payments/domain/services/transfer-content';

describe('transfer content (nội dung chuyển khoản QR tĩnh)', () => {
  it('đúng mẫu EDUCARE{mã Sale Order} TÊN KHÔNG DẤU TT HOC PHI T{tháng}', () => {
    expect(
      buildTransferContent({ saleOrderCode: '2610000038', billMonth: '2026-10', studentName: 'Đào Quang Huy' }),
    ).toBe('EDUCARE2610000038 DAO QUANG HUY TT HOC PHI T10');
    expect(
      buildTransferContent({ saleOrderCode: '2611000068', billMonth: '2026-11', studentName: 'Nguyễn Trần Trúc Lâm' }),
    ).toBe('EDUCARE2611000068 NGUYEN TRAN TRUC LAM TT HOC PHI T11');
  });

  it('tháng một chữ số không có số 0 đứng trước (T1 … T9)', () => {
    expect(buildTransferContent({ saleOrderCode: '2601000001', billMonth: '2026-01', studentName: 'An' })).toBe(
      'EDUCARE2601000001 AN TT HOC PHI T1',
    );
  });

  it('hóa đơn chưa có mã Sale Order mới (mã INV- cũ): dùng YYMM + số thứ tự dự phòng', () => {
    expect(
      buildTransferContent({ saleOrderCode: 'INV-2611-0042', sequence: 68, billMonth: '2026-11', studentName: 'Lâm' }),
    ).toBe('EDUCARE2611000068 LAM TT HOC PHI T11');
    expect(buildTransferContent({ saleOrderCode: null, sequence: 5, billMonth: '2026-12', studentName: null })).toBe(
      'EDUCARE2612000005 TT HOC PHI T12',
    );
  });

  it('bỏ dấu, đổi đ/Đ thành D, bỏ ký tự đặc biệt', () => {
    expect(toBankText('Đặng Thị Ánh-Dương (bé Su)')).toBe('DANG THI ANH DUONG BE SU');
  });

  it('cắt tên dài để nội dung không vượt giới hạn ngân hàng', () => {
    const content = buildTransferContent({ saleOrderCode: '2601000001', billMonth: '2026-01', studentName: 'A'.repeat(200) });
    expect(content.length).toBeLessThanOrEqual(75);
    expect(content.endsWith('TT HOC PHI T1')).toBe(true);
  });

  it('nhận diện nội dung đã sinh tự động', () => {
    expect(isGeneratedTransferContent('EDUCARE2611000068 X')).toBe(true);
    expect(isGeneratedTransferContent('DAOHP123456789ABC')).toBe(false);
    expect(isGeneratedTransferContent(null)).toBe(false);
  });

  it('PERFORMANCE BENCHMARK: sinh 10.000 nội dung trong SLA 300ms', () => {
    const t0 = performance.now();
    for (let i = 1; i <= 10_000; i++) {
      buildTransferContent({
        saleOrderCode: `2610${String(i).padStart(6, '0')}`,
        billMonth: '2026-10',
        studentName: 'Nguyễn Trần Trúc Lâm',
      });
    }
    expect(performance.now() - t0).toBeLessThan(300);
  });
});
