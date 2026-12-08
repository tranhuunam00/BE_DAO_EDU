import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
  BadRequestException,
  Request,
  NotFoundException,
  Put,
  Delete,
} from '@nestjs/common';
import {
  ApiTags,
  ApiOperation,
  ApiResponse,
  ApiBearerAuth,
  ApiQuery,
} from '@nestjs/swagger';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, In, Not } from 'typeorm';

import { JwtAuthGuard } from '../../infrastructure/security/jwt-auth.guard';
import { RolesGuard } from '../../infrastructure/security/roles.guard';
import { Roles } from '../../infrastructure/security/roles.decorator';
import { Role } from '../../domain/value-objects/role.enum';
import { SessionStatus } from '../../domain/value-objects/session-status.enum';
import { AddStudentUseCase } from '../../application/use-cases/add-student.use-case';
import { GetStudentsUseCase } from '../../application/use-cases/get-students.use-case';
import { GetStudentByIdUseCase } from '../../application/use-cases/get-student-by-id.use-case';
import { UpdateStudentUseCase } from '../../application/use-cases/update-student.use-case';
import { GetStudentTuitionReportUseCase } from '../../modules/billing/application/use-cases/get-student-tuition-report.use-case';
import { CalculateStudentTuitionUseCase } from '../../modules/billing/application/use-cases/calculate-student-tuition.use-case';

import {
  CreateStudentDto,
  UpdateStudentDto,
} from '../../application/dtos/student.dto';
import { ClassStudentOrmEntity } from '../../infrastructure/persistence/typeorm/entities/class-student.orm-entity';
import { ClassSessionOrmEntity } from '../../infrastructure/persistence/typeorm/entities/class-session.orm-entity';
import { StudentAttendanceOrmEntity } from '../../infrastructure/persistence/typeorm/entities/student-attendance.orm-entity';
import { StudentOrmEntity } from '../../infrastructure/persistence/typeorm/entities/student.orm-entity';
import { StudentMonthlyBillOrmEntity } from '../../infrastructure/persistence/typeorm/entities/student-monthly-bill.orm-entity';
import { StudentMonthlyBillItemOrmEntity } from '../../infrastructure/persistence/typeorm/entities/student-monthly-bill-item.orm-entity';
import { UserOrmEntity } from '../../infrastructure/persistence/typeorm/entities/user.orm-entity';

@ApiTags('Học sinh (Students)')
@ApiBearerAuth()
@Controller('students')
@UseGuards(JwtAuthGuard, RolesGuard)
export class StudentController {
  constructor(
    private readonly addStudentUseCase: AddStudentUseCase,
    private readonly getStudentsUseCase: GetStudentsUseCase,
    private readonly getStudentByIdUseCase: GetStudentByIdUseCase,
    private readonly updateStudentUseCase: UpdateStudentUseCase,
    private readonly getStudentTuitionReportUseCase: GetStudentTuitionReportUseCase,
    private readonly calculateStudentTuitionUseCase: CalculateStudentTuitionUseCase,
    @InjectRepository(ClassStudentOrmEntity)
    private readonly classStudentRepo: Repository<ClassStudentOrmEntity>,
    @InjectRepository(ClassSessionOrmEntity)
    private readonly sessionRepo: Repository<ClassSessionOrmEntity>,
    @InjectRepository(StudentOrmEntity)
    private readonly studentRepo: Repository<StudentOrmEntity>,
    @InjectRepository(StudentMonthlyBillOrmEntity)
    private readonly monthlyBillRepo: Repository<StudentMonthlyBillOrmEntity>,
    @InjectRepository(StudentMonthlyBillItemOrmEntity)
    private readonly monthlyBillItemRepo: Repository<StudentMonthlyBillItemOrmEntity>,
    @InjectRepository(StudentAttendanceOrmEntity)
    private readonly attendanceRepo: Repository<StudentAttendanceOrmEntity>,
    @InjectRepository(UserOrmEntity)
    private readonly userRepo: Repository<UserOrmEntity>,
  ) {}

