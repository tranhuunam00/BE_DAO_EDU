export interface BankAccountConfig {
  bankCode: string;
  accountNumber: string;
  accountName: string;
}

export abstract class PaymentConfigPort {
  abstract getBankAccount(): BankAccountConfig;
}

export abstract class PaymentQrCodePort {
  abstract build(input: {
    bank: BankAccountConfig;
    amount: number;
    transferContent: string;
  }): string;
}
