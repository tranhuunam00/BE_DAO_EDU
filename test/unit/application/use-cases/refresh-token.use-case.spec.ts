import { UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { RefreshTokenUseCase } from '../../../../src/application/use-cases/refresh-token.use-case';
import { IUserRepository } from '../../../../src/domain/repositories/user-repository.interface';
import { User } from '../../../../src/domain/entities/user.entity';
import { Role } from '../../../../src/domain/value-objects/role.enum';
import {
  buildAccessPayload,
  buildRefreshPayload,
  hashRefreshToken,
} from '../../../../src/infrastructure/security/auth-tokens';

describe('RefreshTokenUseCase', () => {
  // JwtService thật để kiểm tra đúng các token thật (không mock chữ ký).
  const jwt = new JwtService({ secret: 'unit-test-secret-at-least-32-characters!!', signOptions: { algorithm: 'HS256' } });
  let userRepository: jest.Mocked<IUserRepository>;
  let useCase: RefreshTokenUseCase;
  // "Hàng trong DB": mỗi lần findById trả về object mới, save ghi lại trạng thái (giống repository thật).
  let row: { refreshTokenHash: string | null; isActive: boolean };
  const user = { id: 'user-1', email: 'test@test.com', role: Role.STUDENT };

  const issueRefresh = () => jwt.sign(buildRefreshPayload(user.id), { expiresIn: '7d' });
  const setStoredToken = (token: string) => { row.refreshTokenHash = hashRefreshToken(token); };

  beforeEach(() => {
    row = { refreshTokenHash: null, isActive: true };
    userRepository = {
      save: jest.fn(async (u: User) => {
        row.refreshTokenHash = u.refreshTokenHash ?? null;
        return u;
      }),
      findById: jest.fn(async () =>
        new User(user.id, user.email, 'hash', 'Test', user.role, row.isActive, row.refreshTokenHash),
      ),
      findByEmail: jest.fn(),
      findAll: jest.fn(),
      delete: jest.fn(),
    } as any;
    useCase = new RefreshTokenUseCase(userRepository, jwt);
  });

  it('từ chối token hết hạn / sai chữ ký', async () => {
    await expect(useCase.execute({ refreshToken: 'not-a-jwt' })).rejects.toThrow(UnauthorizedException);
  });

  it('cấp cặp token mới và xoay vòng hash khi refresh token hợp lệ', async () => {
    const token = issueRefresh();
    setStoredToken(token);

    const result = await useCase.execute({ refreshToken: token });

    expect(result.accessToken).toBeDefined();
    expect(result.refreshToken).not.toBe(token);
    expect(jwt.decode(result.accessToken)).toMatchObject({ sub: 'user-1', role: Role.STUDENT, typ: 'access' });
    expect(jwt.decode(result.refreshToken)).toMatchObject({ sub: 'user-1', typ: 'refresh' });
    expect(row.refreshTokenHash).toBe(hashRefreshToken(result.refreshToken));
    expect((result.user as any).passwordHash).toBeUndefined();
  });

  it('từ chối refresh token cũ sau khi đã xoay vòng', async () => {
    const oldToken = issueRefresh();
    setStoredToken(oldToken);
    const rotated = await useCase.execute({ refreshToken: oldToken });
    expect(row.refreshTokenHash).toBe(hashRefreshToken(rotated.refreshToken));

    await expect(useCase.execute({ refreshToken: oldToken })).rejects.toThrow(
      'Phiên đăng nhập đã hết hạn hoặc không hợp lệ',
    );
  });

  it('không cho đổi access token lấy refresh token mới', async () => {
    const access = jwt.sign(buildAccessPayload(user), { expiresIn: '15m' });
    setStoredToken(issueRefresh());

    await expect(useCase.execute({ refreshToken: access })).rejects.toThrow(
      'Refresh Token không hợp lệ hoặc đã hết hạn',
    );
  });

  it('từ chối khi user không có refresh token hiện hành (đã đăng xuất)', async () => {
    const token = issueRefresh();
    setStoredToken(token);
    await useCase.revoke(user.id);

    expect(row.refreshTokenHash).toBeNull();
    await expect(useCase.execute({ refreshToken: token })).rejects.toThrow(UnauthorizedException);
  });

  it('từ chối khi user bị vô hiệu hóa', async () => {
    const token = issueRefresh();
    setStoredToken(token);
    row.isActive = false;

    await expect(useCase.execute({ refreshToken: token })).rejects.toThrow(
      'Người dùng không tồn tại hoặc đã bị vô hiệu hóa',
    );
  });
});
