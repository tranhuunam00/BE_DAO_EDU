import { ApiProperty } from '@nestjs/swagger';
import { IsString, IsOptional, IsNotEmpty, IsNumber, IsBoolean, IsArray, ValidateNested, IsDateString, Min, Max, Allow, IsIn } from 'class-validator';
import { Transform, Type } from 'class-transformer';

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
/** Chấp nhận cả tên đầy đủ ("Monday") và chuẩn hóa về dạng ngắn mà bộ sinh lịch dùng ("Mon"). */
const normalizeWeekday = ({ value }: { value: unknown }) => {
  if (typeof value !== 'string') return value;
  const v = value.trim().slice(0, 3).toLowerCase();
  const found = WEEKDAYS.find((d) => d.toLowerCase() === v);
  return found ?? value;
};

export class ClassScheduleDto {
  @ApiProperty({ required: false })
  @IsString() @IsOptional() roomId?: string;

  @ApiProperty({ example: 'Sat', description: 'Thứ trong tuần' })
  @Transform(normalizeWeekday)
  @IsString() @IsIn(WEEKDAYS, { message: 'weekday phải là Mon, Tue, Wed, Thu, Fri, Sat hoặc Sun' }) weekday!: string;

  @ApiProperty({ example: '14:00' })
  @IsString() @IsNotEmpty() startTime!: string;

  @ApiProperty({ example: '15:30' })
  @IsString() @IsNotEmpty() endTime!: string;

  @ApiProperty({ required: false, example: 90 })
  @IsNumber() @IsOptional() durationMins?: number;
}

export class CreateClassDto {
  @ApiProperty({ description: 'ID Chương trình học' })
  @IsString() @IsNotEmpty() courseId!: string;

  @ApiProperty({ description: 'ID Level' })
  @IsString() @IsNotEmpty() courseLevelId!: string;

  @ApiProperty({ example: 'TOAN10' })
  @IsString() @IsNotEmpty() classCode!: string;

  @ApiProperty({ example: 'Toán 10 (K10) - Thầy Dũng' })
  @IsString() @IsNotEmpty() className!: string;

  @IsString() @IsOptional() upgradeFromClassId?: string;
  @IsString() @IsOptional() typeOfClass?: string;
  @IsNumber() @IsOptional() defaultHours?: number;
  @IsString() @IsOptional() status?: string;

  @ApiProperty({ description: 'Ngày khai giảng' })
  @IsDateString() @IsNotEmpty() startDate!: string;

  @ApiProperty({ description: 'Ngày kết thúc lớp học' })
  @IsDateString() @IsNotEmpty() finishDate!: string;
  @IsString() @IsOptional() syllabusBy?: string;
  @IsNumber() @IsOptional() maxSize?: number;
  @IsBoolean() @IsOptional() skipHolidays?: boolean;
  @IsString() @IsOptional() description?: string;
  @IsString() @IsOptional() mainTeacherId?: string;
  @IsString() @IsOptional() assignedTo?: string;
  @IsString() @IsOptional() csoName?: string;
  @IsString() @IsOptional() centerId?: string;
  @IsString() @IsOptional() assistantId?: string;

  @ApiProperty({ required: false, type: [ClassScheduleDto], description: 'Lịch học cố định' })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ClassScheduleDto)
  @IsOptional()
  schedules?: ClassScheduleDto[];
}

export class UpdateClassDto {
  @IsString() @IsOptional() courseId?: string;
  @IsString() @IsOptional() courseLevelId?: string;
  @IsString() @IsOptional() classCode?: string;
  @IsString() @IsOptional() className?: string;
  @IsString() @IsOptional() upgradeFromClassId?: string;
  @IsString() @IsOptional() typeOfClass?: string;
  @IsNumber() @IsOptional() defaultHours?: number;
  @IsString() @IsOptional() status?: string;
  @IsDateString() @IsOptional() startDate?: string;
  @IsDateString() @IsOptional() finishDate?: string;
  @IsString() @IsOptional() syllabusBy?: string;
  @IsNumber() @IsOptional() maxSize?: number;
  @IsBoolean() @IsOptional() skipHolidays?: boolean;
  @IsString() @IsOptional() description?: string;
  @IsString() @IsOptional() mainTeacherId?: string;
  @IsString() @IsOptional() assignedTo?: string;
  @IsString() @IsOptional() csoName?: string;
  @IsString() @IsOptional() centerId?: string;
  @IsString() @IsOptional() assistantId?: string;

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ClassScheduleDto)
  @IsOptional()
  schedules?: ClassScheduleDto[];
}

