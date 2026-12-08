import { Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcryptjs';
import { IUserRepository } from '../../domain/repositories/user-repository.interface';
import { LoginDto } from '../dtos/auth.dto';
import { User } from '../../domain/entities/user.entity';
import {
  ACCESS_TOKEN_TTL,
  REFRESH_TOKEN_TTL,
  buildAccessPayload,
  buildRefreshPayload,
  hashRefreshToken,
} from '../../infrastructure/security/auth-tokens';

const INVALID_CREDENTIALS = 'Email hoặc mật khẩu không chính xác';
// Hash giả để thời gian phản hồi khi email không tồn tại ≈ khi sai mật khẩu (chống dò tài khoản).
const DUMMY_HASH = bcrypt.hashSync(`dummy-${Date.now()}-${Math.random()}`, 10);

@Injectable()
export class LoginUseCase {
  constructor(
    private readonly userRepository: IUserRepository,
    private readonly jwtService: JwtService,
  ) {}

  async execute(dto: LoginDto): Promise<{ accessToken: string; refreshToken: string; user: User }> {
    const user = await this.userRepository.findByEmail(dto.email);
    const isMatch = await bcrypt.compare(dto.password, user?.passwordHash || DUMMY_HASH);
    if (!user || !isMatch) {
      throw new UnauthorizedException(INVALID_CREDENTIALS);
    }
    if (!user.isActive) {
      throw new UnauthorizedException('Tài khoản đã bị vô hiệu hóa');
    }

    const accessToken = this.jwtService.sign(buildAccessPayload(user), { expiresIn: ACCESS_TOKEN_TTL });
    const refreshToken = this.jwtService.sign(buildRefreshPayload(user.id), { expiresIn: REFRESH_TOKEN_TTL });

    user.refreshTokenHash = hashRefreshToken(refreshToken);
    await this.userRepository.save(user);

    // Remove passwordHash and refreshTokenHash from return object but preserve class methods
    delete (user as any).passwordHash;
    delete (user as any).refreshTokenHash;

    return {
      accessToken,
      refreshToken,
      user,
    };
  }
}