  @Post()
  @Roles(Role.ADMIN)
  @ApiOperation({ summary: 'Tạo mới hồ sơ học sinh (Chỉ dành cho ADMIN)' })
  @ApiResponse({ status: 201, description: 'Tạo học sinh mới thành công' })
  @ApiResponse({
    status: 400,
    description: 'Dữ liệu đầu vào không hợp lệ hoặc thiếu trường bắt buộc',
  })
  @ApiResponse({
    status: 409,
    description: 'Email tài khoản đăng nhập học sinh đã tồn tại',
  })
  @ApiResponse({
    status: 403,
    description: 'Từ chối truy cập (Bạn không phải ADMIN)',
  })
  async create(@Body() dto: CreateStudentDto) {
    return this.addStudentUseCase.execute(dto);
  }

  @Get()
  @Roles(Role.ADMIN, Role.TEACHER)
  @ApiOperation({
    summary:
      'Lấy danh sách tất cả học sinh có phân trang và bộ lọc (Dành cho ADMIN & TEACHER)',
  })
  @ApiQuery({
    name: 'page',
    required: false,
    description: 'Số trang muốn lấy',
    example: 1,
  })
  @ApiQuery({
    name: 'limit',
    required: false,
    description: 'Số bản ghi mỗi trang',
    example: 10,
  })
  @ApiQuery({
    name: 'search',
    required: false,
    description: 'Từ khóa tìm kiếm (Họ tên, mã học sinh, ĐT, email)',
  })
  @ApiQuery({
    name: 'status',
    required: false,
    description: 'Lọc theo trạng thái học tập',
  })
  @ApiQuery({
    name: 'province',
    required: false,
    description: 'Lọc theo Tỉnh / Thành phố',
  })
  @ApiResponse({ status: 200, description: 'Lấy danh sách thành công' })
  @ApiResponse({ status: 401, description: 'Yêu cầu token xác thực' })
  @ApiResponse({
    status: 403,
    description: 'Từ chối truy cập (Học sinh không có quyền xem danh sách này)',
  })
  async findAll(
    @Query('page') page?: string,
    @Query('limit') limit?: string,
    @Query('search') search?: string,
    @Query('status') status?: string,
    @Query('province') province?: string,
    @Query('noClass') noClass?: string,
  ) {
    const result = await this.getStudentsUseCase.execute({
      page: page ? parseInt(page, 10) : undefined,
      limit: limit ? parseInt(limit, 10) : undefined,
      search,
      status,
      province,
      noClass: noClass === 'true' || noClass === '1',
    });

    const userIds = result.students.map((s) => s.userId).filter((id): id is string => !!id);
    const siblingMap: Record<string, string[]> = {};

    if (userIds.length > 0) {
      const allShared = await this.studentRepo.find({
        where: { userId: In(userIds) },
      });
      
      for (const s of allShared) {
        if (s.userId) {
          if (!siblingMap[s.userId]) {
            siblingMap[s.userId] = [];
          }
          siblingMap[s.userId].push(`${s.lastName} ${s.firstName}`);
        }
      }
    }

    const mappedStudents = result.students.map((s) => {
      const allNames = s.userId ? siblingMap[s.userId] || [] : [];
      const currentName = `${s.lastName} ${s.firstName}`;
      const siblings = allNames.filter((name) => name !== currentName);
      return {
        ...s,
        siblings,
      };
    });

    return {
      ...result,
      students: mappedStudents,
    };
  }

  @Get('tuition-bulk')
  @Roles(Role.ADMIN)
  @ApiOperation({
    summary:
      'Tính học phí cho tất cả học sinh trong khoảng thời gian (Kế Toán)',
  })
  async getTuitionBulk(
    @Query('startDate') startDate: string,
    @Query('endDate') endDate: string,
  ) {
    const students = await this.studentRepo.find({
      order: { lastName: 'ASC', firstName: 'ASC' },
    });
    const results: any[] = [];

    for (const student of students) {
      const { summaries } = await this.calculateStudentTuitionUseCase.execute({
        studentId: student.id,
        startDate,
        endDate,
        onlyLockedSessions: true,
      });

      let totalAmount = 0;
      let totalSessions = 0;
      for (const summary of summaries) {
        totalAmount += summary.totalTuitionAmount;
        totalSessions += summary.sessions.filter((s) => s.isBilled).length;
      }

      results.push({
        studentId: student.id,
        studentCode: student.studentId,
        name: `${student.lastName} ${student.firstName}`,
        nickName: student.nickName,
        mobile: student.mobile,
        status: student.status,
        totalSessions,
        totalAmount,
      });
    }

    const grandTotal = results.reduce((sum, r) => sum + r.totalAmount, 0);
    return { students: results, grandTotal, startDate, endDate };
  }

