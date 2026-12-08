import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager, In, MoreThanOrEqual } from 'typeorm';
import { ClassOrmEntity } from '../../../../infrastructure/persistence/typeorm/entities/class.orm-entity';
import { SessionStatus } from '../../../../domain/value-objects/session-status.enum';
import { ClassScheduleOrmEntity } from '../../../../infrastructure/persistence/typeorm/entities/class-schedule.orm-entity';
import { ClassSessionOrmEntity } from '../../../../infrastructure/persistence/typeorm/entities/class-session.orm-entity';
import { ClassStudentOrmEntity } from '../../../../infrastructure/persistence/typeorm/entities/class-student.orm-entity';
import { StudentAttendanceOrmEntity } from '../../../../infrastructure/persistence/typeorm/entities/student-attendance.orm-entity';
import { StudentOrmEntity } from '../../../../infrastructure/persistence/typeorm/entities/student.orm-entity';
import { NotificationLogOrmEntity } from '../../../../infrastructure/persistence/typeorm/entities/notification-log.orm-entity';
import {
  AcademicsPersistencePort,
  EnrollmentResult,
} from '../../application/ports/academics-persistence.port';
import { AcademicError } from '../../domain/errors/academic.error';
import { ScheduleAllocation } from '../../domain/services/schedule-conflict.policy';
import { AttendanceDeletionGuard } from '../../domain/services/attendance-deletion-guard.service';

