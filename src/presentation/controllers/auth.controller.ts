import { Body, Controller, Post, HttpCode, HttpStatus, UseGuards, Request } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth } from '@nestjs/swagger';
import { RegisterUseCase } from '../../application/use-cases/register.use-case';
import { LoginUseCase } from '../../application/use-cases/login.use-case';
import { RefreshTokenUseCase } from '../../application/use-cases/refresh-token.use-case';
import { RegisterDto, LoginDto, RefreshTokenDto } from '../../application/dtos/auth.dto';
import { JwtAuthGuard } from '../../infrastructure/security/jwt-auth.guard';
import { RolesGuard } from '../../infrastructure/security/roles.guard';
import { Roles } from '../../infrastructure/security/roles.decorator';
import { Role } from '../../domain/value-objects/role.enum';
import { RateLimit } from '../../infrastructure/security/rate-limit.guard';

const FIFTEEN_MINUTES = 15 * 60 * 1000;

@ApiTags('Xác thực & Tài khoản (Authentication)')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly registerUseCase: RegisterUseCase,
    private readonly loginUseCase: LoginUseCase,
    private readonly refreshTokenUseCase: RefreshTokenUseCase,
  ) {}

  /**
   * Chỉ ADMIN được tạo tài khoản qua endpoint này.
   * Trước đây endpoint public cho phép bất kỳ ai tự đăng ký với role ADMIN.
   */
  @Post('register')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.ADMIN)
  @ApiBearerAuth()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: '[ADMIN] Tạo tài khoản người dùng mới (ADMIN/TEACHER/STUDENT)' })
  @ApiResponse({ status: 201, description: 'Tạo tài khoản thành công' })
  @ApiResponse({ status: 400, description: 'Email đã tồn tại hoặc dữ liệu đầu vào không hợp lệ' })
  async register(@Body() dto: RegisterDto) {
    return this.registerUseCase.execute(dto);
  }

  @Post('login')
  @RateLimit({ limit: 50, windowMs: FIFTEEN_MINUTES, bodyKey: 'email', bodyLimit: 10 })
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Đăng nhập hệ thống lấy JWT Token' })
  @ApiResponse({ status: 200, description: 'Đăng nhập thành công, trả về Access Token, Refresh Token và thông tin tài khoản' })
  @ApiResponse({ status: 401, description: 'Email hoặc mật khẩu không chính xác' })
  @ApiResponse({ status: 429, description: 'Đăng nhập sai quá nhiều lần' })
  async login(@Body() dto: LoginDto) {
    return this.loginUseCase.execute(dto);
  }

  @Post('refresh')
  @RateLimit({ limit: 60, windowMs: FIFTEEN_MINUTES })
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Làm mới Access Token từ Refresh Token (Xoay vòng token)' })
  @ApiResponse({ status: 200, description: 'Làm mới token thành công, trả về cặp token mới' })
  @ApiResponse({ status: 401, description: 'Refresh Token không hợp lệ hoặc đã hết hạn' })
  async refresh(@Body() dto: RefreshTokenDto) {
    return this.refreshTokenUseCase.execute(dto);
  }

  @Post('logout')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Đăng xuất: thu hồi refresh token hiện hành' })
  async logout(@Request() req: { user: { sub: string } }) {
    await this.refreshTokenUseCase.revoke(req.user.sub);
  }
}
