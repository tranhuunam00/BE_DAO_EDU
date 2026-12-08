import { Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { IUserRepository } from '../../domain/repositories/user-repository.interface';
import { RefreshTokenDto } from '../dtos/auth.dto';
import { User } from '../../domain/entities/user.entity';
import {
  ACCESS_TOKEN_TTL,
  REFRESH_TOKEN_TTL,
  RefreshTokenPayload,
  buildAccessPayload,
  buildRefreshPayload,
  hashRefreshToken,
  refreshTokenMatches,
} from '../../infrastructure/security/auth-tokens';

@Injectable()
export class RefreshTokenUseCase {
  constructor(
    private readonly userRepository: IUserRepository,
    private readonly jwtService: JwtService,
  ) {}

  async execute(dto: RefreshTokenDto): Promise<{ accessToken: string; refreshToken: string; user: User }> {
    let payload: Partial<RefreshTokenPayload>;
    try {
      payload = await this.jwtService.verifyAsync<RefreshTokenPayload>(dto.refreshToken);
    } catch {
      throw new UnauthorizedException('Refresh Token không hợp lệ hoặc đã hết hạn');
    }

    // Access token (typ=access) không được dùng để đổi lấy refresh token mới.
    if (payload.typ !== 'refresh' || !payload.sub) {
      throw new UnauthorizedException('Refresh Token không hợp lệ hoặc đã hết hạn');
    }

    const user = await this.userRepository.findById(payload.sub);
    if (!user || !user.isActive) {
      throw new UnauthorizedException('Người dùng không tồn tại hoặc đã bị vô hiệu hóa');
    }

    // So khớp toàn bộ token (SHA-256) với token hiện hành: token đã xoay vòng hoặc đã đăng xuất sẽ bị từ chối.
    if (!refreshTokenMatches(dto.refreshToken, user.refreshTokenHash)) {
      throw new UnauthorizedException('Phiên đăng nhập đã hết hạn hoặc không hợp lệ');
    }

    const accessToken = this.jwtService.sign(buildAccessPayload(user), { expiresIn: ACCESS_TOKEN_TTL });
    const refreshToken = this.jwtService.sign(buildRefreshPayload(user.id), { expiresIn: REFRESH_TOKEN_TTL });

    user.refreshTokenHash = hashRefreshToken(refreshToken);
    await this.userRepository.save(user);

    delete (user as any).passwordHash;
    delete (user as any).refreshTokenHash;

    return {
      accessToken,
      refreshToken,
      user,
    };
  }

  /** Thu hồi refresh token hiện hành (đăng xuất). */
  async revoke(userId: string): Promise<void> {
    const user = await this.userRepository.findById(userId);
    if (!user || !user.refreshTokenHash) return;
    user.refreshTokenHash = null;
    await this.userRepository.save(user);
  }
}