@Injectable()
export class TypeOrmAcademicsPersistenceAdapter
  implements AcademicsPersistencePort
{
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  async findRecurringAllocations(
    excludeClassId?: string,
  ): Promise<ScheduleAllocation[]> {
    const qb = this.dataSource
      .getRepository(ClassScheduleOrmEntity)
      .createQueryBuilder('schedule')
      .innerJoin(ClassOrmEntity, 'class', 'class.id = schedule.class_id')
      .select([
        'schedule.id AS id',
        'schedule.weekday AS weekday',
        'schedule.start_time AS "startTime"',
        'schedule.end_time AS "endTime"',
        'schedule.room_id AS "roomId"',
        'class.main_teacher_id AS "teacherId"',
        'class.start_date AS "startDate"',
        'class.finish_date AS "finishDate"',
      ])
      .where("class.status IN ('Planning', 'Active')");

    if (excludeClassId) {
      qb.andWhere('class.id != :excludeClassId', { excludeClassId });
    }
    return qb.getRawMany<ScheduleAllocation>();
  }

  async findSessionAllocations(
    date: string,
    excludeSessionId?: string,
  ): Promise<ScheduleAllocation[]> {
    const qb = this.dataSource
      .getRepository(ClassSessionOrmEntity)
      .createQueryBuilder('session')
      .where('session.date = :date', { date })
      .andWhere("session.status NOT IN (:...cancelledStatuses)", { cancelledStatuses: [SessionStatus.CANCELLED, 'Canceled'] });

    if (excludeSessionId) {
      qb.andWhere('session.id != :excludeSessionId', { excludeSessionId });
    }
    
    const sessions = await qb.getMany();
    const allocations: ScheduleAllocation[] = [];
    
    for (const s of sessions) {
      const base = { id: s.id, date: s.date, startTime: s.startTime, endTime: s.endTime };
      if (s.roomId) allocations.push({ ...base, roomId: s.roomId });
      if (s.teacherId) allocations.push({ ...base, teacherId: s.teacherId });
      if (s.assistantId) allocations.push({ ...base, teacherId: s.assistantId });
    }
    
    return allocations;
  }

  enrollStudent(
    classId: string,
    studentId: string,
    joinedDate: string,
  ): Promise<EnrollmentResult> {
    return this.runInTransaction(async (manager) => {
      const classEntity = await manager.findOne(ClassOrmEntity, {
        where: { id: classId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!classEntity) {
        throw new AcademicError('CLASS_NOT_FOUND', 'Class not found.');
      }
      const student = await manager.findOne(StudentOrmEntity, {
        where: { id: studentId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!student) {
        throw new AcademicError('STUDENT_NOT_FOUND', 'Student not found.');
      }

      const repository = manager.getRepository(ClassStudentOrmEntity);
      let enrollment = await repository.findOne({
        where: { classId, studentId },
        lock: { mode: 'pessimistic_write' },
      });
      if (enrollment?.status === 'Active') {
        if (student.status !== 'Studying') {
          student.status = 'Studying';
          await manager.save(student);
        }
        return this.toEnrollmentResult(enrollment, false);
      }

      if (classEntity.maxSize !== null) {
        const activeCount = await repository.count({
          where: { classId, status: 'Active' },
        });
        if (activeCount >= classEntity.maxSize) {
          throw new AcademicError('CLASS_FULL', 'Class is full.');
        }
      }

      const reactivated = Boolean(enrollment);
      enrollment ??= repository.create({ classId, studentId });
      enrollment.status = 'Active';
      enrollment.joinedDate = joinedDate;
      enrollment.droppedDate = null;
      enrollment = await repository.save(enrollment);

      student.status = 'Studying';
      await manager.save(student);
      await this.createFutureAttendance(
        manager,
        classId,
        studentId,
        joinedDate,
      );
      return this.toEnrollmentResult(enrollment, reactivated);
    });
  }

  removeStudent(
    classId: string,
    studentId: string,
    effectiveDate: string,
  ): Promise<void> {
    return this.runInTransaction(async (manager) => {
      const dateRegex = /^\d{4}-\d{2}-\d{2}$/;
      if (!effectiveDate || !dateRegex.test(effectiveDate) || isNaN(Date.parse(effectiveDate))) {
        throw new AcademicError('INVALID_DATE_FORMAT', 'Định dạng ngày kích không hợp lệ.');
      }

      const repository = manager.getRepository(ClassStudentOrmEntity);
      const enrollment = await repository.findOne({
        where: { classId, studentId, status: 'Active' },
        lock: { mode: 'pessimistic_write' },
      });
      if (!enrollment) {
        throw new AcademicError('STUDENT_NOT_FOUND', 'Học sinh không ở trạng thái hoạt động trong lớp này.');
      }

      if (enrollment.joinedDate && effectiveDate < enrollment.joinedDate) {
        throw new AcademicError('DROPPED_DATE_BEFORE_JOINED_DATE', 'Ngày rời lớp không được trước ngày học sinh tham gia lớp.');
      }

      const classEntity = await manager.findOne(ClassOrmEntity, { where: { id: classId } });
      if (classEntity?.finishDate && effectiveDate > classEntity.finishDate) {
        throw new AcademicError('DROPPED_DATE_AFTER_FINISH_DATE', 'Ngày rời lớp không được sau ngày kết thúc lớp học.');
      }

      const billedSessions = await manager.find(ClassSessionOrmEntity, {
        where: { classId, date: MoreThanOrEqual(effectiveDate) },
      });
      if (billedSessions.length > 0) {
        const billedAtt = await manager.find(StudentAttendanceOrmEntity, {
          where: { classSessionId: In(billedSessions.map(s => s.id)), studentId },
        });
        const conflict = billedAtt.find(a => a.billId != null);
        if (conflict) {
          const conflictSession = billedSessions.find(s => s.id === conflict.classSessionId);
          const cDate = conflictSession?.date ? conflictSession.date.slice(0, 10) : '';
          throw new AcademicError(
            'CANNOT_DROP_STUDENT_BILLED_CONFLICT',
            `Không thể chọn ngày kích trước buổi học ngày ${cDate} vì đã được xuất hóa đơn thu học phí.`,
          );
        }
      }

      enrollment.status = 'Dropped';
      enrollment.droppedDate = effectiveDate;
      await repository.save(enrollment);

      const activeClasses = await repository.count({
        where: { studentId, status: 'Active' },
      });
      if (activeClasses === 0) {
        const student = await manager.findOne(StudentOrmEntity, {
          where: { id: studentId },
          lock: { mode: 'pessimistic_write' },
        });
        if (student) {
          student.status = 'Waiting for class';
          await manager.save(student);
        }
      }

      const sessions = await manager.find(ClassSessionOrmEntity, {
        where: {
          classId,
          attendanceLocked: false,
          date: MoreThanOrEqual(effectiveDate),
        },
      });
      const futureSessionIds = sessions.map((session) => session.id);
      if (futureSessionIds.length > 0) {
        const attendances = await manager.find(StudentAttendanceOrmEntity, {
          where: {
            classSessionId: In(futureSessionIds),
            studentId,
          },
        });

        const safeAttendanceIds =
          AttendanceDeletionGuard.filterSafeFutureAttendanceToDelete(
            studentId,
            effectiveDate,
            sessions,
            attendances,
          );

        if (safeAttendanceIds.length > 0) {
          const deleteResult = await manager.delete(StudentAttendanceOrmEntity, {
            id: In(safeAttendanceIds),
          });

          await manager.getRepository(NotificationLogOrmEntity).save({
            notificationId: null,
            userId: null,
            eventType: 'DELETE',
            notificationType: 'CLASS',
            title: `Tự động xóa ${deleteResult.affected || 0} buổi điểm danh tương lai khi học sinh thôi học lớp`,
            metadata: {
              classId,
              studentId,
              effectiveDate,
              deletedCount: deleteResult.affected || 0,
              source: 'auto_remove_future_attendance',
            },
          });
        }
      }
    });
  }

  private async createFutureAttendance(
    manager: EntityManager,
    classId: string,
    studentId: string,
    joinedDate: string,
  ): Promise<void> {
    const sessions = await manager
      .getRepository(ClassSessionOrmEntity)
      .createQueryBuilder('session')
      .where('session.class_id = :classId', { classId })
      .andWhere('session.date >= :joinedDate', { joinedDate })
      .andWhere('session.attendance_locked = false')
      .getMany();
    const attendance = manager.getRepository(StudentAttendanceOrmEntity);
    let createdCount = 0;
    for (const session of sessions) {
      const exists = await attendance.findOne({
        where: { classSessionId: session.id, studentId },
      });
      if (!exists) {
        await attendance.save(
          attendance.create({
            classSessionId: session.id,
            studentId,
            isPresent: false,
          }),
        );
        createdCount++;
      }
    }

    if (createdCount > 0) {
      await manager.getRepository(NotificationLogOrmEntity).save({
        notificationId: null,
        userId: null,
        eventType: 'CREATE',
        notificationType: 'CLASS',
        title: `Tự động sinh ${createdCount} buổi điểm danh tương lai cho học sinh khi vào lớp`,
        metadata: {
          classId,
          studentId,
          joinedDate,
          createdCount,
          source: 'auto_generate_future_attendance',
        },
      });
    }
  }

  private toEnrollmentResult(
    enrollment: ClassStudentOrmEntity,
    reactivated: boolean,
  ): EnrollmentResult {
    return {
      id: enrollment.id,
      classId: enrollment.classId,
      studentId: enrollment.studentId,
      status: enrollment.status,
      joinedDate: enrollment.joinedDate,
      reactivated,
    };
  }

  async createAdhocSession(
    classId: string,
    date: string,
    startTime: string,
    endTime: string,
    roomId: string | null,
    teacherId: string | null,
    assistantId: string | null,
  ): Promise<any> {
    return this.runInTransaction(async (manager) => {
      const session = manager.create(ClassSessionOrmEntity, {
        classId,
        roomId,
        teacherId,
        assistantId,
        date,
        startTime,
        endTime,
        status: SessionStatus.SCHEDULED,
        attendanceLocked: false,
        isManual: true, // buổi học bù: giữ nguyên khi sinh lại lịch tự động
      });
      const saved = await manager.save(ClassSessionOrmEntity, session);

      const enrolled = await manager.find(ClassStudentOrmEntity, {
        where: { classId, status: 'Active' },
      });
      // Chỉ học sinh đang trong lớp vào ngày của buổi học (đã vào lớp và chưa rời lớp).
      const activeStudents = enrolled.filter(
        (cs) =>
          (!cs.joinedDate || cs.joinedDate <= date) &&
          (!cs.droppedDate || date < cs.droppedDate),
      );

      if (activeStudents.length > 0) {
        const attendances = activeStudents.map((cs) =>
          manager.create(StudentAttendanceOrmEntity, {
            classSessionId: saved.id,
            studentId: cs.studentId,
            isPresent: false,
          }),
        );
        await manager.save(StudentAttendanceOrmEntity, attendances);
      }

      return saved;
    });
  }

  updateStudentJoinedDate(
    classId: string,
    studentId: string,
    joinedDate: string,
  ): Promise<{ message: string; deletedCount: number; createdCount: number }> {
    return this.runInTransaction(async (manager) => {
      const dateRegex = /^\d{4}-\d{2}-\d{2}$/;
      if (!joinedDate || !dateRegex.test(joinedDate) || isNaN(Date.parse(joinedDate))) {
        throw new AcademicError('INVALID_DATE_FORMAT', 'Định dạng ngày tham gia không hợp lệ.');
      }

      const classStudent = await manager.findOne(ClassStudentOrmEntity, {
        where: { classId, studentId, status: 'Active' },
        lock: { mode: 'pessimistic_write' },
      });
      if (!classStudent) {
        throw new AcademicError('STUDENT_NOT_FOUND', 'Học sinh không ở trạng thái hoạt động trong lớp này.');
      }

      const classEntity = await manager.findOne(ClassOrmEntity, { where: { id: classId } });
      if (classEntity?.finishDate && joinedDate > classEntity.finishDate) {
        throw new AcademicError('JOINED_DATE_AFTER_FINISH_DATE', 'Ngày vào lớp không được sau ngày kết thúc lớp học.');
      }

      classStudent.joinedDate = joinedDate;
      await manager.save(classStudent);
      const { createdCount, deletedCount } = await this.syncAttendanceToJoinedDate(
        manager,
        classId,
        studentId,
        joinedDate,
        classStudent.droppedDate ?? null,
      );

      return {
        message: 'Cập nhật ngày tham gia lớp thành công!',
        deletedCount,
        createdCount,
      };
    });
  }

  updateAllStudentsJoinedDate(
    classId: string,
    joinedDate: string,
  ): Promise<{
    message: string;
    affectedStudents: number;
    deletedCount: number;
    createdCount: number;
  }> {
    return this.runInTransaction(async (manager) => {
      const dateRegex = /^\d{4}-\d{2}-\d{2}$/;
      if (!joinedDate || !dateRegex.test(joinedDate) || isNaN(Date.parse(joinedDate))) {
        throw new AcademicError('INVALID_DATE_FORMAT', 'Định dạng ngày tham gia không hợp lệ.');
      }

      const classEntity = await manager.findOne(ClassOrmEntity, { where: { id: classId } });
      if (classEntity?.finishDate && joinedDate > classEntity.finishDate) {
        throw new AcademicError('JOINED_DATE_AFTER_FINISH_DATE', 'Ngày vào lớp không được sau ngày kết thúc lớp học.');
      }

      const classStudents = await manager.find(ClassStudentOrmEntity, {
        where: { classId, status: 'Active' },
        lock: { mode: 'pessimistic_write' },
      });
      if (classStudents.length === 0) {
        return {
          message: 'Không có học sinh nào hoạt động trong lớp này.',
          affectedStudents: 0,
          deletedCount: 0,
          createdCount: 0,
        };
      }

      for (const cs of classStudents) {
        cs.joinedDate = joinedDate;
      }
      await manager.save(ClassStudentOrmEntity, classStudents);

      let createdCount = 0;
      let deletedCount = 0;
      for (const cs of classStudents) {
        const r = await this.syncAttendanceToJoinedDate(manager, classId, cs.studentId, joinedDate, cs.droppedDate ?? null);
        createdCount += r.createdCount;
        deletedCount += r.deletedCount;
      }

      return {
        message: 'Cập nhật ngày tham gia lớp cho toàn bộ học sinh thành công!',
        affectedStudents: classStudents.length,
        deletedCount,
        createdCount,
      };
    });
  }

  updateStudentDroppedDate(classId: string, studentId: string, droppedDate: string): Promise<{ message: string }> {
    return this.runInTransaction(async (manager) => {
      const dateRegex = /^\d{4}-\d{2}-\d{2}$/;
      if (!droppedDate || !dateRegex.test(droppedDate) || isNaN(Date.parse(droppedDate))) {
        throw new AcademicError('INVALID_DATE_FORMAT', 'Định dạng ngày kích không hợp lệ.');
      }

      const classStudent = await manager.findOne(ClassStudentOrmEntity, {
        where: { classId, studentId, status: 'Dropped' },
        lock: { mode: 'pessimistic_write' },
      });
      if (!classStudent) {
        throw new AcademicError('STUDENT_NOT_FOUND', 'Học sinh không ở trạng thái bị kích trong lớp này.');
      }
      if (classStudent.joinedDate && droppedDate < classStudent.joinedDate) {
        throw new AcademicError('DROPPED_DATE_BEFORE_JOINED_DATE', 'Ngày rời lớp không được trước ngày học sinh tham gia lớp.');
      }

      const classEntity = await manager.findOne(ClassOrmEntity, { where: { id: classId } });
      if (classEntity?.finishDate && droppedDate > classEntity.finishDate) {
        throw new AcademicError('DROPPED_DATE_AFTER_FINISH_DATE', 'Ngày rời lớp không được sau ngày kết thúc lớp học.');
      }

      const billedSessions = await manager.find(ClassSessionOrmEntity, {
        where: { classId, date: MoreThanOrEqual(droppedDate) },
      });
      if (billedSessions.length > 0) {
        const billedAtt = await manager.find(StudentAttendanceOrmEntity, {
          where: { classSessionId: In(billedSessions.map((s) => s.id)), studentId },
        });
        const conflict = billedAtt.find((a) => a.billId != null);
        if (conflict) {
          const conflictSession = billedSessions.find((s) => s.id === conflict.classSessionId);
          const cDate = conflictSession?.date ? conflictSession.date.slice(0, 10) : '';
          throw new AcademicError(
            'CANNOT_DROP_STUDENT_BILLED_CONFLICT',
            `Không thể chọn ngày kích trước buổi học ngày ${cDate} vì đã được xuất hóa đơn thu học phí.`,
          );
        }
      }

      classStudent.droppedDate = droppedDate;
      await manager.save(classStudent);
      return { message: 'Cập nhật ngày rời lớp thành công!' };
    });
  }

  /**
   * Đồng bộ điểm danh theo ngày vào lớp mới (chỉ đụng tới buổi CHƯA khóa điểm danh):
   * - tạo dòng điểm danh còn thiếu cho các buổi từ ngày vào lớp (và trước ngày rời lớp nếu có);
   * - xóa dòng điểm danh "trống" của các buổi trước ngày vào lớp: chưa tính tiền, không có mặt,
   *   không lý do/ghi chú/đánh giá/chấm công. Dòng có dữ liệu được giữ nguyên.
   */
  private async syncAttendanceToJoinedDate(
    manager: EntityManager,
    classId: string,
    studentId: string,
    joinedDate: string,
    droppedDate: string | null,
  ): Promise<{ createdCount: number; deletedCount: number }> {
    const sessions = await manager.find(ClassSessionOrmEntity, {
      where: { classId, attendanceLocked: false },
    });
    const sessionIds = sessions.map((s) => s.id);
    if (sessionIds.length === 0) return { createdCount: 0, deletedCount: 0 };

    const attendanceRepo = manager.getRepository(StudentAttendanceOrmEntity);
    const existing = await attendanceRepo.find({
      where: { studentId, classSessionId: In(sessionIds) },
    });
    const bySession = new Map(existing.map((a) => [a.classSessionId, a]));

    const toCreate: StudentAttendanceOrmEntity[] = [];
    const toDelete: string[] = [];
    for (const session of sessions) {
      const inWindow =
        session.date >= joinedDate && (!droppedDate || session.date < droppedDate);
      const att = bySession.get(session.id);
      if (inWindow && !att && session.status !== SessionStatus.CANCELLED) {
        toCreate.push(attendanceRepo.create({ classSessionId: session.id, studentId, isPresent: false }));
      }
      if (
        !inWindow &&
        session.date < joinedDate &&
        att &&
        att.billId == null &&
        !att.isPresent &&
        !att.verifyMethod &&
        !att.isLate &&
        !(att.reason && att.reason.trim()) &&
        !(att.note && att.note.trim()) &&
        (att.evaluationScore === null || att.evaluationScore === undefined || att.evaluationScore === '') &&
        !(att.evaluationComment && att.evaluationComment.trim())
      ) {
        toDelete.push(att.id);
      }
    }
    if (toCreate.length) await attendanceRepo.save(toCreate);
    if (toDelete.length) await attendanceRepo.delete({ id: In(toDelete) });
    return { createdCount: toCreate.length, deletedCount: toDelete.length };
  }

  /**
   * Transaction READ COMMITTED; tính nhất quán dựa vào khóa pessimistic_write trên các dòng liên quan.
   * (Tên cũ "runSerializable" gây hiểu nhầm: chưa từng chạy ở mức SERIALIZABLE.)
   */
  private runInTransaction<T>(work: (manager: EntityManager) => Promise<T>): Promise<T> {
    return this.dataSource.transaction('READ COMMITTED', work);
  }

}
