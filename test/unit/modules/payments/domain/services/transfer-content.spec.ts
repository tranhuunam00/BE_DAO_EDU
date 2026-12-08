import {
  buildTransferContent,
  isGeneratedTransferContent,
  toBankText,
} from '../../../../../../src/modules/payments/domain/services/transfer-content';

describe('transfer content (nội dung chuyển khoản QR tĩnh)', () => {
  it('đúng mẫu EDUCARE{YY}{MM}{STT} TÊN KHÔNG DẤU TT HOC PHI {tháng}', () => {
    expect(buildTransferContent({ sequence: 68, billMonth: '2026-11', studentName: 'Nguyễn Trần Trúc Lâm' })).toBe(
      'EDUCARE2611000068 NGUYEN TRAN TRUC LAM TT HOC PHI 11',
    );
  });

  it('bỏ dấu, đổi đ/Đ thành D, bỏ ký tự đặc biệt', () => {
    expect(toBankText("Đặng Thị Ánh-Dương (bé Su)")).toBe('DANG THI ANH DUONG BE SU');
  });

  it('cắt tên dài để nội dung không vượt giới hạn ngân hàng', () => {
    const content = buildTransferContent({ sequence: 1, billMonth: '2026-01', studentName: 'A'.repeat(200) });
    expect(content.length).toBeLessThanOrEqual(75);
    expect(content.endsWith('TT HOC PHI 1')).toBe(true);
  });

  it('không có tên vẫn sinh được nội dung', () => {
    expect(buildTransferContent({ sequence: 5, billMonth: '2026-12', studentName: null })).toBe('EDUCARE2612000005 TT HOC PHI 12');
  });

  it('nhận diện nội dung đã sinh theo mẫu mới', () => {
    expect(isGeneratedTransferContent('EDUCARE2611000068 X')).toBe(true);
    expect(isGeneratedTransferContent('DAOHP123456789ABC')).toBe(false);
    expect(isGeneratedTransferContent(null)).toBe(false);
  });
});
