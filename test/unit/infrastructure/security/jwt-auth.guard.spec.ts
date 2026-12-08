import { ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { JwtAuthGuard } from '../../../../src/infrastructure/security/jwt-auth.guard';
import { buildAccessPayload, buildRefreshPayload } from '../../../../src/infrastructure/security/auth-tokens';
import { sanitizeForAudit } from '../../../../src/infrastructure/security/audit-log.interceptor';
import { Role } from '../../../../src/domain/value-objects/role.enum';

describe('JwtAuthGuard', () => {
  const jwt = new JwtService({ secret: 'unit-test-secret-at-least-32-characters!!', signOptions: { algorithm: 'HS256' } });
  const guard = new JwtAuthGuard(jwt);

  const contextFor = (token?: string) => {
    const request: any = { headers: token ? { authorization: `Bearer ${token}` } : {} };
    const ctx = {
      switchToHttp: () => ({ getRequest: () => request }),
    } as unknown as ExecutionContext;
    return { ctx, request };
  };

  it('chấp nhận access token hợp lệ và gắn user vào request', async () => {
    const token = jwt.sign(buildAccessPayload({ id: 'u1', email: 'a@b.c', role: Role.TEACHER }));
    const { ctx, request } = contextFor(token);
    await expect(guard.canActivate(ctx)).resolves.toBe(true);
    expect(request.user).toMatchObject({ sub: 'u1', role: Role.TEACHER, typ: 'access' });
  });

  it('từ chối refresh token dùng làm Bearer', async () => {
    const { ctx } = contextFor(jwt.sign(buildRefreshPayload('u1')));
    await expect(guard.canActivate(ctx)).rejects.toThrow(UnauthorizedException);
  });

  it('từ chối token không có role (định dạng cũ / giả mạo)', async () => {
    const { ctx } = contextFor(jwt.sign({ sub: 'u1', typ: 'access' }));
    await expect(guard.canActivate(ctx)).rejects.toThrow(UnauthorizedException);
  });

  it('từ chối role không tồn tại', async () => {
    const { ctx } = contextFor(jwt.sign({ sub: 'u1', role: 'SUPERADMIN', typ: 'access' }));
    await expect(guard.canActivate(ctx)).rejects.toThrow(UnauthorizedException);
  });

  it('từ chối token ký bằng secret khác', async () => {
    const other = new JwtService({ secret: 'another-secret-another-secret-123456' });
    const { ctx } = contextFor(other.sign(buildAccessPayload({ id: 'u1', email: 'a@b.c', role: Role.ADMIN })));
    await expect(guard.canActivate(ctx)).rejects.toThrow(UnauthorizedException);
  });

  it('từ chối khi không có header Authorization', async () => {
    const { ctx } = contextFor();
    await expect(guard.canActivate(ctx)).rejects.toThrow(UnauthorizedException);
  });
});

describe('sanitizeForAudit', () => {
  it('che mọi trường nhạy cảm ở mọi cấp và rút gọn ảnh base64', () => {
    const out = sanitizeForAudit({
      name: 'A',
      loginPassword: 'secret1',
      nested: { refreshToken: 'tkn', parent1CitizenId: '0123' },
      avatar: 'data:image/png;base64,' + 'A'.repeat(5000),
    }) as any;
    expect(out.name).toBe('A');
    expect(out.loginPassword).toBe('********');
    expect(out.nested.refreshToken).toBe('********');
    expect(out.nested.parent1CitizenId).toBe('********');
    expect(out.avatar).toMatch(/^\[data-url \d+ ký tự\]$/);
  });
});
