import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  NotFoundException,
  Param,
  Post,
  Put,
  Query,
  Request,
  UseGuards,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../infrastructure/security/jwt-auth.guard';
import { RolesGuard } from '../../infrastructure/security/roles.guard';
import { Roles } from '../../infrastructure/security/roles.decorator';
import { Role } from '../../domain/value-objects/role.enum';
import { SessionStatus } from '../../domain/value-objects/session-status.enum';
import { InjectRepository } from '@nestjs/typeorm';
import { Between, DataSource, Repository, In, MoreThanOrEqual } from 'typeorm';
import { InjectDataSource } from '@nestjs/typeorm';
import { ClassOrmEntity } from '../../infrastructure/persistence/typeorm/entities/class.orm-entity';
import { ClassScheduleOrmEntity } from '../../infrastructure/persistence/typeorm/entities/class-schedule.orm-entity';
import { ClassSessionOrmEntity } from '../../infrastructure/persistence/typeorm/entities/class-session.orm-entity';
import { ClassStudentOrmEntity } from '../../infrastructure/persistence/typeorm/entities/class-student.orm-entity';
import { StudentAttendanceOrmEntity } from '../../infrastructure/persistence/typeorm/entities/student-attendance.orm-entity';
import { CourseOrmEntity } from '../../infrastructure/persistence/typeorm/entities/course.orm-entity';
import { StudentOrmEntity } from '../../infrastructure/persistence/typeorm/entities/student.orm-entity';
import { TeacherOrmEntity } from '../../infrastructure/persistence/typeorm/entities/teacher.orm-entity';
import { CreateClassDto, UpdateClassDto, SaveEvaluationsDto, CreateAdhocSessionDto, GenerateSessionsDto } from '../../application/dtos/class.dto';
import { AssignmentOrmEntity } from '../../infrastructure/persistence/typeorm/entities/assignment.orm-entity';
import { NotificationOrmEntity } from '../../infrastructure/persistence/typeorm/entities/notification.orm-entity';
import { NotificationLogOrmEntity } from '../../infrastructure/persistence/typeorm/entities/notification-log.orm-entity';
import { LeaveRequestOrmEntity } from '../../infrastructure/persistence/typeorm/entities/leave-request.orm-entity';
import { GetHolidayDatesUseCase } from '../../modules/academics/application/use-cases/manage-holidays.use-cases';
import { AcademicError } from '../../modules/academics/domain/errors/academic.error';
import {
  CheckRecurringScheduleConflictsUseCase,
  CheckSessionScheduleConflictUseCase,
} from '../../modules/academics/application/use-cases/check-schedule-conflicts.use-case';
import {
  EnrollStudentUseCase,
  RemoveStudentFromClassUseCase,
} from '../../modules/academics/application/use-cases/manage-enrollment.use-cases';
import { CreateAdhocSessionUseCase } from '../../modules/academics/application/use-cases/create-adhoc-session.use-case';
import {
  UpdateStudentJoinedDateUseCase,
  UpdateAllStudentsJoinedDateUseCase,
  UpdateStudentDroppedDateUseCase,
} from '../../modules/academics/application/use-cases/update-student-joined-date.use-case';
import { AttendanceDeletionGuard } from '../../modules/academics/domain/services/attendance-deletion-guard.service';
import { TimekeepingLogOrmEntity } from '../../infrastructure/persistence/typeorm/entities/timekeeping-log.orm-entity';
import { TimekeepingMatcher, DomainClassSession, TimekeepingLog } from '../../modules/timekeeping/domain/services/timekeeping-matcher';
import { StudentSessionEvaluationOrmEntity } from '../../infrastructure/persistence/typeorm/entities/student-session-evaluation.orm-entity';

function parseDateSafely(dateStr: string | null | undefined): Date | null {
  if (!dateStr) return null;
  const trimmed = dateStr.trim();
  if (/^\d{4}$/.test(trimmed)) {
    return new Date(`${trimmed}-01-01T00:00:00.000Z`);
  }
  const date = new Date(trimmed);
  if (isNaN(date.getTime())) {
    return null;
  }
  return date;
}

function hasScheduleOverlap(schedules: { weekday: string; startTime: string; endTime: string }[]): boolean {
  for (let i = 0; i < schedules.length; i++) {
    for (let j = i + 1; j < schedules.length; j++) {
      const a = schedules[i];
      const b = schedules[j];
      if (a.weekday === b.weekday) {
        if (a.startTime < b.endTime && b.startTime < a.endTime) {
          return true;
        }
      }
    }
  }
  return false;
}

