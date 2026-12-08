import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, Repository } from 'typeorm';
import { NotificationOrmEntity } from '../../../../infrastructure/persistence/typeorm/entities/notification.orm-entity';
import { StudentMonthlyBillOrmEntity } from '../../../../infrastructure/persistence/typeorm/entities/student-monthly-bill.orm-entity';
import { TuitionPaymentLogOrmEntity } from '../../../../infrastructure/persistence/typeorm/entities/tuition-payment-log.orm-entity';
import { TuitionPaymentRequestOrmEntity } from '../../../../infrastructure/persistence/typeorm/entities/tuition-payment-request.orm-entity';
import { UserOrmEntity } from '../../../../infrastructure/persistence/typeorm/entities/user.orm-entity';
import { Role } from '../../../../domain/value-objects/role.enum';
import {
  PaymentPersistencePort,
  PaymentTransactionContext,
  TuitionBill,
} from '../../application/ports/payment-persistence.port';
import { PaymentLog } from '../../domain/entities/payment-log';
import { TuitionPaymentRequest } from '../../domain/entities/tuition-payment-request';
import { PaymentMapper } from './payment.mapper';

@Injectable()
export class TypeOrmPaymentPersistenceAdapter extends PaymentPersistencePort {
  constructor(
    private readonly dataSource: DataSource,
    @InjectRepository(TuitionPaymentRequestOrmEntity)
    private readonly requestRepo: Repository<TuitionPaymentRequestOrmEntity>,
  ) {
    super();
  }

  transaction<T>(
    work: (context: PaymentTransactionContext) => Promise<T>,
  ): Promise<T> {
    return this.dataSource.transaction((manager) =>
      work(new TypeOrmPaymentTransactionContext(manager)),
    );
  }

  async findRequestDetailsByBillId(billId: string) {
    const entity = await this.requestRepo.findOne({
      where: { billId },
      relations: { bill: { student: true }, logs: true },
    });
    if (!entity) return null;
    return {
      request: PaymentMapper.toDomain(entity).toPrimitives(),
      studentUserId: entity.bill.student.userId,
      logs: (entity.logs || []).map(toPaymentLog),
    };
  }
}

class TypeOrmPaymentTransactionContext implements PaymentTransactionContext {
  constructor(private readonly manager: EntityManager) {}

  async findBillById(id: string): Promise<TuitionBill | null> {
    const entity = await this.manager
      .getRepository(StudentMonthlyBillOrmEntity)
      .findOne({
        where: { id },
        relations: { student: true, period: true },
      });
    if (!entity) return null;
    return {
      id: entity.id,
      month: entity.month,
      totalAmount: Number(entity.totalAmount),
      paidAmount: Number(entity.paidAmount),
      status: entity.status,
      paymentDate: entity.paymentDate,
      note: entity.note,
      paymentMethod: entity.paymentMethod,
      receiptCode: entity.receiptCode,
      studentUserId: entity.student?.userId ?? null,
      periodName: entity.period?.name ?? null,
      periodId: entity.periodId ?? null,
      billCode: entity.billCode ?? null,
      studentName: entity.student
        ? `${entity.student.lastName || ''} ${entity.student.firstName || ''}`.trim()
        : null,
    };
  }

  async nextTransferSequence(): Promise<number> {
    const rows: Array<{ n: string }> = await this.manager.query(
      `SELECT nextval('tuition_transfer_code_seq') AS n`,
    );
    return Number(rows[0].n);
  }

  async findRequestByBillId(billId: string, lock = false) {
    const repository = this.manager.getRepository(
      TuitionPaymentRequestOrmEntity,
    );
    const entity = lock
      ? await repository.findOne({
          where: { billId },
          lock: { mode: 'pessimistic_write' },
        })
      : await repository.findOne({ where: { billId } });
    return entity ? PaymentMapper.toDomain(entity) : null;
  }

  async saveRequest(request: TuitionPaymentRequest) {
    const repository = this.manager.getRepository(
      TuitionPaymentRequestOrmEntity,
    );
    const existing = request.id
      ? await repository.findOneBy({ id: request.id })
      : undefined;
    const saved = await repository.save(
      PaymentMapper.apply(request, existing ?? undefined),
    );
    return PaymentMapper.toDomain(saved);
  }

  async listPaymentLogs(paymentRequestId: string): Promise<PaymentLog[]> {
    const entities = await this.manager
      .getRepository(TuitionPaymentLogOrmEntity)
      .find({
        where: { paymentRequestId },
        order: { createdAt: 'ASC' },
      });
    return entities.map(toPaymentLog);
  }

  async savePaymentLog(log: PaymentLog): Promise<PaymentLog> {
    const repository = this.manager.getRepository(TuitionPaymentLogOrmEntity);
    const entity = repository.create(log);
    const saved = await repository.save(entity);
    return toPaymentLog(saved);
  }

  async saveNotification(input: {
    userId: string;
    type: string;
    title: string;
    message: string;
    linkPath: string | null;
    priority?: 'normal' | 'important' | 'urgent';
    metadata?: Record<string, unknown>;
  }) {
    const repository = this.manager.getRepository(NotificationOrmEntity);
    await repository.save(
      repository.create({
        ...input,
        priority: input.priority ?? 'normal',
        metadata: input.metadata ?? {},
        readAt: null,
      }),
    );
  }

  async listActiveAdminUserIds(): Promise<string[]> {
    const admins = await this.manager
      .getRepository(UserOrmEntity)
      .createQueryBuilder('user')
      .innerJoin('user.role', 'role')
      .select('user.id', 'id')
      .where('role.name = :role', { role: Role.ADMIN })
      .andWhere('user.isActive = true')
      .getRawMany<{ id: string }>();
    return admins.map((admin) => admin.id);
  }
}

function toPaymentLog(entity: TuitionPaymentLogOrmEntity): PaymentLog {
  return {
    id: entity.id,
    paymentRequestId: entity.paymentRequestId,
    billId: entity.billId,
    event: entity.event,
    status: entity.status,
    amount: Number(entity.amount),
    source: entity.source,
    externalTransactionId: entity.externalTransactionId,
    message: entity.message,
    metadata: entity.metadata,
    createdAt: entity.createdAt,
  };
}
