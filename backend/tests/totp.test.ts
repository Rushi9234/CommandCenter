import { buildTotpUri, generateRecoveryCodes, generateTotpCode, generateTotpSecret, verifyTotpCode } from '../src/modules/auth/totp';

describe('TOTP 2FA (PRIV-05)', () => {
  it('generates a valid Base32 secret and verifies current TOTP code', () => {
    const secret = generateTotpSecret();
    expect(secret).toMatch(/^[A-Z2-7]+$/);
    const code = generateTotpCode(secret);
    expect(code).toMatch(/^\d{6}$/);
    expect(verifyTotpCode(secret, code)).toBe(true);
    expect(verifyTotpCode(secret, '000000')).toBe(code === '000000');
  });

  it('builds a standard otpauth URI and recovery codes', () => {
    const uri = buildTotpUri('JBSWY3DPEHPK3PXP', 'alice@example.com');
    expect(uri).toContain('otpauth://totp/');
    expect(uri).toContain('secret=JBSWY3DPEHPK3PXP');
    const codes = generateRecoveryCodes(6);
    expect(codes).toHaveLength(6);
  });
});
