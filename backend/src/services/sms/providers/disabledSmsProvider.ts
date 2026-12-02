import { SmsProvider } from './smsProvider.interface';
import { getLogger } from '../../../common/logging/loggerFactory';

export class DisabledSmsProvider implements SmsProvider {
  async sendOtp(phoneNumber: string, _otp: string): Promise<boolean> {
    getLogger().warn('SMS delivery rejected: SMS service is not configured in this environment', {
      event: 'sms.delivery_disabled',
      to: phoneNumber,
    });
    return false;
  }
}
