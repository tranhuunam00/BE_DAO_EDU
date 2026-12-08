import { Injectable } from '@nestjs/common';
import { PaymentQrCodePort } from '../../application/ports/payment-services.port';

/** Ảnh QR chuyển khoản tĩnh của trung tâm, phục vụ bởi FE (public/qr_daogroup.png). */
export const STATIC_TRANSFER_QR_PATH = '/qr_daogroup.png';

@Injectable()
export class StaticQrCodeAdapter extends PaymentQrCodePort {
  build(): string {
    return STATIC_TRANSFER_QR_PATH;
  }
}
