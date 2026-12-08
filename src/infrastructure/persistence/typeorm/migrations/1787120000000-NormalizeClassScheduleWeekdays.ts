import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Bộ sinh lịch chỉ hiểu Mon..Sun. Lịch lưu dạng "Monday" sẽ không sinh được buổi nào,
 * nên chuẩn hóa dữ liệu cũ về dạng ngắn. Idempotent.
 */
export class NormalizeClassScheduleWeekdays1787120000000 implements MigrationInterface {
  name = 'NormalizeClassScheduleWeekdays1787120000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      UPDATE "class_schedules"
         SET "weekday" = CASE lower(left(trim("weekday"), 3))
           WHEN 'mon' THEN 'Mon' WHEN 'tue' THEN 'Tue' WHEN 'wed' THEN 'Wed'
           WHEN 'thu' THEN 'Thu' WHEN 'fri' THEN 'Fri' WHEN 'sat' THEN 'Sat'
           WHEN 'sun' THEN 'Sun' ELSE "weekday" END
       WHERE "weekday" NOT IN ('Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun')
    `);
  }

  async down(): Promise<void> {
    // Không hoàn tác: dạng ngắn là dạng chuẩn duy nhất mà ứng dụng sử dụng.
  }
}
