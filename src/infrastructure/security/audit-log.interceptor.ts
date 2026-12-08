import {
  Injectable,
  NestInterceptor,
  ExecutionContext,
  CallHandler,
} from '@nestjs/common';
import { Observable } from 'rxjs';
import { tap } from 'rxjs/operators';
import { DataSource } from 'typeorm';
import { NotificationLogOrmEntity } from '../persistence/typeorm/entities/notification-log.orm-entity';

const urlMap = [
  { path: '/students', label: 'học sinh', type: 'STUDENT' },
  { path: '/teachers', label: 'giáo viên', type: 'TEACHER' },
  { path: '/classes', label: 'lớp học', type: 'CLASS' },
  { path: '/courses', label: 'chương trình', type: 'COURSE' },
  { path: '/centers', label: 'trung tâm', type: 'CENTER' },
  { path: '/rooms', label: 'phòng học', type: 'ROOM' },
  { path: '/holidays', label: 'ngày nghỉ lễ', type: 'HOLIDAY' },
  { path: '/leave-requests', label: 'đơn xin nghỉ', type: 'LEAVE_REQUEST' },
  { path: '/leaves', label: 'đơn xin nghỉ', type: 'LEAVE_REQUEST' },
  { path: '/assignments', label: 'bài tập', type: 'ASSIGNMENT' },
  { path: '/accounting', label: 'kế toán', type: 'ACCOUNTING' },
  { path: '/payment-periods', label: 'kỳ thanh toán', type: 'PAYMENT' },
  { path: '/tuition-payment-requests', label: 'yêu cầu thanh toán học phí', type: 'PAYMENT' },
  { path: '/payments', label: 'giao dịch thanh toán', type: 'PAYMENT' },
  { path: '/study-materials', label: 'tài liệu học tập', type: 'STUDY_MATERIAL' },
  { path: '/contact-requests', label: 'yêu cầu liên hệ', type: 'CONTACT_REQUEST' },
  { path: '/leads', label: 'lead CRM', type: 'LEAD' },
  { path: '/facebook-lead-scans', label: 'quét Facebook lead', type: 'LEAD_SCAN' },
];

const SENSITIVE_KEY = /pass(word)?|secret|token|authorization|citizenid|cccd|otp/i;
const MAX_LOGGED_STRING = 500;

export function sanitizeForAudit(value: unknown, depth = 0): unknown {
  if (depth > 6) return '[...]';
  if (typeof value === 'string') {
    if (value.startsWith('data:')) return `[data-url ${value.length} ký tự]`;
    return value.length > MAX_LOGGED_STRING ? `${value.slice(0, MAX_LOGGED_STRING)}…` : value;
  }
  if (Array.isArray(value)) return value.slice(0, 50).map((v) => sanitizeForAudit(v, depth + 1));
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, v] of Object.entries(value as Record<string, unknown>)) {
      out[key] = SENSITIVE_KEY.test(key) ? '********' : sanitizeForAudit(v, depth + 1);
    }
    return out;
  }
  return value;
}

function getActionLabel(method: string, label: string): string {
  switch (method) {
    case 'POST':
      return `Tạo mới ${label}`;
    case 'PUT':
    case 'PATCH':
      return `Cập nhật ${label}`;
    case 'DELETE':
      return `Xóa ${label}`;
    default:
      return `Thao tác ${label}`;
  }
}

function getEventType(method: string): string {
  switch (method) {
    case 'POST':
      return 'CREATE';
    case 'PUT':
    case 'PATCH':
      return 'UPDATE';
    case 'DELETE':
      return 'DELETE';
    default:
      return 'ACTION';
  }
}

@Injectable()
export class AuditLogInterceptor implements NestInterceptor {
  constructor(private readonly dataSource: DataSource) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<any> {
    const http = context.switchToHttp();
    const request = http.getRequest();
    const response = http.getResponse();
    const { method, url, body, ip, user } = request;

    // Chỉ log các request thay đổi dữ liệu (POST, PUT, PATCH, DELETE)
    if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) {
      return next.handle();
    }

    // Tránh loop vô hạn nếu thao tác trực tiếp với logs
    if (url.includes('/notifications/logs') || url.includes('/notifications')) {
      return next.handle();
    }

    // Tìm xem URL thuộc module nào
    const matched = urlMap.find((item) => url.includes(item.path));
    if (!matched) {
      return next.handle();
    }

    return next.handle().pipe(
      tap({
        next: async () => {
          try {
            const userId = user?.sub || user?.id || null;

            // Che mọi trường nhạy cảm ở mọi cấp (loginPassword, refreshToken, CCCD...) và cắt chuỗi lớn (ảnh base64).
            const sanitizedBody = sanitizeForAudit(body);

            const title = getActionLabel(method, matched.label);
            const eventType = getEventType(method);

            await this.dataSource
              .getRepository(NotificationLogOrmEntity)
              .save({
                notificationId: null,
                userId,
                eventType,
                notificationType: matched.type,
                title,
                metadata: {
                  url,
                  ip,
                  body: sanitizedBody,
                  statusCode: response.statusCode,
                },
              });
          } catch (e) {
            console.error('AuditLogInterceptor failed to save log:', e);
          }
        },
      }),
    );
  }
}
