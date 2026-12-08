import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Request } from 'express';
import { isAccessTokenPayload } from './auth-tokens';

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(private readonly jwtService: JwtService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<Request>();
    const token = this.extractTokenFromHeader(request);

    if (!token) {
      throw new UnauthorizedException('Yêu cầu token xác thực');
    }

    let payload: unknown;
    try {
      // Secret và thuật toán (HS256) lấy từ cấu hình JwtModule toàn cục.
      payload = await this.jwtService.verifyAsync(token);
    } catch {
      throw new UnauthorizedException('Token không hợp lệ hoặc đã hết hạn');
    }

    // Chỉ chấp nhận access token có role hợp lệ. Refresh token (typ=refresh, không có role)
    // không được dùng để gọi API.
    if (!isAccessTokenPayload(payload)) {
      throw new UnauthorizedException('Token không hợp lệ hoặc đã hết hạn');
    }

    request['user'] = payload;
    return true;
  }

  private extractTokenFromHeader(request: Request): string | undefined {
    const [type, token] = request.headers.authorization?.split(' ') ?? [];
    return type === 'Bearer' ? token : undefined;
  }
}
