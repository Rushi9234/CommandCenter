import { env } from '../../../config/env';
import { SmsProvider } from './smsProvider.interface';
import { ConsoleSmsProvider } from './consoleSmsProvider';
import { Msg91SmsProvider } from './msg91SmsProvider';
import { DisabledSmsProvider } from './disabledSmsProvider';

// The one place that decides which SmsProvider implementation is active,
// based on the SMS_PROVIDER env var (config/env.ts). smsService.ts calls
// getSmsProvider() and never imports a concrete provider class directly.
// Mirrors emailProviderFactory.ts exactly.
let cachedProvider: SmsProvider | null = null;

/**
 * Checks whether live SMS dispatch is configured (PRIV-03).
 * In development and test environments, ConsoleSmsProvider simulates dispatch.
 * In production, live MSG91 credentials must be fully configured.
 */
export const isSmsConfigured = (): boolean => {
  if (process.env.NODE_ENV !== 'production') {
    return true;
  }

  return Boolean(
    env.smsProvider === 'msg91' &&
      process.env.MSG91_API_KEY &&
      process.env.MSG91_SENDER_ID &&
      process.env.MSG91_DLT_TEMPLATE_ID
  );
};

export const getSmsProvider = (): SmsProvider => {
  if (cachedProvider) {
    return cachedProvider;
  }

  const isProduction = process.env.NODE_ENV === 'production';

  switch (env.smsProvider) {
    // If MSG91_API_KEY/MSG91_SENDER_ID/MSG91_DLT_TEMPLATE_ID are missing:
    // In production, PRIV-03 requires that ConsoleSmsProvider never simulates SMS to stdout;
    // instead, it uses DisabledSmsProvider so calls fail closed safely without leaking OTPs.
    // In non-production, fallback to ConsoleSmsProvider enables offline dev & CI.
    case 'msg91':
      if (process.env.MSG91_API_KEY && process.env.MSG91_SENDER_ID && process.env.MSG91_DLT_TEMPLATE_ID) {
        cachedProvider = new Msg91SmsProvider(
          process.env.MSG91_API_KEY,
          process.env.MSG91_SENDER_ID,
          process.env.MSG91_DLT_TEMPLATE_ID
        );
      } else if (isProduction) {
        cachedProvider = new DisabledSmsProvider();
      } else {
        cachedProvider = new ConsoleSmsProvider();
      }
      break;

    case 'console':
    default:
      if (isProduction) {
        cachedProvider = new DisabledSmsProvider();
      } else {
        cachedProvider = new ConsoleSmsProvider();
      }
      break;
  }

  return cachedProvider;
};

// Test-only: forces the next getSmsProvider() call to re-read
// env.smsProvider and re-select instead of reusing the cached instance.
export const resetSmsProviderCache = (): void => {
  cachedProvider = null;
};