export class StudentEvaluationDto {
  @ApiProperty({ description: 'ID học sinh' })
  @IsString()
  @IsNotEmpty()
  studentId!: string;

  @ApiProperty({ required: false, description: 'Điểm đánh giá (dạng chuỗi, ví dụ: 8.25, 8.75)' })
  @IsString()
  @IsOptional()
  evaluationScore?: string | null;

  @ApiProperty({ required: false, description: 'Nhận xét' })
  @IsString()
  @IsOptional()
  evaluationComment?: string | null;

  @ApiProperty({ required: false, description: 'Tiêu chí 1-chạm' })
  @IsOptional()
  @Allow()
  criteria?: any;

  @ApiProperty({ required: false, description: 'Đánh dấu do AI sinh' })
  @IsOptional()
  @IsBoolean()
  isAiGenerated?: boolean;

  @ApiProperty({ required: false, description: 'Đánh dấu giáo viên đã duyệt' })
  @IsOptional()
  @IsBoolean()
  isApprovedByTeacher?: boolean;

  @ApiProperty({ required: false, description: 'Điểm số' })
  @IsOptional()
  @IsString()
  score?: string | null;

  @ApiProperty({ required: false, description: 'Nhận xét' })
  @IsOptional()
  @IsString()
  comment?: string | null;

  @ApiProperty({ required: false, description: 'Đã duyệt' })
  @IsOptional()
  @IsBoolean()
  isApproved?: boolean;

  @ApiProperty({ required: false })
  @IsOptional()
  homeworkStatus?: any;

  @ApiProperty({ required: false })
  @IsOptional()
  participation?: any;

  @ApiProperty({ required: false })
  @IsOptional()
  understanding?: any;

  @ApiProperty({ required: false })
  @IsOptional()
  behaviorTags?: any;
}

export class SaveEvaluationsDto {
  @ApiProperty({ type: [StudentEvaluationDto], description: 'Danh sách đánh giá học sinh' })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => StudentEvaluationDto)
  evaluations!: StudentEvaluationDto[];
}

export class CreateAdhocSessionDto {
  @ApiProperty({ description: 'Ngày học (YYYY-MM-DD)' })
  @IsDateString()
  @IsNotEmpty()
  date!: string;

  @ApiProperty({ example: '14:00', description: 'Giờ bắt đầu (HH:mm)' })
  @IsString()
  @IsNotEmpty()
  startTime!: string;

  @ApiProperty({ example: '15:30', description: 'Giờ kết thúc (HH:mm)' })
  @IsString()
  @IsNotEmpty()
  endTime!: string;

  @ApiProperty({ required: true, description: 'ID Phòng học' })
  @IsString()
  @IsNotEmpty()
  roomId!: string;

  @ApiProperty({ required: true, description: 'ID Giáo viên' })
  @IsString()
  @IsNotEmpty()
  teacherId!: string;

  @ApiProperty({ required: false, description: 'ID Trợ giảng' })
  @IsString()
  @IsOptional()
  assistantId?: string | null;
}

export class GenerateSessionsDto {
  @ApiProperty({ required: false, example: '2026-09-01', description: 'Ngày bắt đầu sinh lịch (YYYY-MM-DD)' })
  @IsDateString()
  @IsOptional()
  fromDate?: string;

  @ApiProperty({ required: false, description: 'Tùy chọn sinh từ ngày khai giảng của lớp học' })
  @IsOptional()
  fromStartDate?: boolean | string;
}

