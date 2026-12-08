import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Đổi mã Sale Order (bill_code) của hóa đơn học phí sang định dạng YYMM + 6 số thứ tự trong tháng
 * (vd 2610000001). Chỉ đổi các mã chưa đúng định dạng (INV-…, rỗng); thứ tự theo thời điểm tạo,
 * nối tiếp số lớn nhất đã cấp theo định dạng mới trong cùng tháng nên chạy lại / chạy sau deploy đều an toàn.
 */
export class RenumberSaleOrderCodes1787140000000 implements MigrationInterface {
  name = 'RenumberSaleOrderCodes1787140000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      WITH bills AS (
        SELECT id, month, bill_code, created_at,
               RIGHT(SPLIT_PART(month, '-', 1), 2) || SPLIT_PART(month, '-', 2) AS prefix
        FROM "student_monthly_bills"
        WHERE month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'
      ),
      maxes AS (
        SELECT month, MAX(RIGHT(bill_code, 6)::int) AS max_seq
        FROM bills
        WHERE bill_code ~ ('^' || prefix || '[0-9]{6}$')
        GROUP BY month
      ),
      renumbered AS (
        SELECT b.id,
               b.prefix || LPAD((
                 COALESCE(m.max_seq, 0)
                 + ROW_NUMBER() OVER (PARTITION BY b.month ORDER BY b.created_at, b.bill_code, b.id)
               )::text, 6, '0') AS code
        FROM bills b
        LEFT JOIN maxes m ON m.month = b.month
        WHERE b.bill_code IS NULL OR b.bill_code !~ ('^' || b.prefix || '[0-9]{6}$')
      )
      UPDATE "student_monthly_bills" smb
      SET "bill_code" = r.code
      FROM renumbered r
      WHERE smb.id = r.id
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // Không khôi phục được mã cũ chính xác (mã backfill cũ chứa một phần UUID); trả về dạng INV-YYMM-NNNN.
    await queryRunner.query(`
      UPDATE "student_monthly_bills"
      SET "bill_code" = 'INV-' || LEFT(bill_code, 4) || '-' || LPAD(RIGHT(bill_code, 6)::int::text, 4, '0')
      WHERE bill_code ~ '^[0-9]{10}$'
    `);
  }
}