  @Get('check-mobile')
  @Roles(Role.ADMIN)
  @ApiOperation({ summary: 'Kiểm tra trùng số điện thoại và danh sách học sinh đang sử dụng' })
  async checkMobile(
    @Query('mobile') mobile: string,
    @Query('excludeStudentId') excludeStudentId?: string,
  ) {
    if (!mobile) {
      throw new BadRequestException('Số điện thoại không được để trống.');
    }
    const cleanMobile = mobile.trim();
    const query = this.studentRepo.createQueryBuilder('student')
      .where('student.mobile = :mobile', { mobile: cleanMobile });
    if (excludeStudentId) {
      query.andWhere('student.id != :excludeStudentId', { excludeStudentId });
    }
    const students = await query.getMany();

    const user = await this.userRepo.findOne({
      where: { email: cleanMobile.toLowerCase() },
    });

    const studentList = students.map(s => {
      let age: number | null = null;
      if (s.birthdate) {
        const birthDate = new Date(s.birthdate);
        const today = new Date();
        age = today.getFullYear() - birthDate.getFullYear();
        const m = today.getMonth() - birthDate.getMonth();
        if (m < 0 || (m === 0 && today.getDate() < birthDate.getDate())) {
          age--;
        }
      }
      return {
        id: s.id,
        studentId: s.studentId,
        firstName: s.firstName,
        lastName: s.lastName,
        age,
      };
    });

    if (studentList.length === 0 && user) {
      studentList.push({
        id: user.id,
        studentId: 'Tài khoản người dùng',
        firstName: '',
        lastName: user.name,
        age: null,
      });
    }

    return {
      exists: studentList.length > 0,
      students: studentList,
    };
  }

  @Get('me/profiles')
  @Roles(Role.STUDENT)
  @ApiOperation({ summary: 'Lấy danh sách hồ sơ học sinh (chị em) cùng tài khoản' })
  async getMyProfiles(@Request() req: any) {
    const students = await this.studentRepo.find({
      where: { userId: req.user.sub },
    });
    return students;
  }

  private async getActiveStudent(req: any): Promise<StudentOrmEntity> {
    const userId = req?.user?.sub;
    const headerStudentId = req?.headers?.['x-student-id'];
    if (headerStudentId && typeof headerStudentId === 'string' && userId) {
      const student = await this.studentRepo.findOne({
        where: { id: headerStudentId, userId },
      });
      if (student) return student;
    }
    
    const student = await this.studentRepo.findOne({
      where: { userId },
    });
    if (!student) throw new NotFoundException('Không tìm thấy hồ sơ học sinh');
    return student;
  }

  @Get('me')
  @Roles(Role.STUDENT)
  @ApiOperation({
    summary: 'Lấy thông tin cá nhân của học sinh đang đăng nhập',
  })
  async getMyProfile(@Request() req: any) {
    return this.getActiveStudent(req);
  }

  @Put('me')
  @Roles(Role.STUDENT)
  @ApiOperation({
    summary: 'Cập nhật thông tin cá nhân của học sinh đang đăng nhập',
  })
  async updateMyProfile(@Request() req: any, @Body() dto: UpdateStudentDto) {
    const student = await this.getActiveStudent(req);

    // Only allow updating certain fields for student role to prevent privilege escalation
    const allowedDto: UpdateStudentDto = {
      birthdate: dto.birthdate,
      email: dto.email,
      primaryAddress: dto.primaryAddress,
      avatar: dto.avatar,
      loginPassword: dto.loginPassword,
      otherPhone1: dto.otherPhone1,
      otherPhone2: dto.otherPhone2,
      province: dto.province,
      districtWard: dto.districtWard,
      oldAddress: dto.oldAddress,
    };

    return this.updateStudentUseCase.execute(student.id, allowedDto);
  }

