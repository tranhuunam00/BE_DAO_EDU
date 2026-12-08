import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'crypto';
import * as Minio from 'minio';
import { FileStoragePort } from '../../application/ports/file-storage.port';
import { requireConfig } from '../security/secret-config';

const MAX_IMAGE_BYTES = 8 * 1024 * 1024; // ảnh chụp điện thoại gửi nguyên gốc từ FE
const IMAGE_EXTENSIONS: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
};

/** Kiểm tra magic bytes: phần mở rộng/MIME do client khai không chứng minh được nội dung. */
function matchesImageSignature(buf: Buffer, mime: string): boolean {
  if (mime === 'image/png') return buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  if (mime === 'image/jpeg' || mime === 'image/jpg') return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  if (mime === 'image/gif') return buf.subarray(0, 3).toString('ascii') === 'GIF';
  if (mime === 'image/webp') return buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP';
  return false;
}

export interface StorageFile {
  originalname: string;
  mimetype: string;
  buffer: Buffer;
  size: number;
}

@Injectable()
export class MinioService extends FileStoragePort {
  private minioClient: Minio.Client;
  private bucketName: string;
  private readonly logger = new Logger(MinioService.name);

  constructor(private configService: ConfigService) {
    super();
    this.bucketName = this.configService.get<string>(
      'MINIO_BUCKET_NAME',
      'edu',
    );
    this.minioClient = new Minio.Client({
      endPoint: this.configService.get<string>('MINIO_ENDPOINT', 'localhost'),
      port: Number(this.configService.get<number>('MINIO_PORT', 9005)),
      useSSL:
        this.configService.get<string>('MINIO_USE_SSL', 'false') === 'true',
      // Không còn credential mặc định trong source: thiếu cấu hình thì không khởi động.
      accessKey: requireConfig(this.configService, 'MINIO_ACCESS_KEY'),
      secretKey: requireConfig(this.configService, 'MINIO_SECRET_KEY'),
    });
  }

  async uploadBase64Image(
    base64Str: string,
    prefix: string = 'avatars',
  ): Promise<string> {
    try {
      const match = base64Str.match(/^data:([-A-Za-z+/.]+);base64,(.+)$/s);
      if (!match || match.length !== 3) {
        throw new BadRequestException('Ảnh tải lên không hợp lệ.');
      }

      // Chỉ nhận ảnh raster thật. Trước đây MIME do client tự khai (vd: text/html, image/svg+xml)
      // được lưu nguyên lên bucket public, tức stored XSS trên domain ảnh.
      const mimeType = match[1].toLowerCase();
      const extension = IMAGE_EXTENSIONS[mimeType];
      if (!extension) {
        throw new BadRequestException('Chỉ chấp nhận ảnh PNG, JPEG, WEBP hoặc GIF.');
      }
      const buffer = Buffer.from(match[2], 'base64');
      if (buffer.length === 0 || buffer.length > MAX_IMAGE_BYTES) {
        throw new BadRequestException('Ảnh phải nhỏ hơn 8MB.');
      }
      if (!matchesImageSignature(buffer, mimeType)) {
        throw new BadRequestException('Nội dung tệp không phải ảnh hợp lệ.');
      }

      const safePrefix = prefix.replace(/[^A-Za-z0-9_-]/g, '') || 'avatars';
      const fileName = `${safePrefix}/${Date.now()}-${randomUUID()}.${extension}`;

      await this.minioClient.putObject(
        this.bucketName,
        fileName,
        buffer,
        buffer.length,
        {
          'Content-Type': mimeType,
        },
      );

      const externalEndpoint = this.configService.get<string>('MINIO_EXTERNAL_ENDPOINT');
      if (externalEndpoint) {
        let protocol = 'http';
        let host = externalEndpoint;
        if (externalEndpoint.startsWith('http://') || externalEndpoint.startsWith('https://')) {
          const targetUrl = new URL(externalEndpoint);
          protocol = targetUrl.protocol.replace(':', '');
          host = targetUrl.host;
        } else {
          const useSSL = this.configService.get<string>('MINIO_USE_SSL', 'false') === 'true';
          protocol = useSSL ? 'https' : 'http';
        }
        return `${protocol}://${host}/${this.bucketName}/${fileName}`;
      }

      const endPoint = this.configService.get<string>(
        'MINIO_ENDPOINT',
        'localhost',
      );
      const port = this.configService.get<number>('MINIO_PORT', 9005);
      const useSSL =
        this.configService.get<string>('MINIO_USE_SSL', 'false') === 'true';
      const protocol = useSSL ? 'https' : 'http';

      return `${protocol}://${endPoint}:${port}/${this.bucketName}/${fileName}`;
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`Error uploading image to MinIO: ${message}`);
      throw error;
    }
  }

  async uploadFile(file: StorageFile, prefix: string): Promise<string> {
    const safeName = file.originalname.replace(/[^a-zA-Z0-9._-]/g, '_');
    const objectKey = `${prefix}/${Date.now()}-${Math.floor(Math.random() * 100000)}-${safeName}`;
    await this.minioClient.putObject(
      this.bucketName,
      objectKey,
      file.buffer,
      file.size,
      { 'Content-Type': file.mimetype },
    );
    return objectKey;
  }

  async getPresignedUrl(objectKey: string): Promise<string> {
    let url = await this.minioClient.presignedGetObject(
      this.bucketName,
      objectKey,
      15 * 60,
    );

    const externalEndpoint = this.configService.get<string>('MINIO_EXTERNAL_ENDPOINT');
    if (externalEndpoint) {
      try {
        const parsedUrl = new URL(url);
        if (externalEndpoint.startsWith('http://') || externalEndpoint.startsWith('https://')) {
          const targetUrl = new URL(externalEndpoint);
          parsedUrl.protocol = targetUrl.protocol;
          parsedUrl.host = targetUrl.host;
        } else {
          parsedUrl.host = externalEndpoint;
          if (parsedUrl.port) {
            parsedUrl.port = '';
          }
        }
        url = parsedUrl.toString();
      } catch (e) {
        const port = this.configService.get<number>('MINIO_PORT', 9005);
        if (url.includes(`localhost:${port}`)) {
          url = url.replace(`localhost:${port}`, externalEndpoint);
        } else if (url.includes(`127.0.0.1:${port}`)) {
          url = url.replace(`127.0.0.1:${port}`, externalEndpoint);
        } else if (url.includes('localhost')) {
          url = url.replace('localhost', externalEndpoint);
        } else if (url.includes('127.0.0.1')) {
          url = url.replace('127.0.0.1', externalEndpoint);
        }
      }
    } else {
      const defaultEndpoint = '103.90.227.173';
      if (url.includes('localhost')) {
        url = url.replace('localhost', defaultEndpoint);
      } else if (url.includes('127.0.0.1')) {
        url = url.replace('127.0.0.1', defaultEndpoint);
      }
    }

    return url;
  }

  async removeFile(objectKey: string): Promise<void> {
    await this.minioClient.removeObject(this.bucketName, objectKey);
  }
}