function validateSchedules(
  schedules: { weekday: string; startTime: string; endTime: string }[],
): void {
  if (schedules.length === 0) {
    throw new ConflictException(
      'Lop hoc phai co it nhat mot lich hoc co dinh.',
    );
  }

  const weekdays = new Set(['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']);
  const timePattern = /^([01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/;

  for (const schedule of schedules) {
    if (!weekdays.has(schedule.weekday)) {
      throw new ConflictException('Thu trong tuan khong hop le.');
    }
    if (
      !timePattern.test(schedule.startTime) ||
      !timePattern.test(schedule.endTime)
    ) {
      throw new ConflictException('Gio hoc phai co dinh dang HH:mm.');
    }
    if (schedule.startTime >= schedule.endTime) {
      throw new ConflictException('Gio ket thuc phai sau gio bat dau.');
    }
  }

  if (hasScheduleOverlap(schedules)) {
    throw new ConflictException(
      'Lich hoc dinh ky bi trung thoi gian tren cung mot thu.',
    );
  }
}

@ApiTags('Classes')
@ApiBearerAuth()
@Controller('classes')
@UseGuards(JwtAuthGuard, RolesGuard)
export class ClassController {
  constructor(
    @InjectRepository(ClassOrmEntity)
    private readonly classRepo: Repository<ClassOrmEntity>,
    @InjectRepository(ClassScheduleOrmEntity)
    private readonly scheduleRepo: Repository<ClassScheduleOrmEntity>,
    @InjectRepository(ClassSessionOrmEntity)
    private readonly sessionRepo: Repository<ClassSessionOrmEntity>,
    @InjectRepository(ClassStudentOrmEntity)
    private readonly classStudentRepo: Repository<ClassStudentOrmEntity>,
    @InjectRepository(StudentAttendanceOrmEntity)
    private readonly attendanceRepo: Repository<StudentAttendanceOrmEntity>,
    @InjectRepository(CourseOrmEntity)
    private readonly courseRepo: Repository<CourseOrmEntity>,
    @InjectRepository(StudentOrmEntity)
    private readonly studentRepo: Repository<StudentOrmEntity>,
    @InjectRepository(TeacherOrmEntity)
    private readonly teacherRepo: Repository<TeacherOrmEntity>,
    @InjectRepository(AssignmentOrmEntity)
    private readonly assignmentRepo: Repository<AssignmentOrmEntity>,
    @InjectRepository(NotificationOrmEntity)
    private readonly notificationRepo: Repository<NotificationOrmEntity>,
    private readonly getHolidayDates: GetHolidayDatesUseCase,
    private readonly checkRecurringScheduleConflicts: CheckRecurringScheduleConflictsUseCase,
    private readonly checkSessionScheduleConflict: CheckSessionScheduleConflictUseCase,
    private readonly enrollStudentUseCase: EnrollStudentUseCase,
    private readonly removeStudentUseCase: RemoveStudentFromClassUseCase,
    private readonly createAdhocSessionUseCase: CreateAdhocSessionUseCase,
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly updateStudentJoinedDateUseCase?: UpdateStudentJoinedDateUseCase,
    private readonly updateAllStudentsJoinedDateUseCase?: UpdateAllStudentsJoinedDateUseCase,
    private readonly updateStudentDroppedDateUseCase?: UpdateStudentDroppedDateUseCase,
  ) { }

  @Get()
  @Roles(Role.ADMIN, Role.TEACHER)
  @ApiOperation({ summary: 'Lấy danh sách Lớp học' })
  async findAll(
    @Request() req?: any,
    @Query('page') page = 1,
    @Query('limit') limit = 20,
    @Query('search') search?: string,
    @Query('status') status?: string,
    @Query('centerId') centerId?: string,
    @Query('courseId') courseId?: string,
  ) {
    let teacherClassIds: string[] | null = null;
    if (req?.user?.role?.toUpperCase() === 'TEACHER') {
      const teacher = await this.teacherRepo.findOne({
        where: { userId: req.user.sub },
      });
      if (!teacher) {
        return { classes: [], total: 0, page: Number(page), limit: Number(limit) };
      }

      const sessionClasses = await this.sessionRepo
        .createQueryBuilder('session')
        .select('DISTINCT session.class_id', 'classId')
        .where('session.teacher_id = :teacherId OR session.assistant_id = :teacherId', { teacherId: teacher.id })
        .getRawMany<{ classId: string }>();

      const classIdSet = new Set(sessionClasses.map((row: any) => row.classId || row.class_id).filter(Boolean));

      const teacherClasses = await this.classRepo.find({
        where: [
          { mainTeacherId: teacher.id },
          { assistantId: teacher.id },
        ],
        select: { id: true },
      });
      teacherClasses.forEach(c => classIdSet.add(c.id));

      if (classIdSet.size === 0) {
        return { classes: [], total: 0, page: Number(page), limit: Number(limit) };
      }

      teacherClassIds = Array.from(classIdSet);
    }

    const qb = this.classRepo.createQueryBuilder('c')
      .leftJoinAndSelect('c.course', 'course')
      .leftJoinAndSelect('c.courseLevel', 'level')
      .leftJoinAndSelect('c.mainTeacher', 'teacher')
      .leftJoinAndSelect('c.assistant', 'assistant')
      .leftJoinAndSelect('c.center', 'center');

    if (teacherClassIds) {
      qb.andWhere('c.id IN (:...teacherClassIds)', { teacherClassIds });
    }

    if (search) {
      qb.andWhere('(c.class_name ILIKE :s OR c.class_code ILIKE :s)', { s: `%${search}%` });
    }
    if (status) qb.andWhere('c.status = :status', { status });
    if (centerId) qb.andWhere('c.center_id = :centerId', { centerId });
    if (courseId) qb.andWhere('c.course_id = :courseId', { courseId });

    qb.orderBy('c.created_at', 'DESC');
    const total = await qb.getCount();
    const classes = await qb.skip((page - 1) * limit).take(limit).getMany();

    const classIds = classes.map(c => c.id);
    let counts: { classId: string; count: number }[] = [];
    if (classIds.length > 0) {
      const countsRaw = await this.dataSource.getRepository(ClassStudentOrmEntity)
        .createQueryBuilder('cs')
        .select('cs.class_id', 'classId')
        .addSelect('COUNT(cs.id)', 'count')
        .where('cs.class_id IN (:...classIds)', { classIds })
        .andWhere('cs.status = :status', { status: 'Active' })
        .groupBy('cs.class_id')
        .getRawMany();
      counts = countsRaw.map(r => ({
        classId: r.classId,
        count: parseInt(r.count, 10),
      }));
    }

    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const oneWeekLater = new Date(today.getTime() + 7 * 24 * 60 * 60 * 1000);
    oneWeekLater.setHours(23, 59, 59, 999);

    const classesWithEndingSoon = classes.map(c => {
      let isEndingSoon = false;
      if (c.status === 'Active' && c.finishDate) {
        const finish = new Date(c.finishDate);
        isEndingSoon = finish >= today && finish <= oneWeekLater;
      }
      const countObj = counts.find(item => item.classId === c.id);
      return {
        ...c,
        isEndingSoon,
        studentCount: countObj ? countObj.count : 0
      };
    });

    return { classes: classesWithEndingSoon, total, page: Number(page), limit: Number(limit) };
  }

  @Get(':id')
  @Roles(Role.ADMIN, Role.TEACHER)
  @ApiOperation({ summary: 'Lấy chi tiết Lớp học' })
  async findOne(@Request() req: any, @Param('id') id?: string) {
    const classId = typeof req === 'string' ? req : id!;
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(classId)) {
      throw new NotFoundException(`Không tìm thấy lớp học với mã: ${classId}`);
    }

    const classEntity = await this.classRepo.findOne({
      where: { id: classId },
      relations: { course: true, courseLevel: true, mainTeacher: true, assistant: true, center: true },
    });

    if (!classEntity) {
      throw new NotFoundException(`Không tìm thấy lớp học với mã: ${classId}`);
    }

    const userObj = typeof req === 'object' && req ? req.user : null;
    if (userObj?.role?.toUpperCase() === 'TEACHER') {
      const teacher = await this.teacherRepo.findOne({
        where: { userId: userObj.sub },
      });
      if (!teacher) {
        throw new ForbiddenException('Không tìm thấy thông tin giáo viên.');
      }
      const isMain = classEntity.mainTeacherId === teacher.id;
      const isAssistant = classEntity.assistantId === teacher.id;
      if (!isMain && !isAssistant) {
        const sessionCount = await this.sessionRepo.count({
          where: [
            { classId, teacherId: teacher.id },
            { classId, assistantId: teacher.id },
          ],
        });
        if (sessionCount === 0) {
          throw new ForbiddenException('Bạn không có quyền truy cập lớp học này.');
        }
      }
    }

    const schedules = await this.scheduleRepo.find({
      where: { classId },
      relations: { room: true },
      order: { weekday: 'ASC' },
    });
    const students = await this.classStudentRepo.find({
      where: { classId },
      relations: { student: { user: true } },
      order: { joinedDate: 'ASC' },
    });

    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const oneWeekLater = new Date(today.getTime() + 7 * 24 * 60 * 60 * 1000);
    oneWeekLater.setHours(23, 59, 59, 999);

    let isEndingSoon = false;
    if (classEntity.status === 'Active' && classEntity.finishDate) {
      const finish = new Date(classEntity.finishDate);
      isEndingSoon = finish >= today && finish <= oneWeekLater;
    }

    return { ...classEntity, schedules, students, isEndingSoon };
  }

  @Post()
  @Roles(Role.ADMIN, Role.TEACHER)
  @ApiOperation({ summary: 'Tạo Lớp học mới' })
  async create(@Body() dto: CreateClassDto) {
    validateSchedules(dto.schedules ?? []);
    if (!dto.schedules || dto.schedules.length === 0) {
      throw new ConflictException('Lớp học phải có ít nhất một lịch học cố định.');
    }

    if (dto.schedules && hasScheduleOverlap(dto.schedules)) {
      throw new ConflictException('Lịch học định kỳ bị trùng thời gian trên cùng một thứ.');
    }

    const classStart = parseDateSafely(dto.startDate);
    const classFinish = parseDateSafely(dto.finishDate);

    if (classStart && classFinish && classStart > classFinish) {
      throw new ConflictException('Ngày kết thúc phải sau ngày khai giảng.');
    }

    if (dto.courseId && classStart) {
      const course = await this.courseRepo.findOne({ where: { id: dto.courseId } });
      if (course && course.year) {
        const courseStart = parseDateSafely(course.year);
        if (courseStart && classStart < courseStart) {
          const readableDate = course.year.includes('-')
            ? course.year.split('-').reverse().join('/')
            : `01/01/${course.year}`;
          throw new ConflictException(
            `Ngày khai giảng của lớp học không được trước ngày bắt đầu của chương trình học (${readableDate}).`
          );
        }
      }
    }

    await this.runAcademic(() =>
      this.checkRecurringScheduleConflicts.execute(
        (dto.schedules ?? []).map((schedule) => ({
          weekday: schedule.weekday,
          startTime: schedule.startTime,
          endTime: schedule.endTime,
          roomId: schedule.roomId ?? null,
          teacherId: dto.mainTeacherId ?? null,
          startDate: dto.startDate,
          finishDate: dto.finishDate,
        })),
      ),
    );

    const existsCode = await this.classRepo.createQueryBuilder('c')
      .where('LOWER(c.class_code) = LOWER(:code)', { code: dto.classCode.trim() })
      .getOne();
    if (existsCode) {
      throw new ConflictException('Mã lớp học này đã tồn tại.');
    }

    const existsName = await this.classRepo.createQueryBuilder('c')
      .where('LOWER(c.class_name) = LOWER(:name)', { name: dto.className.trim() })
      .getOne();
    if (existsName) {
      throw new ConflictException('Tên lớp học này đã tồn tại.');
    }

    const classEntity = this.classRepo.create({
      courseId: dto.courseId,
      courseLevelId: dto.courseLevelId,
      classCode: dto.classCode,
      className: dto.className,
      upgradeFromClassId: dto.upgradeFromClassId || null,
      typeOfClass: dto.typeOfClass || null,
      defaultHours: dto.defaultHours || null,
      status: dto.status || 'Planning',
      startDate: dto.startDate || null,
      finishDate: dto.finishDate || null,
      syllabusBy: dto.syllabusBy || null,
      maxSize: dto.maxSize || null,
      skipHolidays: dto.skipHolidays || false,
      description: dto.description || null,
      mainTeacherId: dto.mainTeacherId || null,
      assistantId: dto.assistantId || null,
      assignedTo: dto.assignedTo || null,
      csoName: dto.csoName || null,
      centerId: dto.centerId || null,
    });

    const saved = await this.classRepo.save(classEntity);

    // Create schedules — bulk insert
    if (dto.schedules && dto.schedules.length > 0) {
      const schedules = dto.schedules.map((s) =>
        this.scheduleRepo.create({
          classId: saved.id,
          roomId: s.roomId || null,
          weekday: s.weekday,
          startTime: s.startTime,
          endTime: s.endTime,
          durationMins: s.durationMins || null,
        }),
      );
      await this.scheduleRepo.save(schedules);
    }

    // If startDate is set and status is Active, generate sessions
    if (saved.startDate && (saved.status === 'Active')) {
      await this.generateSessions(saved.id);
    }

    return this.findOne(saved.id);
  }

  @Put(':id')
  @Roles(Role.ADMIN, Role.TEACHER)
  @ApiOperation({ summary: 'Cập nhật Lớp học' })
  async update(@Param('id') id: string, @Body() dto: UpdateClassDto, @Request() req: any) {
    await this.assertCanManageClass(req, id);
    const classEntity = await this.classRepo.findOneOrFail({ where: { id } });
    const previousStatus = classEntity.status;

    if (dto.schedules !== undefined) {
      validateSchedules(dto.schedules);
    }

    // Validate unique classCode and className
    if (dto.classCode !== undefined) {
      const existsCode = await this.classRepo.createQueryBuilder('c')
        .where('LOWER(c.class_code) = LOWER(:code)', { code: dto.classCode.trim() })
        .andWhere('c.id != :id', { id })
        .getOne();
      if (existsCode) {
        throw new ConflictException('Mã lớp học này đã tồn tại.');
      }
    }

    if (dto.className !== undefined) {
      const existsName = await this.classRepo.createQueryBuilder('c')
        .where('LOWER(c.class_name) = LOWER(:name)', { name: dto.className.trim() })
        .andWhere('c.id != :id', { id })
        .getOne();
      if (existsName) {
        throw new ConflictException('Tên lớp học này đã tồn tại.');
      }
    }

    if (dto.schedules && hasScheduleOverlap(dto.schedules)) {
      throw new ConflictException('Lịch học định kỳ bị trùng thời gian trên cùng một thứ.');
    }

    const finalCourseId = dto.courseId !== undefined ? dto.courseId : classEntity.courseId;
    const finalStartDate = dto.startDate !== undefined ? dto.startDate : classEntity.startDate;
    const finalFinishDate = dto.finishDate !== undefined ? dto.finishDate : classEntity.finishDate;

    const classStart = parseDateSafely(finalStartDate);
    const classFinish = parseDateSafely(finalFinishDate);

    if (classStart && classFinish && classStart > classFinish) {
      throw new ConflictException('Ngày kết thúc phải sau ngày khai giảng.');
    }

    if (finalCourseId && classStart) {
      const course = await this.courseRepo.findOne({ where: { id: finalCourseId } });
      if (course && course.year) {
        const courseStart = parseDateSafely(course.year);
        if (courseStart && classStart < courseStart) {
          const readableDate = course.year.includes('-')
            ? course.year.split('-').reverse().join('/')
            : `01/01/${course.year}`;
          throw new ConflictException(
            `Ngày khai giảng của lớp học không được trước ngày bắt đầu của chương trình học (${readableDate}).`
          );
        }
      }
    }

    if (
      dto.schedules !== undefined ||
      dto.mainTeacherId !== undefined ||
      dto.startDate !== undefined ||
      dto.finishDate !== undefined
    ) {
      const schedules =
        dto.schedules ??
        (await this.scheduleRepo.find({ where: { classId: id } }));
      await this.runAcademic(() =>
        this.checkRecurringScheduleConflicts.execute(
          schedules.map((schedule) => ({
            weekday: schedule.weekday,
            startTime: schedule.startTime,
            endTime: schedule.endTime,
            roomId: schedule.roomId ?? null,
            teacherId:
              dto.mainTeacherId !== undefined
                ? dto.mainTeacherId || null
                : classEntity.mainTeacherId,
            startDate: finalStartDate,
            finishDate: finalFinishDate,
          })),
          id,
        ),
      );
    }

    if (dto.courseId !== undefined) classEntity.courseId = dto.courseId;
    if (dto.courseLevelId !== undefined) classEntity.courseLevelId = dto.courseLevelId;
    if (dto.classCode !== undefined) classEntity.classCode = dto.classCode;
    if (dto.className !== undefined) classEntity.className = dto.className;
    if (dto.upgradeFromClassId !== undefined) classEntity.upgradeFromClassId = dto.upgradeFromClassId || null;
    if (dto.typeOfClass !== undefined) classEntity.typeOfClass = dto.typeOfClass || null;
    if (dto.defaultHours !== undefined) classEntity.defaultHours = dto.defaultHours || null;
    if (dto.status !== undefined) classEntity.status = dto.status;
    if (dto.startDate !== undefined) classEntity.startDate = dto.startDate || null;
    if (dto.finishDate !== undefined) classEntity.finishDate = dto.finishDate || null;
    if (dto.syllabusBy !== undefined) classEntity.syllabusBy = dto.syllabusBy || null;
    if (dto.maxSize !== undefined) classEntity.maxSize = dto.maxSize || null;
    if (dto.skipHolidays !== undefined) classEntity.skipHolidays = dto.skipHolidays;
    if (dto.description !== undefined) classEntity.description = dto.description || null;
    if (dto.mainTeacherId !== undefined) classEntity.mainTeacherId = dto.mainTeacherId || null;
    if (dto.assistantId !== undefined) classEntity.assistantId = dto.assistantId || null;
    if (dto.assignedTo !== undefined) classEntity.assignedTo = dto.assignedTo || null;
    if (dto.csoName !== undefined) classEntity.csoName = dto.csoName || null;
    if (dto.centerId !== undefined) classEntity.centerId = dto.centerId || null;

    await this.classRepo.save(classEntity);
    const hasExistingSessions =
      (await this.sessionRepo.count({ where: { classId: id } })) > 0;
    const statusChanged =
      dto.status !== undefined && previousStatus !== classEntity.status;

    // Sync teacher to all future unlocked sessions if mainTeacherId is updated
    if (dto.mainTeacherId !== undefined) {
      const todayStr = new Date().toISOString().split('T')[0];
      await this.sessionRepo
        .createQueryBuilder()
        .update(ClassSessionOrmEntity)
        .set({ teacherId: dto.mainTeacherId || null })
        .where('class_id = :classId', { classId: id })
        .andWhere('date >= :today', { today: todayStr })
        .andWhere('attendance_locked = false')
        .andWhere('wage_id IS NULL')
        .execute();
    }

    // Sync assistant to all future unlocked sessions if assistantId is updated
    if (dto.assistantId !== undefined) {
      const todayStr = new Date().toISOString().split('T')[0];
      await this.sessionRepo
        .createQueryBuilder()
        .update(ClassSessionOrmEntity)
        .set({ assistantId: dto.assistantId || null })
        .where('class_id = :classId', { classId: id })
        .andWhere('date >= :today', { today: todayStr })
        .andWhere('attendance_locked = false')
        .andWhere('assistant_wage_id IS NULL')
        .execute();
    }

    // Sync schedules if provided
    if (dto.schedules !== undefined) {
      await this.scheduleRepo.delete({ classId: id });
      for (const s of dto.schedules) {
        const schedule = this.scheduleRepo.create({
          classId: id,
          roomId: s.roomId || null,
          weekday: s.weekday,
          startTime: s.startTime,
          endTime: s.endTime,
          durationMins: s.durationMins || null,
        });
        await this.scheduleRepo.save(schedule);
      }

      // Regenerate future sessions
      await this.regenerateFutureSessions(id);
    } else {
      // If schedules weren't updated, but status/startDate/finishDate/skipHolidays changed, regenerate future sessions
      const dateOrHolidayChanged = (classEntity.status === 'Active' || hasExistingSessions) && (
        dto.startDate !== undefined ||
        dto.finishDate !== undefined ||
        dto.skipHolidays !== undefined
      );

      if (statusChanged || dateOrHolidayChanged) {
        await this.regenerateFutureSessions(id);
      }
    }

    return this.findOne(id);
  }

  // ========= Class Students =========

  @Post(':id/students')
  @Roles(Role.ADMIN, Role.TEACHER)
  @ApiOperation({ summary: 'Thêm Học sinh vào Lớp' })
  async addStudent(
    @Param('id') classId: string,
    @Body() body: { studentId?: string; studentIds?: string[] },
    @Request() req: any,
  ) {
    await this.assertCanManageClass(req, classId);
    if (body.studentIds) {
      const results = [];
      for (const studentId of body.studentIds) {
        const saved = await this.runAcademic(() =>
          this.enrollStudentUseCase.execute(classId, studentId),
        );
        await this.notifyStudentAboutOpenAssignments(classId, studentId);
        results.push(saved);
      }
      return results;
    } else {
      if (!body.studentId) {
        throw new BadRequestException('studentId or studentIds must be provided');
      }
      const saved = await this.runAcademic(() =>
        this.enrollStudentUseCase.execute(classId, body.studentId!),
      );
      await this.notifyStudentAboutOpenAssignments(classId, body.studentId!);
      return saved;
    }
  }

  @Delete(':id/students/:studentId')
  @Roles(Role.ADMIN, Role.TEACHER)
  @ApiOperation({ summary: 'Kick Học sinh khỏi Lớp (Dropped)' })
  async removeStudent(
    @Param('id') classId: string,
    @Param('studentId') studentId: string,
    @Query('droppedDate') droppedDateQuery?: string,
    @Body() body?: { droppedDate?: string },
    @Request() req?: any,
  ) {
    await this.assertCanManageClass(req, classId);
    const effectiveDate = body?.droppedDate || droppedDateQuery;
    await this.runAcademic(() =>
      this.removeStudentUseCase.execute(classId, studentId, effectiveDate),
    );

    // Automatically regenerate future sessions starting today to remove the dropped student
    await this.regenerateFutureSessions(classId, effectiveDate || false);

    return { message: 'Học sinh đã được chuyển sang trạng thái Dropped' };
  }

  @Put(':id/students/:studentId/joined-date')
  @Roles(Role.ADMIN, Role.TEACHER)
  @ApiOperation({ summary: 'Chỉnh sửa ngày tham gia lớp của học sinh và đồng bộ điểm danh' })
  async updateStudentJoinedDate(
    @Param('id') classId: string,
    @Param('studentId') studentId: string,
    @Body() body: { joinedDate: string },
    @Request() req: any,
  ) {
    await this.assertCanManageClass(req, classId);
    if (!body?.joinedDate) {
      throw new BadRequestException('joinedDate is required');
    }
    if (!this.updateStudentJoinedDateUseCase) {
      throw new BadRequestException('Tính năng đang được khởi tạo.');
    }
    return this.runAcademic(() =>
      this.updateStudentJoinedDateUseCase!.execute(classId, studentId, body.joinedDate),
    );
  }

  @Put(':id/students/joined-date')
  @Roles(Role.ADMIN, Role.TEACHER)
  @ApiOperation({ summary: 'Cập nhật ngày tham gia lớp cho toàn bộ học sinh và đồng bộ điểm danh' })
  async updateAllStudentsJoinedDate(
    @Param('id') classId: string,
    @Body() body: { joinedDate: string },
    @Request() req: any,
  ) {
    await this.assertCanManageClass(req, classId);
    if (!body?.joinedDate) {
      throw new BadRequestException('joinedDate is required');
    }
    if (!this.updateAllStudentsJoinedDateUseCase) {
      throw new BadRequestException('Tính năng đang được khởi tạo.');
    }
    return this.runAcademic(() =>
      this.updateAllStudentsJoinedDateUseCase!.execute(classId, body.joinedDate),
    );
  }

  @Put(':id/students/:studentId/dropped-date')
  @Roles(Role.ADMIN, Role.TEACHER)
  @ApiOperation({ summary: 'Chỉnh sửa ngày rời lớp (kick) của học sinh' })
  async updateStudentDroppedDate(
    @Param('id') classId: string,
    @Param('studentId') studentId: string,
    @Body() body: { droppedDate: string },
    @Request() req: any,
  ) {
    await this.assertCanManageClass(req, classId);
    if (!body?.droppedDate) {
      throw new BadRequestException('droppedDate is required');
    }
    if (!this.updateStudentDroppedDateUseCase) {
      throw new BadRequestException('Tính năng đang được khởi tạo.');
    }
    return this.runAcademic(() =>
      this.updateStudentDroppedDateUseCase!.execute(classId, studentId, body.droppedDate),
    );
  }

  // ========= Sessions =========

  @Get(':id/sessions')
  @Roles(Role.ADMIN, Role.TEACHER)
  @ApiOperation({ summary: 'Lấy danh sách buổi học của Lớp' })
  async getSessions(
    @Param('id') classId: string,
    @Query('month') month?: string,
    @Query('year') year?: string,
    @Request() req?: any,
  ) {
    await this.assertCanManageClass(req, classId);
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(classId)) {
      return [];
    }

    const qb = this.sessionRepo.createQueryBuilder('s')
      .leftJoinAndSelect('s.teacher', 'teacher')
      .leftJoinAndSelect('s.room', 'room')
      .leftJoinAndSelect('s.assistant', 'assistant')
      .where('s.class_id = :classId', { classId });

    if (month && year) {
      const startOfMonth = `${year}-${month.padStart(2, '0')}-01`;
      const endOfMonth = new Date(Number(year), Number(month), 0).toISOString().split('T')[0];
      qb.andWhere('s.date >= :start AND s.date <= :end', { start: startOfMonth, end: endOfMonth });
    }

    qb.orderBy('s.date', 'ASC').addOrderBy('s.start_time', 'ASC');
    const sessions = await qb.getMany();
    if (sessions.length === 0) return [];

    const sessionIds = sessions.map((s) => s.id);
    const attendanceRecords = await this.attendanceRepo
      .createQueryBuilder('att')
      .select('att.class_session_id', 'classSessionId')
      .addSelect('att.bill_id', 'billId')
      .where(
        'att.class_session_id IN (:...sessionIds) AND (' +
        'att.bill_id IS NOT NULL OR ' +
        'att.is_present = true OR ' +
        'att.verify_method IS NOT NULL OR ' +
        'att.is_late = true OR ' +
        '(att.late_minutes IS NOT NULL AND att.late_minutes > 0) OR ' +
        '(att.evaluation_comment IS NOT NULL AND TRIM(att.evaluation_comment) != \'\') OR ' +
        '(att.evaluation_score IS NOT NULL AND TRIM(att.evaluation_score) != \'\')' +
        ')',
        { sessionIds },
      )
      .getRawMany();

    const leaveRecords = await this.sessionRepo.manager
      .createQueryBuilder(LeaveRequestOrmEntity, 'lr')
      .select('lr.class_session_id', 'classSessionId')
      .where('lr.class_session_id IN (:...sessionIds) AND lr.status IN (:...statuses)', {
        sessionIds,
        statuses: ['approved', 'pending'],
      })
      .getRawMany();

    const billedSessionIds = new Set<string>();
    const activeAttendanceSessionIds = new Set<string>();

    for (const r of attendanceRecords) {
      const sId = r.classSessionId || r.classsessionid;
      const bId = r.billId || r.billid;
      if (bId) billedSessionIds.add(sId);
      if (sId) activeAttendanceSessionIds.add(sId);
    }

    for (const lr of leaveRecords) {
      const sId = lr.classSessionId || lr.classsessionid;
      if (sId) activeAttendanceSessionIds.add(sId);
    }

    return sessions.map((s: any) => {
      const isWageBilled = Boolean(
        s.wageId ||
        s.assistantWageId ||
        Number(s.billedTeacherWage) > 0 ||
        Number(s.billedAssistantWage) > 0,
      );
      return {
        ...s,
        isBilled: billedSessionIds.has(s.id),
        hasAttendance: activeAttendanceSessionIds.has(s.id),
        isWageBilled,
      };
    });
  }

  @Post(':id/sessions')
  @Roles(Role.ADMIN, Role.TEACHER)
  @ApiOperation({ summary: 'Tạo buổi học đột xuất (Ad-hoc) cho Lớp' })
  async createAdhocSession(
    @Param('id') classId: string,
    @Body() body: CreateAdhocSessionDto,
    @Request() req: any,
  ) {
    await this.assertCanManageClass(req, classId);
    await this.classRepo.findOneOrFail({ where: { id: classId } });

    const checkTeacher = body.teacherId;
    const checkAssistant = body.assistantId;

    if (checkAssistant && checkTeacher === checkAssistant) {
      throw new ConflictException('Giáo viên đứng lớp và Trợ giảng không được là cùng một người.');
    }

    validateSchedules([
      {
        weekday: 'Mon',
        startTime: body.startTime,
        endTime: body.endTime,
      },
    ]);

    await this.runAcademic(() =>
      this.checkSessionScheduleConflict.execute({
        date: body.date,
        startTime: body.startTime,
        endTime: body.endTime,
        roomId: body.roomId,
        teacherId: checkTeacher,
      })
    );

    if (checkAssistant) {
      await this.runAcademic(() =>
        this.checkSessionScheduleConflict.execute({
          date: body.date,
          startTime: body.startTime,
          endTime: body.endTime,
          roomId: null,
          teacherId: checkAssistant,
        })
      );
    }

    const savedSession = await this.createAdhocSessionUseCase.execute(
      classId,
      body.date,
      body.startTime,
      body.endTime,
      body.roomId,
      body.teacherId,
      body.assistantId ?? null,
    );

    return this.sessionRepo.findOneOrFail({
      where: { id: savedSession.id },
      relations: { teacher: true, room: true, assistant: true },
    });
  }

  @Post(':id/generate-sessions')
  @Roles(Role.ADMIN, Role.TEACHER)
  @ApiOperation({ summary: 'Sinh danh sách buổi học từ lịch cố định' })
  async generateSessionsEndpoint(
    @Param('id') classId: string,
    @Query('fromStartDate') fromStartDateQuery?: string,
    @Body() dto?: GenerateSessionsDto,
    @Query('fromDate') queryFromDate?: string,
    @Request() req?: any,
  ) {
    await this.assertCanManageClass(req, classId);
    const classEntity = await this.classRepo.findOneOrFail({ where: { id: classId } });
    if (classEntity.status !== 'Active') {
      throw new ConflictException(
        'Chỉ có thể sinh các buổi học khi lớp học ở trạng thái "Hoạt động". Vui lòng cập nhật trạng thái lớp sang "Hoạt động" trước.'
      );
    }
    const schedules = await this.scheduleRepo.find({ where: { classId } });
    if (schedules.length === 0) {
      throw new ConflictException(
        'Lớp học chưa có lịch học cố định. Vui lòng cấu hình lịch học trước.'
      );
    }
    if (!classEntity.startDate) {
      throw new ConflictException('Lớp học chưa cấu hình ngày khai giảng.');
    }

    let targetFromDate: string | boolean = false;
    if (dto?.fromDate) {
      targetFromDate = dto.fromDate;
    } else if (queryFromDate) {
      targetFromDate = queryFromDate;
    } else if (dto?.fromStartDate === true || dto?.fromStartDate === 'true' || fromStartDateQuery === 'true') {
      targetFromDate = true;
    }

    if (typeof targetFromDate === 'string') {
      if (classEntity.finishDate && targetFromDate > classEntity.finishDate) {
        throw new ConflictException('Ngày bắt đầu sinh lịch không được sau ngày kết thúc lớp học.');
      }
    }

    await this.regenerateFutureSessions(classId, targetFromDate);
    return { message: 'Đã sinh buổi học thành công' };
  }

  @Get('sessions/:sessionId/attendance')
  @Roles(Role.ADMIN, Role.TEACHER)
  @ApiOperation({ summary: 'Lấy danh sách điểm danh của buổi học' })
  async getSessionAttendance(@Param('sessionId') sessionId: string, @Request() req: any) {
    await this.assertCanAccessSession(req, sessionId);
    const attendance = await this.attendanceRepo.find({
      where: { classSessionId: sessionId },
      relations: { student: true },
      order: { id: 'ASC' }
    });
    return attendance;
  }

  @Delete('sessions/:sessionId')
  @Roles(Role.ADMIN, Role.TEACHER)
  @ApiOperation({ summary: 'Xóa một buổi học chưa diễn ra' })
  async deleteSession(@Param('sessionId') sessionId: string, @Request() req: any) {
    const session = await this.sessionRepo.findOne({
      where: { id: sessionId },
      relations: { classEntity: true },
    });
    if (!session) {
      throw new NotFoundException('Không tìm thấy thông tin buổi học.');
    }
    // Chỉ thêm kiểm tra NGƯỜI được xóa (admin / giáo viên phụ trách). Quy tắc buổi nào được xóa giữ nguyên ở AttendanceDeletionGuard.
    await this.validateAttendancePermission(session, req);

    const attendances = await this.attendanceRepo.find({
      where: { classSessionId: sessionId },
    });

    try {
      AttendanceDeletionGuard.validateSafeToDeleteSession(session, attendances);
    } catch (error) {
      if (error instanceof AcademicError) {
        throw new ConflictException(error.message);
      }
      throw error;
    }

    // Delete attendance records manually to prevent FK constraint violations
    await this.attendanceRepo.delete({ classSessionId: sessionId });

    // Delete the session
    await this.sessionRepo.delete({ id: sessionId });

    return { message: 'Đã xóa buổi học thành công' };
  }

  @Post('sessions/:sessionId/start-attendance')
  @Roles(Role.ADMIN, Role.TEACHER)
  @ApiOperation({ summary: 'Bắt đầu điểm danh (chuyển trạng thái sang Đang học)' })
  async startAttendance(
    @Request() req: any,
    @Param('sessionId') sessionId: string,
    @Query('bypassTimeCheck') bypassTimeCheck?: string,
  ) {
    let session: ClassSessionOrmEntity;
    try {
      session = await this.sessionRepo.findOneOrFail({
        where: { id: sessionId },
        relations: { classEntity: true },
      });
    } catch (err: any) {
      if (err?.name === 'EntityNotFoundError') {
        throw new NotFoundException('Không tìm thấy thông tin buổi học.');
      }
      throw err;
    }

    await this.validateAttendancePermission(session, req);

    if (session.attendanceLocked) {
      throw new BadRequestException('Buổi học này đã hoàn thành và khóa điểm danh.');
    }

    if (session.wageId || session.assistantWageId) {
      throw new ConflictException('Buổi học này đã được chốt tính thù lao giáo viên/trợ giảng và không thể điểm danh lại.');
    }

    const existingRecords = await this.attendanceRepo.find({ where: { classSessionId: sessionId } });
    if (existingRecords.some((r) => r.billId !== null)) {
      throw new ConflictException('Buổi học này đã có học sinh được tính tiền vào hóa đơn và không thể bắt đầu điểm danh lại.');
    }

    session.status = SessionStatus.IN_PROGRESS;
    await this.sessionRepo.save(session);

    try {
      await this.reconcileSessionAttendanceOnStart(session);
    } catch (err: any) {
      console.error(`Lỗi đối soát tự động khi bắt đầu điểm danh: ${err.message || err}`);
    }

    return session;
  }

  @Post(['sessions/:sessionId/revert-to-scheduled', 'sessions/:sessionId/revert'])
  @Roles(Role.ADMIN, Role.TEACHER)
  @ApiOperation({ summary: 'Hoàn tác bắt đầu điểm danh (chuyển trạng thái trở lại Chưa diễn ra)' })
  async revertToScheduled(
    @Request() req: any,
    @Param('sessionId') sessionId: string,
  ) {
    let session: ClassSessionOrmEntity;
    try {
      session = await this.sessionRepo.findOneOrFail({
        where: { id: sessionId },
        relations: { classEntity: true },
      });
    } catch (err: any) {
      if (err?.name === 'EntityNotFoundError') {
        throw new NotFoundException('Không tìm thấy thông tin buổi học.');
      }
      throw err;
    }

    await this.validateAttendancePermission(session, req);

    if (session.attendanceLocked) {
      throw new BadRequestException('Không thể hoàn tác: Buổi học này đã hoàn thành và khóa điểm danh.');
    }

    if (session.wageId || session.assistantWageId) {
      throw new ConflictException('Không thể hoàn tác: Buổi học này đã được chốt tính thù lao giáo viên/trợ giảng.');
    }

    const existingRecordsForRevert = await this.attendanceRepo.find({ where: { classSessionId: sessionId } });
    if (existingRecordsForRevert.some((r) => r.billId !== null)) {
      throw new ConflictException('Không thể hoàn tác: Buổi học này đã có học sinh được tính tiền vào hóa đơn.');
    }

    if (session.status !== SessionStatus.IN_PROGRESS) {
      throw new BadRequestException('Chỉ có thể hoàn tác buổi học đang ở trạng thái "Đang học" (In-Progress).');
    }

    session.status = SessionStatus.SCHEDULED;
    await this.attendanceRepo.update({ classSessionId: sessionId }, { isPresent: false, reason: null, note: null });
    await this.sessionRepo.save(session);
    return session;
  }

  @Post('sessions/:sessionId/attendance')
  @Roles(Role.ADMIN, Role.TEACHER)
  @ApiOperation({ summary: 'Ghi nhận điểm danh cho học sinh' })
  async saveAttendance(
    @Request() req: any,
    @Param('sessionId') sessionId: string,
    @Body() body: { attendance: { studentId: string; isPresent: boolean; reason?: string; note?: string; evaluationScore?: string | null; evaluationComment?: string | null }[] }
  ) {
    const session = await this.sessionRepo.findOneOrFail({
      where: { id: sessionId },
      relations: { classEntity: true },
    });

    await this.validateAttendancePermission(session, req);

    const existingRecords = await this.attendanceRepo.find({ where: { classSessionId: sessionId } });
    if (existingRecords.some((r) => r.billId !== null)) {
      throw new ConflictException('Buổi học này đã được tính tiền vào hóa đơn và không thể sửa điểm danh.');
    }

    if (session.wageId || session.assistantWageId) {
      throw new ConflictException('Buổi học này đã được chốt tính thù lao giáo viên/trợ giảng và không thể sửa điểm danh.');
    }

    if (session.attendanceLocked) {
      throw new BadRequestException('Điểm danh của buổi học này đã bị khóa.');
    }

    for (const item of body.attendance) {
      let record = await this.attendanceRepo.findOne({
        where: { classSessionId: sessionId, studentId: item.studentId }
      });

      if (!record) {
        record = this.attendanceRepo.create({
          classSessionId: sessionId,
          studentId: item.studentId,
        });
      }

      record.isPresent = item.isPresent;
      record.reason = item.reason || null;
      record.note = item.note || null;
      record.attendanceType = 'manual';

      if (item.evaluationScore !== undefined) {
        if (item.evaluationScore !== null && item.evaluationScore !== '') {
          const normalizedScore = Number(String(item.evaluationScore).replace(',', '.'));
          if (isNaN(normalizedScore) || normalizedScore < 0 || normalizedScore > 10) {
            throw new BadRequestException('Điểm đánh giá phải là số từ 0 đến 10.');
          }
          record.evaluationScore = String(item.evaluationScore);
        } else {
          record.evaluationScore = null;
        }
      }
      if (item.evaluationComment !== undefined) {
        record.evaluationComment = item.evaluationComment;
      }

      await this.attendanceRepo.save(record);
    }

    return { message: 'Điểm danh lưu thành công' };
  }

  @Post('sessions/:sessionId/attendance-override')
  @Roles(Role.ADMIN, Role.TEACHER)
  @ApiOperation({ summary: '[Admin/Teacher] Sửa điểm danh đã chốt - chỉ với buổi chưa tính tiền' })
  async overrideAttendance(
    @Param('sessionId') sessionId: string,
    @Body() body: { attendance: { studentId: string; isPresent: boolean; reason?: string; note?: string; evaluationScore?: string | null; evaluationComment?: string | null }[] },
    @Request() req?: any,
  ) {
    const session = await this.sessionRepo.findOneOrFail({ where: { id: sessionId }, relations: { classEntity: true } });
    await this.validateAttendancePermission(session, req);
    if (!session.attendanceLocked) {
      throw new ConflictException('Buổi học này chưa được chốt. Hãy sử dụng endpoint điểm danh thông thường.');
    }

    if (session.wageId || session.assistantWageId) {
      throw new ConflictException(
        'Không thể sửa điểm danh: Buổi học này đã được chốt tính thù lao giáo viên/trợ giảng. Vui lòng liên hệ kế toán để điều chỉnh.',
      );
    }

    // Check that none of the attendance records for this session have been billed
    const existingRecords = await this.attendanceRepo.find({ where: { classSessionId: sessionId } });
    const billedRecord = existingRecords.find(r => r.billId !== null);
    if (billedRecord) {
      throw new ConflictException(
        'Không thể sửa điểm danh: một hoặc nhiều học sinh trong buổi học này đã được tính tiền vào hóa đơn. Vui lòng liên hệ kế toán để điều chỉnh.'
      );
    }

    // Apply the override
    for (const item of body.attendance) {
      let record = await this.attendanceRepo.findOne({
        where: { classSessionId: sessionId, studentId: item.studentId }
      });

      if (!record) {
        record = this.attendanceRepo.create({
          classSessionId: sessionId,
          studentId: item.studentId,
        });
      }

      record.isPresent = item.isPresent;
      record.reason = item.reason || null;
      record.note = item.note || null;
      record.attendanceType = 'manual';

      if (item.evaluationScore !== undefined) {
        if (item.evaluationScore !== null && item.evaluationScore !== '') {
          const normalizedScore = Number(String(item.evaluationScore).replace(',', '.'));
          if (isNaN(normalizedScore) || normalizedScore < 0 || normalizedScore > 10) {
            throw new BadRequestException('Điểm đánh giá phải là số từ 0 đến 10.');
          }
          record.evaluationScore = String(item.evaluationScore);
        } else {
          record.evaluationScore = null;
        }
      }
      if (item.evaluationComment !== undefined) {
        record.evaluationComment = item.evaluationComment;
      }

      await this.attendanceRepo.save(record);
    }

    return { message: 'Đã cập nhật điểm danh thành công (Admin override)' };
  }



  @Post('sessions/:sessionId/complete')
  @Roles(Role.ADMIN, Role.TEACHER)
  @ApiOperation({ summary: 'Kết thúc buổi học (chuyển trạng thái sang Hoàn thành)' })
  async completeSession(
    @Request() req: any,
    @Param('sessionId') sessionId: string,
  ) {
    const session = await this.sessionRepo.findOneOrFail({
      where: { id: sessionId },
      relations: { classEntity: true },
    });

    await this.validateAttendancePermission(session, req);

    session.status = SessionStatus.COMPLETED;
    session.attendanceLocked = true;
    await this.sessionRepo.save(session);
    return session;
  }

  @Post('sessions/:sessionId/cancel')
  @Roles(Role.ADMIN, Role.TEACHER)
  @ApiOperation({ summary: 'Cho nghỉ học / Hủy buổi học' })
  async cancelSession(
    @Request() req: any,
    @Param('sessionId') sessionId: string,
  ) {
    let session: ClassSessionOrmEntity;
    try {
      session = await this.sessionRepo.findOneOrFail({
        where: { id: sessionId },
        relations: { classEntity: true },
      });
    } catch (err: any) {
      if (err?.name === 'EntityNotFoundError') {
        throw new NotFoundException('Không tìm thấy thông tin buổi học.');
      }
      throw err;
    }

    await this.validateAttendancePermission(session, req);

    // 1. Kiểm tra trạng thái buổi học
    if (session.status === SessionStatus.CANCELLED) {
      throw new BadRequestException('Buổi học này đã ở trạng thái nghỉ học (đã hủy) từ trước.');
    }

    if (session.status === SessionStatus.COMPLETED) {
      throw new ConflictException('Buổi học này đã ở trạng thái Hoàn thành. Không thể trực tiếp cho nghỉ học (cần hoàn tác trước).');
    }

    if (session.attendanceLocked) {
      throw new ConflictException('Buổi học này đã bị khóa điểm danh (attendance locked). Không thể cho nghỉ học.');
    }

    // 2. Kiểm tra thù lao giáo viên và trợ giảng
    const hasTeacherWage = Boolean(
      session.wageId ||
      (session.billedTeacherWage !== undefined && session.billedTeacherWage !== null && Number(session.billedTeacherWage) > 0),
    );
    const hasAssistantWage = Boolean(
      session.assistantWageId ||
      (session.billedAssistantWage !== undefined && session.billedAssistantWage !== null && Number(session.billedAssistantWage) > 0),
    );
    if (hasTeacherWage || hasAssistantWage) {
      throw new ConflictException(
        'Không thể cho nghỉ học: Buổi học này đã được chốt tính thù lao giáo viên/trợ giảng vào bảng lương.',
      );
    }

    // 3. Kiểm tra hóa đơn học phí của học sinh
    const attendances = await this.attendanceRepo.find({ where: { classSessionId: sessionId } });
    const billedAttendances = attendances.filter(
      (a) => (a.billId !== null && a.billId !== undefined) || (a.billedAmount !== null && Number(a.billedAmount) > 0),
    );
    if (billedAttendances.length > 0) {
      throw new ConflictException(
        `Không thể cho nghỉ học: Buổi học này đã có ${billedAttendances.length} học sinh được chốt vào hóa đơn thu học phí (Mã hóa đơn: ${billedAttendances[0].billId}). Vui lòng gỡ buổi học khỏi hóa đơn trước khi cho nghỉ.`,
      );
    }

    // 4. Cập nhật trạng thái an toàn trong Transaction
    await this.dataSource.transaction(async (manager) => {
      session.status = SessionStatus.CANCELLED;
      session.attendanceLocked = false;
      await manager.save(ClassSessionOrmEntity, session);

      // Chắc chắn 100% toàn bộ học sinh trở về trạng thái VẮNG, không tính tiền, không tính đi muộn
      await manager.update(
        StudentAttendanceOrmEntity,
        { classSessionId: sessionId },
        {
          isPresent: false,
          isLate: false,
          lateMinutes: 0,
          reason: 'Nghỉ cả lớp (Buổi học cho nghỉ)',
          note: 'Buổi học cho nghỉ',
          billedAmount: null,
          verifyMethod: null,
          evaluationScore: null,
          evaluationComment: null,
        },
      );

      // Dọn dẹp bản ghi đánh giá dở dang của buổi học này (nếu có) để không kéo tụt chỉ số SQI của học sinh
      await manager.delete(StudentSessionEvaluationOrmEntity, { classSessionId: sessionId });
    });

    return session;
  }

  @Post('sessions/:sessionId/reopen')
  @Roles(Role.ADMIN, Role.TEACHER)
  @ApiOperation({ summary: 'Mở lại buổi học sau khi đã cho nghỉ' })
  async reopenSession(
    @Request() req: any,
    @Param('sessionId') sessionId: string,
  ) {
    let session: ClassSessionOrmEntity;
    try {
      session = await this.sessionRepo.findOneOrFail({
        where: { id: sessionId },
        relations: { classEntity: true },
      });
    } catch (err: any) {
      if (err?.name === 'EntityNotFoundError') {
        throw new NotFoundException('Không tìm thấy thông tin buổi học.');
      }
      throw err;
    }

    await this.validateAttendancePermission(session, req);

    if (session.status !== SessionStatus.CANCELLED) {
      throw new BadRequestException('Chỉ có thể mở lại buổi học đang ở trạng thái đã hủy/cho nghỉ (Cancelled).');
    }

    if (session.attendanceLocked) {
      throw new ConflictException('Buổi học này đã bị khóa điểm danh, không thể mở lại.');
    }

    await this.dataSource.transaction(async (manager) => {
      session.status = SessionStatus.SCHEDULED;
      session.attendanceLocked = false;
      await manager.save(ClassSessionOrmEntity, session);

      await manager.update(
        StudentAttendanceOrmEntity,
        { classSessionId: sessionId },
        {
          isPresent: false,
          isLate: false,
          lateMinutes: 0,
          reason: null,
          note: null,
          billedAmount: null,
        },
      );
    });

    return session;
  }

  @Put('sessions/:sessionId')
  @Roles(Role.ADMIN, Role.TEACHER)
  @ApiOperation({ summary: 'Cập nhật một buổi học cụ thể (đổi lịch, đổi phòng, đổi giáo viên, trợ giảng)' })
  async updateSession(
    @Param('sessionId') sessionId: string,
    @Body() body: {
      date?: string;
      startTime?: string;
      endTime?: string;
      roomId?: string;
      teacherId?: string;
      assistantId?: string | null;
      status?: string;
      scope?: 'single' | 'all-future';
    },
    @Request() req?: any,
  ) {
    // Không cho đổi trạng thái qua endpoint sửa lịch: trước đây có thể đưa buổi "Đang học" về "Scheduled"
    // rồi xóa, hoặc gán "Completed" mà không chốt điểm danh. Đổi trạng thái phải qua start-attendance /
    // complete / cancel / reopen / revert-to-scheduled (các endpoint này đã kiểm tra hóa đơn, lương, khóa điểm danh).
    if (body.status !== undefined) {
      throw new BadRequestException(
        'Không thể đổi trạng thái buổi học tại đây. Hãy dùng chức năng bắt đầu / hoàn thành / cho nghỉ / mở lại / hoàn tác.',
      );
    }

    let session: ClassSessionOrmEntity;
    try {
      session = await this.sessionRepo.findOneOrFail({ where: { id: sessionId } });
    } catch (err: any) {
      if (err?.name === 'EntityNotFoundError') {
        throw new NotFoundException('Không tìm thấy thông tin buổi học.');
      }
      throw err;
    }

    const existingRecords = await this.attendanceRepo.find({ where: { classSessionId: sessionId } });
    if (existingRecords.some((r) => r.billId !== null)) {
      throw new ConflictException(
        'Buổi học này đã có học sinh được tính tiền vào hóa đơn và không thể chỉnh sửa.',
      );
    }

    if (session.wageId || session.assistantWageId) {
      throw new ConflictException(
        'Buổi học này đã được chốt tính thù lao giáo viên/trợ giảng và không thể chỉnh sửa.',
      );
    }

    if (session.attendanceLocked) {
      throw new ConflictException(
        'Completed or attendance-locked sessions cannot be changed.',
      );
    }

    // Validate permission: only admin or the main teacher of the class is allowed to update class session.
    const userRole = req?.user?.role?.toUpperCase();
    if (!userRole) {
      throw new ForbiddenException('Bạn không có quyền thực hiện thao tác này.');
    }
    if (userRole !== 'ADMIN') {
      const teacher = await this.teacherRepo.findOne({
        where: { userId: req.user.sub },
      });
      if (!teacher) {
        throw new ForbiddenException('Không tìm thấy hồ sơ giáo viên để xác thực.');
      }

      const classEntity = await this.classRepo.findOne({
        where: { id: session.classId },
      });

      if (!classEntity || classEntity.mainTeacherId !== teacher.id) {
        throw new ForbiddenException('Chỉ admin hoặc giáo viên chính của lớp mới được phép thay đổi lịch học/phân công.');
      }
    }

    const isScheduleChange =
      body.date !== undefined ||
      body.startTime !== undefined ||
      body.endTime !== undefined ||
      body.roomId !== undefined ||
      body.teacherId !== undefined ||
      body.assistantId !== undefined;

    const today = new Date().toISOString().split('T')[0];
    if (isScheduleChange && session.date < today) {
      throw new BadRequestException('Không được thay đổi thời gian, địa điểm hoặc giáo viên của buổi học trong quá khứ.');
    }

    if (body.date && body.date < today) {
      throw new BadRequestException('Không được dời buổi học về quá khứ.');
    }

    const scope = body.scope || 'single';
    const nextStartTime = body.startTime ?? session.startTime;
    const nextEndTime = body.endTime ?? session.endTime;
    validateSchedules([
      {
        weekday: 'Mon',
        startTime: nextStartTime,
        endTime: nextEndTime,
      },
    ]);

    if (scope === 'all-future' && body.date !== undefined) {
      throw new ConflictException(
        'A date change can only be applied to one session.',
      );
    }

    if (scope === 'single') {
      const checkTeacher = body.teacherId !== undefined ? body.teacherId || null : session.teacherId;
      const checkAssistant = body.assistantId !== undefined ? body.assistantId || null : session.assistantId;

      if (checkTeacher && checkAssistant && checkTeacher === checkAssistant) {
        throw new ConflictException('Giáo viên đứng lớp và Trợ giảng không được là cùng một người.');
      }

      await this.runAcademic(() =>
        this.checkSessionScheduleConflict.execute(
          {
            date: body.date ?? session.date,
            startTime: nextStartTime,
            endTime: nextEndTime,
            roomId:
              body.roomId !== undefined
                ? body.roomId || null
                : session.roomId,
            teacherId: checkTeacher,
          },
          session.id,
        ),
      );

      if (body.assistantId) {
        await this.runAcademic(() =>
          this.checkSessionScheduleConflict.execute(
            {
              date: body.date ?? session.date,
              startTime: nextStartTime,
              endTime: nextEndTime,
              roomId: null,
              teacherId: body.assistantId,
            },
            session.id,
          ),
        );
      }

      if (body.date !== undefined) session.date = body.date;
      if (body.startTime !== undefined) session.startTime = body.startTime;
      if (body.endTime !== undefined) session.endTime = body.endTime;
      if (body.roomId !== undefined) session.roomId = body.roomId || null;
      if (body.teacherId !== undefined) session.teacherId = body.teacherId || null;
      if (body.assistantId !== undefined) session.assistantId = body.assistantId || null;
      // Buổi đã chỉnh tay (đổi ngày/giờ/phòng/giáo viên): không để việc sinh lại lịch tự động ghi đè/xóa.
      session.isManual = true;
      await this.sessionRepo.save(session);
    } else {
      const futureSessions = await this.sessionRepo
        .createQueryBuilder('s')
        .where('s.class_id = :classId', { classId: session.classId })
        .andWhere('s.date >= :startDate', { startDate: session.date })
        .andWhere('s.attendance_locked = false')
        .andWhere('s.wage_id IS NULL AND s.assistant_wage_id IS NULL')
        .andWhere((qb) => {
          const subQuery = qb
            .subQuery()
            .select('1')
            .from('student_attendance', 'att')
            .where('att.class_session_id = s.id AND att.bill_id IS NOT NULL')
            .getQuery();
          return 'NOT EXISTS ' + subQuery;
        })
        .getMany();

      for (const fs of futureSessions) {
        const checkTeacher = body.teacherId !== undefined ? body.teacherId || null : fs.teacherId;
        const checkAssistant = body.assistantId !== undefined ? body.assistantId || null : fs.assistantId;

        if (checkTeacher && checkAssistant && checkTeacher === checkAssistant) {
          throw new ConflictException('Giáo viên đứng lớp và Trợ giảng không được là cùng một người.');
        }

        await this.runAcademic(() =>
          this.checkSessionScheduleConflict.execute(
            {
              date: fs.date,
              startTime: body.startTime ?? fs.startTime,
              endTime: body.endTime ?? fs.endTime,
              roomId:
                body.roomId !== undefined ? body.roomId || null : fs.roomId,
              teacherId: checkTeacher,
            },
            fs.id,
          ),
        );

        if (body.assistantId) {
          await this.runAcademic(() =>
            this.checkSessionScheduleConflict.execute(
              {
                date: fs.date,
                startTime: body.startTime ?? fs.startTime,
                endTime: body.endTime ?? fs.endTime,
                roomId: null,
                teacherId: body.assistantId,
              },
              fs.id,
            ),
          );
        }

        if (body.startTime !== undefined) fs.startTime = body.startTime;
        if (body.endTime !== undefined) fs.endTime = body.endTime;
        if (body.roomId !== undefined) fs.roomId = body.roomId || null;
        if (body.teacherId !== undefined) fs.teacherId = body.teacherId || null;
        if (body.assistantId !== undefined) fs.assistantId = body.assistantId || null;
        await this.sessionRepo.save(fs);
      }
    }

    return { message: 'Cập nhật buổi học thành công' };
  }

  // ========= Private helpers =========

  // ── Timezone-safe UTC date helpers ──────────────────────────────────────────

  /** Parse 'YYYY-MM-DD' as UTC midnight, avoiding local-timezone shift. */
  private parseUtcDate(dateStr: string): Date {
    const [y, m, d] = dateStr.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d));
  }

  /** Format a UTC Date back to 'YYYY-MM-DD'. */
  private formatUtcDate(d: Date): string {
    return d.toISOString().split('T')[0];
  }

  // ── Session generation ───────────────────────────────────────────────────────

  private async generateSessions(classId: string, fromDateOrStart: string | boolean = false) {
    const classEntity = await this.classRepo.findOneOrFail({ where: { id: classId } });
    const schedules = await this.scheduleRepo.find({ where: { classId } });

    if (
      !classEntity ||
      classEntity.status !== 'Active' ||
      !classEntity.startDate ||
      schedules.length === 0
    ) {
      return;
    }

    const todayStr = this.formatUtcDate(new Date());
    let startFromStr: string;
    if (typeof fromDateOrStart === 'string' && fromDateOrStart) {
      startFromStr = fromDateOrStart;
    } else if (fromDateOrStart === true) {
      startFromStr = classEntity.startDate;
    } else {
      startFromStr = classEntity.startDate > todayStr ? classEntity.startDate : todayStr;
    }

    const endDateStr = classEntity.finishDate
      ? classEntity.finishDate
      : this.formatUtcDate(
        new Date(Date.UTC(
          this.parseUtcDate(startFromStr).getUTCFullYear(),
          this.parseUtcDate(startFromStr).getUTCMonth() + 3,
          this.parseUtcDate(startFromStr).getUTCDate(),
        )),
      );

    const weekdayMap: Record<string, number> = {
      Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6,
    };

    // Load all needed data in parallel — avoid repeated DB calls inside the loop
    const [classStudents, existingSessions, holidayDates] = await Promise.all([
      this.classStudentRepo.find({ where: { classId } }),
      this.sessionRepo.find({
        where: { classId, date: Between(startFromStr, endDateStr) },
        select: {
          id: true,
          date: true,
          startTime: true,
          endTime: true,
          roomId: true,
          status: true,
          attendanceLocked: true,
          teacherId: true,
          assistantId: true,
          isManual: true,
        },
      }),
      classEntity.skipHolidays
        ? this.getHolidayDates.execute(startFromStr, endDateStr)
        : Promise.resolve([] as string[]),
    ]);

    // Group existing sessions by date
    const existingByDate = new Map<string, ClassSessionOrmEntity[]>();
    for (const s of existingSessions) {
      const list = existingByDate.get(s.date) || [];
      list.push(s as ClassSessionOrmEntity);
      existingByDate.set(s.date, list);
    }
    const holidaySet = new Set(holidayDates);

    const sessionsToUpdate: ClassSessionOrmEntity[] = [];
    const sessionsToCreate: Partial<ClassSessionOrmEntity>[] = [];

    for (
      let d = this.parseUtcDate(startFromStr);
      this.formatUtcDate(d) <= endDateStr;
      d.setUTCDate(d.getUTCDate() + 1)
    ) {
      const dayOfWeek = d.getUTCDay();
      const dateStr = this.formatUtcDate(d);
      if (holidaySet.has(dateStr)) continue;

      const daySchedules = schedules.filter((s) => weekdayMap[s.weekday] === dayOfWeek);
      if (daySchedules.length === 0) continue;

      const sessionsOnDate = existingByDate.get(dateStr) || [];
      const claimedSessionIds = new Set<string>();

      for (const schedule of daySchedules) {
        // 1. Exact time match (handles both "HH:mm" and "HH:mm:ss")
        const exactMatch = sessionsOnDate.find(
          (s) =>
            !claimedSessionIds.has(s.id) &&
            s.startTime?.slice(0, 5) === schedule.startTime.slice(0, 5),
        );

        // 2. Tuyệt đối bảo toàn các buổi học khác trạng thái Scheduled (Đang học, Đã hoàn thành, hoặc đã khoá điểm danh, hoặc quá khứ)
        // Không chỉnh sửa và không sinh trùng buổi mới lên ngày này
        const existingConducted = sessionsOnDate.find(
          (s) =>
            !claimedSessionIds.has(s.id) &&
            (s.status !== SessionStatus.SCHEDULED || s.attendanceLocked || s.date < todayStr || s.isManual),
        );
        if (existingConducted) {
          claimedSessionIds.add(existingConducted.id);
          continue;
        }

        // 3. If no exact match, shift existing future unlocked Scheduled session on this date to new hours
        const sessionToUse =
          exactMatch ||
          sessionsOnDate.find(
            (s) =>
              !claimedSessionIds.has(s.id) &&
              !s.attendanceLocked &&
              s.date >= todayStr &&
              s.status === SessionStatus.SCHEDULED,
          );

        if (sessionToUse) {
          claimedSessionIds.add(sessionToUse.id);
          if (
            !sessionToUse.attendanceLocked &&
            sessionToUse.date >= todayStr &&
            sessionToUse.status === SessionStatus.SCHEDULED
          ) {
            sessionToUse.startTime = schedule.startTime;
            sessionToUse.endTime = schedule.endTime;
            sessionToUse.roomId = schedule.roomId || null;
            sessionToUse.teacherId = classEntity.mainTeacherId;
            sessionToUse.assistantId = classEntity.assistantId;
            sessionsToUpdate.push(sessionToUse);
          }
          continue;
        }

        sessionsToCreate.push({
          classId,
          roomId: schedule.roomId,
          teacherId: classEntity.mainTeacherId,
          assistantId: classEntity.assistantId,
          date: dateStr,
          startTime: schedule.startTime,
          endTime: schedule.endTime,
          status: SessionStatus.SCHEDULED,
          attendanceLocked: false,
        });
      }
    }

    // Persist in a single transaction: update existing + bulk-insert new + bulk-insert attendance
    await this.dataSource.transaction(async (manager) => {
      // 1. Bulk-update teacher/assistant on modified scheduled sessions
      if (sessionsToUpdate.length > 0) {
        await manager.save(ClassSessionOrmEntity, sessionsToUpdate);
      }

      // 2. Bulk-insert new sessions
      if (sessionsToCreate.length > 0) {
        const newEntities = sessionsToCreate.map((s) =>
          manager.create(ClassSessionOrmEntity, s),
        );
        const savedSessions = await manager.save(ClassSessionOrmEntity, newEntities);

        // 3. Bulk-insert attendance records for sessions based on student active window (joinedDate -> droppedDate)
        if (classStudents.length > 0) {
          const attendances = savedSessions.flatMap((session) =>
            classStudents
              .filter((cs) => {
                if (session.date < cs.joinedDate) return false;
                if (!cs.status || cs.status === 'Active') {
                  return !cs.droppedDate || session.date < cs.droppedDate;
                }
                if (cs.status === 'Dropped') {
                  return Boolean(cs.droppedDate && session.date < cs.droppedDate);
                }
                return false;
              })
              .map((cs) =>
                manager.create(StudentAttendanceOrmEntity, {
                  classSessionId: session.id,
                  studentId: cs.studentId,
                  isPresent: false,
                }),
              ),
          );
          if (attendances.length > 0) {
            await manager.save(StudentAttendanceOrmEntity, attendances);
          }
        }
      }
    });
  }

  private async regenerateFutureSessions(classId: string, fromDateOrStart: string | boolean = false) {
    const today = this.formatUtcDate(new Date());
    const classEntity = await this.classRepo.findOneOrFail({ where: { id: classId } });

    let deleteFrom: string;
    if (typeof fromDateOrStart === 'string' && fromDateOrStart) {
      deleteFrom = fromDateOrStart;
    } else if (fromDateOrStart === true && classEntity?.startDate) {
      deleteFrom = classEntity.startDate;
    } else {
      deleteFrom = (classEntity?.startDate && classEntity.startDate > today) ? classEntity.startDate : today;
    }

    // Find the sessions candidate to delete first so we can manually delete their attendance records (to prevent FK constraints errors)
    const sessionsCandidate = await this.sessionRepo.find({
      where: {
        classId,
        date: MoreThanOrEqual(deleteFrom),
        attendanceLocked: false,
        status: SessionStatus.SCHEDULED,
        isManual: false,
      },
      select: {
        id: true,
        classId: true,
        date: true,
        status: true,
        attendanceLocked: true,
        wageId: true,
        assistantWageId: true,
      },
    });

    const unsafeSessionIds = new Set<string>();
    if (sessionsCandidate.length > 0) {
      const candidateIds = sessionsCandidate.map((s) => s.id);
      const attendances = await this.attendanceRepo.find({
        where: { classSessionId: In(candidateIds) },
      });

      // Buổi có đơn xin nghỉ (chờ duyệt/đã duyệt) hoặc điểm danh đã ghi lý do nghỉ: không xóa,
      // nếu không đơn nghỉ bị xóa dây chuyền (FK ON DELETE CASCADE) và mất lý do nghỉ.
      const leaveRepo = this.dataSource?.getRepository?.(LeaveRequestOrmEntity);
      const leaveRows = leaveRepo
        ? await leaveRepo.find({
            where: { classSessionId: In(candidateIds), status: In(['pending', 'approved']) },
            select: { classSessionId: true },
          })
        : [];
      const protectedIds = new Set<string>([
        ...leaveRows.map((l) => l.classSessionId),
        ...attendances.filter((a) => a.reason && a.reason.trim() !== '').map((a) => a.classSessionId),
      ]);

      const safeSessionIds = AttendanceDeletionGuard.filterSafeSessionsToDelete(
        sessionsCandidate,
        attendances,
      ).filter((id) => !protectedIds.has(id));
      const safeIdSet = new Set(safeSessionIds);

      for (const s of sessionsCandidate) {
        if (!safeIdSet.has(s.id)) {
          unsafeSessionIds.add(s.id);
        }
      }

      if (safeSessionIds.length > 0) {
        // Delete orphaned attendance records manually to prevent FK constraint violations
        await this.attendanceRepo.delete({
          classSessionId: In(safeSessionIds),
        });
      }
    }

    // Delete future/past unlocked Scheduled sessions (+ their orphaned attendance records cascade via FK)
    const deleteQB = this.sessionRepo
      .createQueryBuilder()
      .delete()
      .where('class_id = :classId', { classId })
      .andWhere('date >= :deleteFrom', { deleteFrom })
      .andWhere('attendance_locked = false')
      .andWhere('is_manual = false')
      .andWhere('status = :status', { status: SessionStatus.SCHEDULED });

    if (unsafeSessionIds.size > 0) {
      deleteQB.andWhere('id NOT IN (:...unsafeSessionIds)', {
        unsafeSessionIds: Array.from(unsafeSessionIds),
      });
    }

    const deleteResult = await deleteQB.execute();

    // Regenerate
    await this.generateSessions(classId, fromDateOrStart);

    const logRepo = this.notificationRepo?.manager?.getRepository
      ? this.notificationRepo.manager.getRepository(NotificationLogOrmEntity)
      : (this.dataSource?.getRepository ? this.dataSource.getRepository(NotificationLogOrmEntity) : null);

    if (logRepo) {
      await logRepo.save({
        notificationId: null,
        userId: null,
        eventType: 'UPDATE',
        notificationType: 'CLASS',
        title: `Tự động tái tạo danh sách buổi học tương lai cho lớp ${classEntity.classCode}`,
        metadata: {
          classId,
          fromDateOrStart,
          deletedSessionsCount: deleteResult.affected || 0,
          source: 'auto_regenerate_future_sessions',
        },
      });
    }
  }

  private async notifyStudentAboutOpenAssignments(classId: string, studentId: string) {
    const [student, assignments] = await Promise.all([
      this.studentRepo.findOne({ where: { id: studentId } }),
      this.assignmentRepo.createQueryBuilder('assignment')
        .where('assignment.class_id = :classId', { classId })
        .andWhere('assignment.status = :status', { status: 'published' })
        .andWhere('(assignment.due_at IS NULL OR assignment.due_at > :now)', { now: new Date() })
        .getMany(),
    ]);
    if (!student?.userId || assignments.length === 0) return;
    await this.notificationRepo.save(assignments.map((assignment) => this.notificationRepo.create({
      userId: student.userId!,
      type: 'assignment_available',
      title: 'Bài tập đang mở trong lớp',
      message: assignment.title,
      linkPath: '/student/assignments',
      priority: 'important',
      metadata: { assignmentId: assignment.id, classId },
    })));
  }

  private async runAcademic<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (error) {
      if (!(error instanceof AcademicError)) throw error;
      if (
        error.code === 'CLASS_NOT_FOUND' ||
        error.code === 'STUDENT_NOT_FOUND'
      ) {
        throw new NotFoundException(error.message);
      }
      throw new ConflictException(error.message);
    }
  }

  /**
   * Admin: luôn được. Giáo viên: chỉ với lớp mình là GV chính / trợ giảng / có dạy ít nhất một buổi.
   * Vai trò khác: từ chối.
   */
  private async assertCanManageClass(req: any, classId: string) {
    const role = req?.user?.role?.toUpperCase();
    if (role === 'ADMIN') return;
    if (role !== 'TEACHER') {
      throw new ForbiddenException('Bạn không có quyền thao tác trên lớp học này.');
    }
    const teacher = await this.teacherRepo.findOne({ where: { userId: req.user.sub } });
    if (!teacher) {
      throw new ForbiddenException('Không tìm thấy thông tin giáo viên.');
    }
    const classEntity = await this.classRepo.findOne({ where: { id: classId } });
    if (!classEntity) {
      throw new NotFoundException(`Không tìm thấy lớp học với mã: ${classId}`);
    }
    if (classEntity.mainTeacherId === teacher.id || classEntity.assistantId === teacher.id) return;
    const sessionCount = await this.sessionRepo.count({
      where: [
        { classId, teacherId: teacher.id },
        { classId, assistantId: teacher.id },
      ],
    });
    if (sessionCount === 0) {
      throw new ForbiddenException('Bạn không có quyền thao tác trên lớp học này.');
    }
  }

  private async assertCanAccessSession(req: any, sessionId: string) {
    const session = await this.sessionRepo.findOne({
      where: { id: sessionId },
      relations: { classEntity: true },
    });
    if (!session) {
      throw new NotFoundException('Không tìm thấy thông tin buổi học.');
    }
    await this.validateAttendancePermission(session, req);
  }

  private async validateAttendancePermission(
    session: ClassSessionOrmEntity,
    req: any,
  ) {
    // Fail-closed: thiếu role (vd: token không hợp lệ) thì từ chối, không mặc định là ADMIN.
    const userRole = req?.user?.role?.toUpperCase();
    if (userRole === 'ADMIN') {
      return; // Admin always allowed
    }

    if (userRole !== 'TEACHER') {
      throw new ForbiddenException('Chỉ giáo viên và admin mới được điểm danh.');
    }

    const teacher = await this.teacherRepo.findOne({
      where: { userId: req?.user?.sub },
    });

    if (!teacher) {
      throw new ForbiddenException('Không tìm thấy thông tin giáo viên của bạn.');
    }

    const isSessionTeacher = session.teacherId === teacher.id;
    const isMainTeacher = session.classEntity?.mainTeacherId === teacher.id;
    const isSessionAssistant = session.assistantId === teacher.id;

    if (!isSessionTeacher && !isMainTeacher && !isSessionAssistant) {
      throw new ForbiddenException(
        'Bạn không phải giáo viên được phân công giảng dạy cho buổi học này.',
      );
    }
  }

  private async reconcileSessionAttendanceOnStart(session: ClassSessionOrmEntity) {
    const enrollments = await this.classStudentRepo.find({
      where: { classId: session.classId, status: 'Active' },
      relations: { student: true }
    });
    if (enrollments.length === 0) return;

    const students = enrollments.map(e => e.student).filter(Boolean);
    const studentIds = students.map(s => s.id);
    if (studentIds.length === 0) return;

    const dateStr = session.date;
    const dateString = typeof dateStr === 'string' ? dateStr : new Date(dateStr).toISOString().substring(0, 10);

    const startOfDay = new Date(`${dateString}T00:00:00+07:00`);
    const endOfDay = new Date(`${dateString}T23:59:59+07:00`);

    const dbLogs = await this.dataSource.getRepository(TimekeepingLogOrmEntity).find({
      where: {
        studentId: In(studentIds),
        eventTime: Between(startOfDay, endOfDay)
      }
    });

    if (dbLogs.length === 0) return;

    const logsByStudent = new Map<string, TimekeepingLogOrmEntity[]>();
    for (const log of dbLogs) {
      if (log.studentId) {
        if (!logsByStudent.has(log.studentId)) {
          logsByStudent.set(log.studentId, []);
        }
        logsByStudent.get(log.studentId)!.push(log);
      }
    }

    const domainSession: DomainClassSession = {
      id: session.id,
      className: session.classEntity?.className || '',
      startTime: session.startTime ? session.startTime.substring(0, 5) : '',
      endTime: session.endTime ? session.endTime.substring(0, 5) : '',
      date: dateString,
    };

    for (const student of students) {
      const studentLogs = logsByStudent.get(student.id) || [];
      if (studentLogs.length === 0) continue;

      const domainLogs: TimekeepingLog[] = studentLogs.map(log => ({
        studentId: log.studentId,
        employeeNo: log.employeeNo,
        eventTime: log.eventTime,
        verifyMethod: log.verifyMethod,
      }));

      const matchResults = TimekeepingMatcher.match(student.id, [domainSession], domainLogs);

      for (const res of matchResults) {
        let attendance = await this.attendanceRepo.findOne({
          where: { studentId: student.id, classSessionId: res.classSessionId }
        });

        if (attendance && attendance.billId !== null && attendance.billId !== undefined) {
          continue;
        }

        if (attendance && attendance.attendanceType === 'manual') {
          continue;
        }

        if (!attendance) {
          attendance = this.attendanceRepo.create({
            studentId: student.id,
            classSessionId: res.classSessionId,
          });
        }

        attendance.isPresent = res.isPresent;
        attendance.attendanceType = res.attendanceType;
        attendance.verifyMethod = res.verifyMethod;
        attendance.isLate = res.isLate;
        attendance.lateMinutes = res.lateMinutes;
        attendance.note = res.note;

        await this.attendanceRepo.save(attendance);
      }
    }
  }
}