  @Get('me/tuition')
  @Roles(Role.STUDENT)
  @ApiOperation({
    summary: 'Lấy danh sách hóa đơn học phí của học sinh đang đăng nhập',
  })
  async getMyTuition(@Request() req: any) {
    const student = await this.getActiveStudent(req);

    const bills = await this.monthlyBillRepo.find({
      where: { studentId: student.id },
      relations: { period: true, paymentRequest: { logs: true } },
      order: { month: 'DESC' },
    });

    const billIds = bills.map((b) => b.id);
    const attendances = billIds.length
      ? await this.attendanceRepo.find({
          where: { billId: In(billIds) },
          relations: {
            classSession: { classEntity: { courseLevel: true } },
          },
          order: { classSession: { date: 'ASC', startTime: 'ASC' } },
        })
      : [];

    const results = await Promise.all(
      bills.map(async (bill) => {
        const items = await this.monthlyBillItemRepo.find({
          where: { billId: bill.id },
        });
        if (bill.paymentRequest?.qrUrl) {
          bill.paymentRequest.qrUrl = bill.paymentRequest.qrUrl.replace('/970418-', '/BIDV-');
        }

        const billAttendances = attendances.filter((att) => att.billId === bill.id);
        const sessions = billAttendances.map((att) => {
          const sessionDate = att.classSession?.date;
          const rate = att.billedAmount !== null && att.billedAmount !== undefined
            ? Number(att.billedAmount)
            : 0;
          const amount = att.isPresent ? rate : 0;
          return {
            id: att.id,
            date: sessionDate,
            startTime: att.classSession?.startTime,
            endTime: att.classSession?.endTime,
            classId: att.classSession?.classId,
            className: att.classSession?.classEntity?.className || '',
            isPresent: att.isPresent,
            reason: att.reason,
            rate,
            amount,
          };
        });

        return { ...bill, items, sessions };
      }),
    );

    return results;
  }

  private async calculateStudentBillingItems(
    studentId: string,
    startDate: string,
    endDate: string,
  ) {
    const { summaries } = await this.calculateStudentTuitionUseCase.execute({
      studentId,
      startDate,
      endDate,
      onlyLockedSessions: true,
    });

    const items: any[] = [];
    let grandTotal = 0;

    for (const summary of summaries) {
      const billedSessions = summary.sessions.filter((s) => s.isBilled);
      if (billedSessions.length === 0) continue;

      const sorted = [...summary.sessions].sort((a, b) => b.date.localeCompare(a.date));
      const latestRate = sorted[0] ? sorted[0].rate : 0;

      const firstSess = summary.sessions[0];
      const courseName = firstSess ? firstSess.courseName : '';
      const levelName = firstSess ? firstSess.levelName : '';

      items.push({
        classId: summary.classId,
        className: summary.className,
        courseName,
        levelName,
        sessionsCount: billedSessions.length,
        rate: latestRate,
        totalAmount: summary.totalTuitionAmount,
      });
      grandTotal += summary.totalTuitionAmount;
    }

    return { items, totalAmount: grandTotal };
  }

