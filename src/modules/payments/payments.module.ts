import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { NotificationOrmEntity } from '../../infrastructure/persistence/typeorm/entities/notification.orm-entity';
import { StudentMonthlyBillOrmEntity } from '../../infrastructure/persistence/typeorm/entities/student-monthly-bill.orm-entity';
import { TuitionPaymentLogOrmEntity } from '../../infrastructure/persistence/typeorm/entities/tuition-payment-log.orm-entity';
import { TuitionPaymentRequestOrmEntity } from '../../infrastructure/persistence/typeorm/entities/tuition-payment-request.orm-entity';
import { TuitionPaymentRequestController } from '../../presentation/controllers/tuition-payment-request.controller';
import { PaymentPersistencePort } from './application/ports/payment-persistence.port';
import {
  PaymentConfigPort,
  PaymentQrCodePort,
} from './application/ports/payment-services.port';
import { ClaimTuitionTransferUseCase } from './application/use-cases/claim-tuition-transfer.use-case';
import { GetTuitionPaymentRequestUseCase } from './application/use-cases/get-tuition-payment-request.use-case';
import { GetTransferInfoUseCase } from './application/use-cases/get-transfer-info.use-case';
import { SendTuitionPaymentRequestUseCase } from './application/use-cases/send-tuition-payment-request.use-case';
import { TypeOrmPaymentPersistenceAdapter } from './infrastructure/persistence/typeorm-payment-persistence.adapter';
import { PaymentConfigAdapter } from './infrastructure/services/payment-config.adapter';
import { StaticQrCodeAdapter } from './infrastructure/services/static-qr-code.adapter';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      StudentMonthlyBillOrmEntity,
      NotificationOrmEntity,
      TuitionPaymentRequestOrmEntity,
      TuitionPaymentLogOrmEntity,
    ]),
  ],
  controllers: [TuitionPaymentRequestController],
  providers: [
    {
      provide: PaymentPersistencePort,
      useClass: TypeOrmPaymentPersistenceAdapter,
    },
    { provide: PaymentConfigPort, useClass: PaymentConfigAdapter },
    { provide: PaymentQrCodePort, useClass: StaticQrCodeAdapter },
    {
      provide: SendTuitionPaymentRequestUseCase,
      useFactory: (
        persistence: PaymentPersistencePort,
        config: PaymentConfigPort,
        qrCode: PaymentQrCodePort,
      ) => new SendTuitionPaymentRequestUseCase(persistence, config, qrCode),
      inject: [PaymentPersistencePort, PaymentConfigPort, PaymentQrCodePort],
    },
    {
      provide: ClaimTuitionTransferUseCase,
      useFactory: (
        persistence: PaymentPersistencePort,
        config: PaymentConfigPort,
      ) => new ClaimTuitionTransferUseCase(persistence, config),
      inject: [PaymentPersistencePort, PaymentConfigPort],
    },
    {
      provide: GetTransferInfoUseCase,
      useFactory: (persistence: PaymentPersistencePort, config: PaymentConfigPort) =>
        new GetTransferInfoUseCase(persistence, config),
      inject: [PaymentPersistencePort, PaymentConfigPort],
    },
    {
      provide: GetTuitionPaymentRequestUseCase,
      useFactory: (persistence: PaymentPersistencePort) =>
        new GetTuitionPaymentRequestUseCase(persistence),
      inject: [PaymentPersistencePort],
    },
  ],
  exports: [SendTuitionPaymentRequestUseCase],
})
export class PaymentsModule {}
