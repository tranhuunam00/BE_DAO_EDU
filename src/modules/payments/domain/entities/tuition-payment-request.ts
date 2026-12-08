import { PaymentError } from '../errors/payment.error';
import { Money } from '../value-objects/money';

export type TuitionPaymentStatus =
  | 'pending'
  | 'processing'
  | 'reconciled'
  | 'cancelled';

export interface TuitionPaymentRequestProps {
  id?: string;
  billId: string;
  amount: number;
  bankCode: string;
  accountNumber: string;
  accountName: string;
  transferContent: string;
  qrUrl: string;
  status: TuitionPaymentStatus;
  sentAt: Date;
  claimedAt: Date | null;
  reconciledAt: Date | null;
  createdAt?: Date;
  updatedAt?: Date;
}

export class TuitionPaymentRequest {
  private paymentAmount: Money;

  constructor(private readonly props: TuitionPaymentRequestProps) {
    this.paymentAmount = Money.vnd(props.amount);
  }

  get id() {
    return this.props.id;
  }
  get billId() {
    return this.props.billId;
  }
  get amount() {
    return this.paymentAmount.value;
  }
  get bankCode() {
    return this.props.bankCode;
  }
  get accountNumber() {
    return this.props.accountNumber;
  }
  get accountName() {
    return this.props.accountName;
  }
  get transferContent() {
    return this.props.transferContent;
  }
  get qrUrl() {
    return this.props.qrUrl;
  }
  get status() {
    return this.props.status;
  }
  get sentAt() {
    return this.props.sentAt;
  }
  get claimedAt() {
    return this.props.claimedAt;
  }
  get reconciledAt() {
    return this.props.reconciledAt;
  }
  get createdAt() {
    return this.props.createdAt;
  }
  get updatedAt() {
    return this.props.updatedAt;
  }

  reissue(input: {
    amount: number;
    bankCode: string;
    accountNumber: string;
    accountName: string;
    transferContent: string;
    qrUrl: string;
    sentAt: Date;
  }) {
    this.paymentAmountValue(input.amount);
    Object.assign(this.props, {
      ...input,
      status: 'pending' as const,
      claimedAt: null,
      reconciledAt: null,
    });
  }

  /** Gán nội dung chuyển khoản (chỉ khi chưa được đối soát). */
  assignTransferContent(content: string) {
    if (this.status === 'reconciled') return;
    this.props.transferContent = content;
  }

  claim(now: Date) {
    if (this.status === 'reconciled') return;
    if (this.status !== 'pending') {
      throw new PaymentError(
        'INVALID_PAYMENT_STATE',
        'Yêu cầu thanh toán hiện không thể xác nhận chuyển khoản',
      );
    }
    this.props.status = 'processing';
    this.props.claimedAt = now;
  }

  toPrimitives(): TuitionPaymentRequestProps {
    return { ...this.props, amount: this.amount };
  }

  private paymentAmountValue(value: number) {
    const money = Money.vnd(value);
    this.props.amount = money.value;
    this.paymentAmount = money;
  }
}
