import { Controller, Get, Post, Put, Delete, Body, Param, Query, HttpStatus, HttpCode, NotFoundException, BadRequestException, UseGuards, ParseUUIDPipe } from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsDateString, IsInt, IsNotEmpty, IsOptional, IsString, Matches, Max, MaxLength, Min } from 'class-validator';
import { JwtAuthGuard } from '../../infrastructure/security/jwt-auth.guard';
import { RolesGuard } from '../../infrastructure/security/roles.guard';
import { Roles } from '../../infrastructure/security/roles.decorator';
import { Role } from '../../domain/value-objects/role.enum';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { TimekeepingDeviceOrmEntity } from '../../infrastructure/persistence/typeorm/entities/timekeeping-device.orm-entity';
import { TimekeepingLogOrmEntity } from '../../infrastructure/persistence/typeorm/entities/timekeeping-log.orm-entity';
import { TeacherOrmEntity } from '../../infrastructure/persistence/typeorm/entities/teacher.orm-entity';
import { SyncStudentToDeviceUseCase } from '../../modules/timekeeping/application/use-cases/sync-student-to-device.use-case';
import { ConfigureWebhookUseCase } from '../../modules/timekeeping/application/use-cases/configure-webhook.use-case';
import { SyncDeviceTimeUseCase } from '../../modules/timekeeping/application/use-cases/sync-device-time.use-case';
import { ReconcileTimekeepingLogsUseCase } from '../../modules/timekeeping/application/use-cases/reconcile-timekeeping-logs.use-case';
import { MinioService } from '../../infrastructure/storage/minio.service';

// IPv4 hoặc hostname (không cho ký tự đặc biệt để tránh chèn XML vào cấu hình thiết bị).
const HOST_PATTERN = /^[A-Za-z0-9.-]{1,253}$/;

export class CreateTimekeepingDeviceDto {
  @IsString() @IsNotEmpty() @MaxLength(100)
  name!: string;

  @IsString() @Matches(HOST_PATTERN, { message: 'Địa chỉ IP/hostname không hợp lệ' })
  ipAddress!: string;

  // Input type="number" của FE gửi chuỗi -> ép kiểu số.
  @Type(() => Number) @IsInt() @Min(1) @Max(65535)
  port!: number;

  @IsString() @IsNotEmpty() @MaxLength(50)
  username!: string;

  @IsOptional() @IsString() @MaxLength(100)
  password?: string;
}

export class UpdateTimekeepingDeviceDto {
  @IsOptional() @IsString() @IsNotEmpty() @MaxLength(100)
  name?: string;

  @IsOptional() @IsString() @Matches(HOST_PATTERN, { message: 'Địa chỉ IP/hostname không hợp lệ' })
  ipAddress?: string;

  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(65535)
  port?: number;

  @IsOptional() @IsString() @IsNotEmpty() @MaxLength(50)
  username?: string;

  @IsOptional() @IsString() @MaxLength(100)
  password?: string;
}

export class SetupWebhookDto {
  @IsString() @Matches(HOST_PATTERN, { message: 'Địa chỉ server không hợp lệ' })
  serverIp!: string;

  @Type(() => Number) @IsInt() @Min(1) @Max(65535)
  serverPort!: number;
}

export class ManualReconcileDto {
  @IsDateString()
  date!: string;
}

@Controller('timekeeping')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.ADMIN)
export class TimekeepingDeviceController {
  constructor(
    @InjectRepository(TimekeepingDeviceOrmEntity)
    private readonly deviceRepository: Repository<TimekeepingDeviceOrmEntity>,

    @InjectRepository(TimekeepingLogOrmEntity)
    private readonly logRepository: Repository<TimekeepingLogOrmEntity>,

    @InjectRepository(TeacherOrmEntity)
    private readonly teacherRepository: Repository<TeacherOrmEntity>,

    private readonly syncStudentUseCase: SyncStudentToDeviceUseCase,
    private readonly configureWebhookUseCase: ConfigureWebhookUseCase,
    private readonly syncTimeUseCase: SyncDeviceTimeUseCase,
    private readonly reconcileUseCase: ReconcileTimekeepingLogsUseCase,
    private readonly minioService: MinioService,
  ) { }

