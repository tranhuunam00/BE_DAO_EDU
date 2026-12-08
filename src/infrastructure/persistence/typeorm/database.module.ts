import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { TYPEORM_ENTITIES } from './typeorm.entities';
import { requireConfig } from '../../security/secret-config';

@Module({
  imports: [
    TypeOrmModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        type: 'postgres',
        host: config.get<string>('DATABASE_HOST', 'localhost'),
        port: config.get<number>('DATABASE_PORT', 5435),
        username: config.get<string>('DATABASE_USER', 'dao_edu_db_admin'),
        // Không có mật khẩu mặc định trong source: thiếu cấu hình thì không khởi động.
        password: requireConfig(config, 'DATABASE_PASSWORD'),
        database: config.get<string>('DATABASE_NAME', 'dao_edu_db'),
        entities: TYPEORM_ENTITIES,
        synchronize: false,
        migrationsRun: true,
        migrations: [__dirname + '/migrations/*.{js,ts}'],
      }),
    }),
  ],
})
export class DatabaseModule {}
