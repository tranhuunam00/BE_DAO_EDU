import { Controller, Get, Post, Put, Body, Param, Query, UseGuards, ParseUUIDPipe } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { IsIn, IsInt, IsNotEmpty, IsOptional, IsString, IsUUID, MaxLength, Max, Min } from 'class-validator';
import { RoomOrmEntity } from '../../infrastructure/persistence/typeorm/entities/room.orm-entity';
import { JwtAuthGuard } from '../../infrastructure/security/jwt-auth.guard';
import { RolesGuard } from '../../infrastructure/security/roles.guard';
import { Roles } from '../../infrastructure/security/roles.decorator';
import { Role } from '../../domain/value-objects/role.enum';

export class CreateRoomDto {
  @IsUUID()
  centerId!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name!: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(1000)
  capacity?: number;

  // CenterDetail gửi kèm trạng thái khi tạo phòng.
  @IsOptional()
  @IsIn(['Active', 'Inactive'])
  status?: string;
}

export class UpdateRoomDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(1000)
  capacity?: number;

  @IsOptional()
  @IsIn(['Active', 'Inactive'])
  status?: string;
}

@ApiTags('Rooms')
@ApiBearerAuth()
@Controller('rooms')
@UseGuards(JwtAuthGuard, RolesGuard)
export class RoomController {
  constructor(
    @InjectRepository(RoomOrmEntity)
    private readonly roomRepo: Repository<RoomOrmEntity>,
  ) {}

  @Get()
  @Roles(Role.ADMIN, Role.TEACHER)
  @ApiOperation({ summary: 'Lấy danh sách phòng học' })
  async findAll(@Query('centerId') centerId?: string, @Query('status') status?: string) {
    const where: Record<string, string> = {};
    if (centerId) where.centerId = centerId;
    if (status) where.status = status;
    return this.roomRepo.find({ where, order: { name: 'ASC' } });
  }

  /** Trang tạo lớp (admin và giáo viên) cho phép thêm nhanh phòng học. */
  @Post()
  @Roles(Role.ADMIN, Role.TEACHER)
  @ApiOperation({ summary: 'Tạo phòng học mới' })
  async create(@Body() body: CreateRoomDto) {
    const room = this.roomRepo.create({
      centerId: body.centerId,
      name: body.name.trim(),
      capacity: body.capacity || 30,
      status: body.status || 'Active',
    });
    return this.roomRepo.save(room);
  }

  @Put(':id')
  @Roles(Role.ADMIN)
  @ApiOperation({ summary: 'Cập nhật phòng học' })
  async update(@Param('id', ParseUUIDPipe) id: string, @Body() body: UpdateRoomDto) {
    const room = await this.roomRepo.findOneOrFail({ where: { id } });
    if (body.name !== undefined) room.name = body.name.trim();
    if (body.capacity !== undefined) room.capacity = body.capacity;
    if (body.status !== undefined) room.status = body.status;
    return this.roomRepo.save(room);
  }
}