  @Get('logs')
  async listLogs(
    @Query('page') page = 1,
    @Query('limit') limit = 20,
    @Query('search') search?: string,
    @Query('date') date?: string,
    @Query('startDate') startDate?: string,
    @Query('endDate') endDate?: string,
    @Query('verifyMethod') verifyMethod?: string,
    @Query('matchStatus') matchStatus?: 'all' | 'matched' | 'unmatched',
    @Query('role') role?: 'student' | 'teacher' | 'all' | 'unmatched',
    @Query('sessionMatchStatus') sessionMatchStatus?: 'all' | 'matched' | 'unmatched',
    @Query('classId') classId?: string,
  ): Promise<{ logs: TimekeepingLogOrmEntity[]; total: number }> {
    const qb = this.logRepository.createQueryBuilder('log')
      .leftJoinAndSelect('log.student', 'student')
      .leftJoinAndSelect('log.teacher', 'teacher')
      .orderBy('log.event_time', 'DESC');

    if (search) {
      const searchLower = `%${search.toLowerCase()}%`;
      qb.andWhere(
        '(LOWER(log.employee_no) LIKE :search OR LOWER(student.lastName) LIKE :search OR LOWER(student.firstName) LIKE :search OR LOWER(CONCAT(student.lastName, \' \', student.firstName)) LIKE :search OR LOWER(teacher.lastName) LIKE :search OR LOWER(teacher.firstName) LIKE :search OR LOWER(CONCAT(teacher.lastName, \' \', teacher.firstName)) LIKE :search)',
        { search: searchLower }
      );
    }

    // Lọc theo vai trò (học sinh / giáo viên)
    if (role === 'student') {
      qb.andWhere('log.student_id IS NOT NULL');
    } else if (role === 'teacher') {
      qb.andWhere('log.teacher_id IS NOT NULL');
    } else if (role === 'unmatched') {
      qb.andWhere('log.student_id IS NULL AND log.teacher_id IS NULL');
    }

    // Lọc theo khoảng ngày (startDate & endDate) hoặc ngày đơn (date)
    if (startDate) {
      const start = new Date(`${startDate}T00:00:00+07:00`);
      qb.andWhere('log.event_time >= :start', { start });
    }
    if (endDate) {
      const end = new Date(`${endDate}T23:59:59+07:00`);
      qb.andWhere('log.event_time <= :end', { end });
    }
    if (!startDate && !endDate && date) {
      const start = new Date(`${date}T00:00:00+07:00`);
      const end = new Date(`${date}T23:59:59+07:00`);
      qb.andWhere('log.event_time BETWEEN :start AND :end', { start, end });
    }

    // Lọc theo hình thức xác thực
    if (verifyMethod) {
      qb.andWhere('log.verify_method = :verifyMethod', { verifyMethod });
    }

    // Lọc theo trạng thái khớp học sinh
    if (matchStatus === 'matched') {
      qb.andWhere('log.student_id IS NOT NULL');
    } else if (matchStatus === 'unmatched') {
      qb.andWhere('log.student_id IS NULL');
    }

    // Lọc theo trạng thái khớp ca học
    if (sessionMatchStatus === 'matched') {
      qb.andWhere('log.matched_sessions IS NOT NULL');
    } else if (sessionMatchStatus === 'unmatched') {
      qb.andWhere('log.matched_sessions IS NULL');
    }

    // Lọc theo lớp học (classId) của ca học khớp
    if (classId) {
      qb.andWhere(`
        EXISTS (
          SELECT 1 FROM jsonb_to_recordset(
            CASE 
              WHEN jsonb_typeof(log.matched_sessions) = 'array' THEN log.matched_sessions 
              ELSE '[]'::jsonb 
            END
          ) AS x(id uuid)
          INNER JOIN class_sessions cs ON cs.id = x.id
          WHERE cs.class_id = :classId
        )
      `, { classId });
    }

    const parsedPage = Number(page) || 1;
    const parsedLimit = Math.min(Math.max(Number(limit) || 20, 1), 200);
    const skip = (parsedPage - 1) * parsedLimit;

    qb.skip(skip).take(parsedLimit);

    const [logs, total] = await qb.getManyAndCount();

    const logsWithUrls = await Promise.all(
      logs.map(async (log) => {
        let imageUrl: string | null = null;
        if (log.imageKey) {
          try {
            imageUrl = await this.minioService.getPresignedUrl(log.imageKey);
          } catch (e) {
            // ignore error
          }
        }
        return {
          ...log,
          imageUrl,
        };
      })
    );

    return { logs: logsWithUrls as any, total };
  }

