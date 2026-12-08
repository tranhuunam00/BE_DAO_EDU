import { NestFactory } from '@nestjs/core';
import { Logger, ValidationPipe } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { json, urlencoded, NextFunction, Request, Response } from 'express';
import { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import { TypeOrmExceptionFilter } from './infrastructure/persistence/typeorm/typeorm-exception.filter';

const logger = new Logger('Bootstrap');

/** Danh sách origin được phép gọi API (CORS), lấy từ CORS_ORIGINS="https://a.com,https://b.com". */
function resolveCorsOrigins(): string[] {
  const configured = (process.env.CORS_ORIGINS || '')
    .split(',')
    .map((o) => o.trim().replace(/\/$/, ''))
    .filter(Boolean);
  if (configured.length > 0) return configured;
  if (process.env.NODE_ENV !== 'production') {
    return ['http://localhost:5173', 'http://127.0.0.1:5173', 'http://localhost:4173'];
  }
  logger.warn('CORS_ORIGINS chưa được cấu hình: mọi request cross-origin từ trình duyệt sẽ bị chặn.');
  return [];
}

function securityHeaders(req: Request, res: Response, next: NextFunction) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  if (!req.path.startsWith('/api/docs')) {
    // API chỉ trả JSON: không cho nhúng, không chạy script.
    res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
  }
  if (req.secure) {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  next();
}

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);

  // Chỉ tin X-Forwarded-* khi request đi qua reverse proxy cùng máy (nginx). Không thể giả mạo IP từ bên ngoài.
  app.set('trust proxy', process.env.TRUST_PROXY || 'loopback');
  app.disable('x-powered-by');
  app.use(securityHeaders);

  app.setGlobalPrefix('api');

  // Giới hạn body (ảnh đại diện base64). 50MB trước đây cho phép DoS bằng payload lớn.
  const bodyLimit = process.env.BODY_LIMIT || '12mb';
  app.use(json({ limit: bodyLimit }));
  app.use(urlencoded({ extended: true, limit: bodyLimit }));

  // Swagger chỉ bật ngoài production, hoặc khi bật tường minh ENABLE_SWAGGER=true.
  const swaggerEnabled =
    process.env.ENABLE_SWAGGER === 'true' || process.env.NODE_ENV !== 'production';
  if (swaggerEnabled) {
    const config = new DocumentBuilder()
      .setTitle('DAO EDU API')
      .setDescription(
        'Tài liệu hướng dẫn sử dụng API cho hệ thống quản lý giáo dục DAO EDU',
      )
      .setVersion('1.0')
      .addBearerAuth({
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
        name: 'JWT',
        description: 'Nhập JWT Token tại đây để xác thực',
        in: 'header',
      })
      .build();
    const document = SwaggerModule.createDocument(app, config);
    SwaggerModule.setup('api/docs', app, document, {
      swaggerOptions: {
        persistAuthorization: true,
      },
    });
  }

  // FE gửi JWT qua header Authorization (không dùng cookie) nên không cần credentials.
  const allowedOrigins = new Set(resolveCorsOrigins());
  app.enableCors({
    origin: (origin, callback) => {
      // Request không có Origin (server-to-server, máy chấm công, curl) không chịu CORS.
      if (!origin || allowedOrigins.has(origin)) return callback(null, true);
      return callback(null, false);
    },
    methods: 'GET,HEAD,PUT,PATCH,POST,DELETE,OPTIONS',
    allowedHeaders: ['Content-Type', 'Authorization', 'x-student-id', 'x-dao-edu-scanner-token'],
    credentials: false,
    maxAge: 600,
  });

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
      forbidNonWhitelisted: true,
    }),
  );

  app.useGlobalFilters(new TypeOrmExceptionFilter());

  const port = process.env.PORT ?? 5000;
  await app.listen(port);
  logger.log(`NestJS application running on: http://localhost:${port}/api`);
  if (swaggerEnabled) {
    logger.log(`Swagger documentation available at: http://localhost:${port}/api/docs`);
  }
}
bootstrap();