  @Get('monthly-bills')
  @Roles(Role.ADMIN)
  @ApiOperation({
    summary: 'Lấy danh sách hóa đơn học phí theo tháng (Kế Toán)',
  })
  async getMonthlyBills(@Query('month') month: string) {
    if (!month || !/^\d{4}-\d{2}$/.test(month)) {
      throw new BadRequestException(
        'Tháng không hợp lệ. Định dạng yêu cầu là YYYY-MM',
      );
    }

    const students = await this.studentRepo.find({
      order: { lastName: 'ASC', firstName: 'ASC' },
    });
    const savedBills = await this.monthlyBillRepo.find({ where: { month } });
    const savedBillsMap = new Map(savedBills.map((b) => [b.studentId, b]));

    let waveStartDate: Date;
    let waveEndDate: Date;

    if (
      savedBills.length > 0 &&
      savedBills[0].billingStartDate &&
      savedBills[0].billingEndDate
    ) {
      waveStartDate = savedBills[0].billingStartDate;
      waveEndDate = savedBills[0].billingEndDate;
    } else {
      const today = new Date();
      const todayMonthStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}`;
      const [qYear, qMonth] = month.split('-').map(Number);
      const lastDay = new Date(qYear, qMonth, 0).getDate();
      const lastDayStr = `${qYear}-${String(qMonth).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;

      const computedEndDateStr =
        month === todayMonthStr
          ? `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`
          : lastDayStr;

      waveEndDate = new Date(computedEndDateStr);

      const latestBill = await this.monthlyBillRepo
        .createQueryBuilder('bill')
        .where('bill.billing_end_date < :waveEndDate', { waveEndDate })
        .orderBy('bill.billing_end_date', 'DESC')
        .getOne();

      if (latestBill && latestBill.billingEndDate) {
        const nextDay = new Date(latestBill.billingEndDate);
        nextDay.setDate(nextDay.getDate() + 1);
        waveStartDate = nextDay;
      } else {
        waveStartDate = new Date(
          `${qYear}-${String(qMonth).padStart(2, '0')}-01`,
        );
      }
    }

    const waveStartDateStr = `${waveStartDate.getFullYear()}-${String(waveStartDate.getMonth() + 1).padStart(2, '0')}-${String(waveStartDate.getDate()).padStart(2, '0')}`;
    const waveEndDateStr = `${waveEndDate.getFullYear()}-${String(waveEndDate.getMonth() + 1).padStart(2, '0')}-${String(waveEndDate.getDate()).padStart(2, '0')}`;

    const results: any[] = [];

    for (const student of students) {
      const savedBill = savedBillsMap.get(student.id);

      if (savedBill) {
        const savedItems = await this.monthlyBillItemRepo.find({
          where: { billId: savedBill.id },
        });
        results.push({
          id: savedBill.id,
          studentId: student.id,
          studentCode: student.studentId,
          name: `${student.lastName} ${student.firstName}`,
          nickName: student.nickName,
          mobile: student.mobile,
          status: student.status,
          totalAmount: Number(savedBill.totalAmount),
          paidAmount: Number(savedBill.paidAmount),
          paymentStatus: savedBill.status,
          paymentDate: savedBill.paymentDate,
          billingStartDate: savedBill.billingStartDate,
          billingEndDate: savedBill.billingEndDate,
          note: savedBill.note,
          isDraft: false,
          items: savedItems.map((item) => ({
            id: item.id,
            classId: item.classId,
            className: item.className,
            courseName: item.courseName,
            levelName: item.levelName,
            sessionsCount: item.sessionsCount,
            rate: Number(item.rate),
            totalAmount: Number(item.totalAmount),
          })),
        });
      } else {
        const { items, totalAmount } = await this.calculateStudentBillingItems(
          student.id,
          waveStartDateStr,
          waveEndDateStr,
        );

        results.push({
          id: null,
          studentId: student.id,
          studentCode: student.studentId,
          name: `${student.lastName} ${student.firstName}`,
          nickName: student.nickName,
          mobile: student.mobile,
          status: student.status,
          totalAmount,
          paidAmount: 0,
          paymentStatus: 'Unpaid',
          paymentDate: null,
          billingStartDate: waveStartDate,
          billingEndDate: waveEndDate,
          note: '',
          isDraft: true,
          items,
        });
      }
    }

    return results;
  }

  // Đã gỡ endpoint POST cũ (monthly-bills/pay): tạo hóa đơn/phiếu lương ngoài kỳ thanh toán
  // mà không đánh dấu bill_id/wage_id, khiến kỳ thanh toán sau tính tiền/trả lương lặp lại.
  // Thanh toán thực hiện tại màn Kế toán (payment-periods).

  @Get(':id')
  @Roles(Role.ADMIN, Role.TEACHER)
  @ApiOperation({
    summary: 'Lấy chi tiết một học sinh theo ID (Dành cho ADMIN & TEACHER)',
  })
  @ApiResponse({
    status: 200,
    description: 'Lấy thông tin học sinh thành công',
  })
  @ApiResponse({ status: 404, description: 'Không tìm thấy học sinh' })
  async findOne(@Param('id') id: string) {
    return this.getStudentByIdUseCase.execute(id);
  }

  @Patch(':id')
  @Roles(Role.ADMIN)
  @ApiOperation({ summary: 'Cập nhật thông tin học sinh (Chỉ dành cho ADMIN)' })
  @ApiResponse({ status: 200, description: 'Cập nhật thành công' })
  @ApiResponse({ status: 404, description: 'Không tìm thấy học sinh' })
  @ApiResponse({
    status: 403,
    description: 'Từ chối truy cập (Bạn không phải ADMIN)',
  })
  async update(@Param('id') id: string, @Body() dto: UpdateStudentDto) {
    return this.updateStudentUseCase.execute(id, dto);
  }

  @Get(':id/classes')
  @Roles(Role.ADMIN, Role.TEACHER)
  @ApiOperation({ summary: 'Lấy danh sách lớp học của học sinh' })
  async getStudentClasses(@Param('id') studentId: string) {
    return this.classStudentRepo.find({
      where: { studentId },
      relations: {
        classEntity: {
          course: true,
          courseLevel: true,
          center: true,
        },
      },
      order: { joinedDate: 'DESC' },
    });
  }

