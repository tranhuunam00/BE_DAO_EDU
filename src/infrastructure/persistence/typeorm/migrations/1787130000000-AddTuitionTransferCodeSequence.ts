import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Số thứ tự cho mã nội dung chuyển khoản học phí (EDUCARE{YY}{MM}{000001}).
 * Dùng sequence của Postgres để không bao giờ trùng, kể cả khi nhiều phụ huynh mở cùng lúc.
 */
export class AddTuitionTransferCodeSequence1787130000000 implements MigrationInterface {
  name = 'AddTuitionTransferCodeSequence1787130000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE SEQUENCE IF NOT EXISTS "tuition_transfer_code_seq" START 1`);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP SEQUENCE IF EXISTS "tuition_transfer_code_seq"`);
  }
}
