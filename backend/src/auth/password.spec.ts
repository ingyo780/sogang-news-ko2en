import { hashPassword, verifyPassword } from './password.js';

describe('administrator password storage', () => {
  it('salts the same password differently and verifies only the correct password', async () => {
    const first = await hashPassword('fixture-password');
    const second = await hashPassword('fixture-password');
    expect(first).not.toBe(second);
    expect(first).not.toContain('fixture-password');
    await expect(verifyPassword('fixture-password', first)).resolves.toBe(true);
    await expect(verifyPassword('wrong-password', first)).resolves.toBe(false);
  });
  it.each([
    '',
    'plaintext',
    'scrypt:bad:bad',
    'other:00000000000000000000000000000000:' + '0'.repeat(128),
  ])('rejects malformed stored credentials', async (stored) => {
    await expect(verifyPassword('fixture-password', stored)).resolves.toBe(
      false,
    );
  });
});
