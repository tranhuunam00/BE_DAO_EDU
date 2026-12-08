import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Đánh dấu buổi học được tạo/sửa thủ công (học bù, đổi giáo viên/phòng/giờ).
 * Khi sinh lại lịch từ lịch cố định, các buổi này được giữ nguyên thay vì bị xóa/ghi đè.
 */
export class AddIsManualToClassSessions1787110000000 implements MigrationInterface {
  name = 'AddIsManualToClassSessions1787110000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "class_sessions" ADD COLUMN IF NOT EXISTS "is_manual" boolean NOT NULL DEFAULT false`,
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "class_sessions" DROP COLUMN IF EXISTS "is_manual"`);
  }
}