  @Get(':id/sessions')
  @Roles(Role.ADMIN, Role.TEACHER)
  @ApiOperation({ summary: 'Lấy lịch học cụ thể của học sinh' })
  async getStudentSessions(@Param('id') studentId: string) {
    // 1. Get all class student enrollments
    const enrollments = await this.classStudentRepo.find({
      where: { studentId },
    });

    if (enrollments.length === 0) {
      return [];
    }

    const classIds = enrollments.map((e) => e.classId);

    // 2. Query sessions of these classes
    const sessions = await this.sessionRepo
      .createQueryBuilder('session')
      .leftJoinAndSelect('session.room', 'room')
      .leftJoinAndSelect('session.classEntity', 'classEntity')
      .leftJoinAndSelect('classEntity.course', 'course')
      .leftJoinAndSelect('classEntity.courseLevel', 'courseLevel')
      .leftJoinAndSelect('classEntity.center', 'center')
      .leftJoinAndMapOne(
        'session.attendance',
        StudentAttendanceOrmEntity,
        'attendance',
        'attendance.class_session_id = session.id AND attendance.student_id = :studentId',
        { studentId },
      )
      .where('session.class_id IN (:...classIds)', { classIds })
      .orderBy('session.date', 'DESC')
      .addOrderBy('session.start_time', 'DESC')
      .getMany();

    // 3. Filter sessions for dropped/active students strictly based on enrollment joinedDate and droppedDate
    const filtered = sessions.filter((session) => {
      const enrollment = enrollments.find((e) => e.classId === session.classId);
      if (!enrollment) return false;
      const joinedDate = enrollment.joinedDate;
      if (enrollment.status === 'Active') {
        return session.date >= joinedDate;
      }
      if (enrollment.status === 'Dropped') {
        if ((session as any).attendance) return true;

        const droppedDate = enrollment.updatedAt
          ? new Date(enrollment.updatedAt).toISOString().split('T')[0]
          : enrollment.joinedDate;
        return session.date >= joinedDate && session.date < droppedDate;
      }
      return false;
    });

    return filtered;
  }

  @Get(':id/tuition-report')
  @Roles(Role.ADMIN)
  @ApiOperation({
    summary: 'Tính tiền học phí cho học sinh trong khoảng thời gian',
  })
  async getTuitionReport(
    @Param('id') studentId: string,
    @Query('startDate') startDate: string,
    @Query('endDate') endDate: string,
  ) {
    return this.getStudentTuitionReportUseCase.execute(
      studentId,
      startDate,
      endDate,
    );
  }

  @Delete(':id')
  @Roles(Role.ADMIN)
  @ApiOperation({
    summary: 'Xóa học sinh khi chưa bao giờ vào lớp và chưa từng điểm danh (Chỉ dành cho ADMIN)',
  })
  @ApiResponse({ status: 200, description: 'Xóa học sinh thành công' })
  @ApiResponse({
    status: 400,
    description: 'Học sinh đã điểm danh, không thể xóa',
  })
  @ApiResponse({ status: 404, description: 'Không tìm thấy học sinh' })
  async remove(@Param('id') id: string) {
    const student = await this.studentRepo.findOne({ where: { id } });
    if (!student) {
      throw new NotFoundException('Không tìm thấy học sinh');
    }

    // 1. Kiểm tra xem học sinh đã từng điểm danh buổi nào chưa
    const attendanceCount = await this.attendanceRepo.count({
      where: { studentId: id },
    });
    if (attendanceCount > 0) {
      throw new BadRequestException(
        'Học sinh đã có dữ liệu điểm danh trên hệ thống, không thể xóa.',
      );
    }

    // 2. Xóa các liên kết lớp học của học sinh này (cho dù là Active hay Dropped) để tránh lỗi khoá ngoại
    await this.classStudentRepo.delete({ studentId: id });

    // 3. Thực hiện xóa học sinh
    await this.studentRepo.delete(id);

    // 4. Nếu học sinh có tài khoản đăng nhập, thực hiện xóa tài khoản đăng nhập nếu không còn ai dùng chung
    if (student.userId) {
      const otherStudentsCount = await this.studentRepo.count({
        where: { userId: student.userId, id: Not(id) },
      });
      if (otherStudentsCount === 0) {
        await this.userRepo.delete(student.userId);
      }
    }

    return { success: true, message: 'Đã xóa học sinh thành công.' };
  }
}