  /** Không bao giờ trả mật khẩu thiết bị về client; chỉ báo đã có mật khẩu hay chưa. */
  @Get('devices')
  async listDevices(): Promise<Array<Omit<TimekeepingDeviceOrmEntity, 'password'> & { hasPassword: boolean }>> {
    const devices = await this.deviceRepository.find({ order: { name: 'ASC' } });
    return devices.map(({ password, ...rest }) => ({ ...rest, hasPassword: !!password }));
  }

  @Post('devices')
  async createDevice(@Body() dto: CreateTimekeepingDeviceDto) {
    if (!dto.password) {
      throw new BadRequestException('Vui lòng nhập mật khẩu thiết bị.');
    }
    const device = this.deviceRepository.create({
      name: dto.name.trim(),
      ipAddress: dto.ipAddress.trim(),
      port: dto.port,
      username: dto.username.trim(),
      password: dto.password,
    });
    const { password, ...saved } = await this.deviceRepository.save(device);
    return { ...saved, hasPassword: !!password };
  }

  @Put('devices/:id')
  async updateDevice(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateTimekeepingDeviceDto,
  ) {
    const device = await this.deviceRepository.findOne({ where: { id } });
    if (!device) throw new NotFoundException('Không tìm thấy máy chấm công.');
    if (dto.name !== undefined) device.name = dto.name.trim();
    if (dto.ipAddress !== undefined) device.ipAddress = dto.ipAddress.trim();
    if (dto.port !== undefined) device.port = dto.port;
    if (dto.username !== undefined) device.username = dto.username.trim();
    // Bỏ trống mật khẩu khi sửa = giữ mật khẩu cũ (API danh sách không trả mật khẩu về).
    if (dto.password) device.password = dto.password;
    const { password, ...saved } = await this.deviceRepository.save(device);
    return { ...saved, hasPassword: !!password };
  }

  @Delete('devices/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  async deleteDevice(@Param('id', ParseUUIDPipe) id: string): Promise<void> {
    await this.deviceRepository.delete(id);
  }

  @Post('sync-student/:studentId')
  async syncStudent(
    @Param('studentId', ParseUUIDPipe) studentId: string,
    @Body() body?: { status?: boolean },
  ): Promise<{ success: boolean; isSyncedToDevice: boolean }> {
    const newStatus = await this.syncStudentUseCase.execute(studentId, body?.status);
    return { success: true, isSyncedToDevice: newStatus };
  }

  @Post('sync-teacher/:teacherId')
  async syncTeacher(
    @Param('teacherId', ParseUUIDPipe) teacherId: string,
    @Body() body?: { status?: boolean },
  ): Promise<{ success: boolean; isSyncedToDevice: boolean }> {
    const teacher = await this.teacherRepository.findOne({ where: { id: teacherId } });
    if (!teacher) {
      throw new NotFoundException(`Giáo viên không tồn tại trên hệ thống.`);
    }
    const newStatus = body?.status !== undefined ? body.status : !teacher.isSyncedToDevice;
    teacher.isSyncedToDevice = newStatus;
    await this.teacherRepository.save(teacher);
    return { success: true, isSyncedToDevice: newStatus };
  }

  @Post('setup-webhook/:deviceId')
  async setupWebhook(
    @Param('deviceId', ParseUUIDPipe) deviceId: string,
    @Body() body: SetupWebhookDto,
  ): Promise<{ success: boolean }> {
    await this.configureWebhookUseCase.execute(deviceId, body.serverIp, body.serverPort);
    return { success: true };
  }

  @Post('sync-time/:deviceId')
  async syncTime(@Param('deviceId', ParseUUIDPipe) deviceId: string): Promise<{ success: boolean }> {
    await this.syncTimeUseCase.execute(deviceId);
    return { success: true };
  }

  @Post('manual-reconcile')
  async manualReconcile(@Body() body: ManualReconcileDto): Promise<{ success: boolean; eventsProcessed: number }> {
    const result = await this.reconcileUseCase.execute(body.date);
    return { success: true, eventsProcessed: result.eventsProcessed };
  }
}
