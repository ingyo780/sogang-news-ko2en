// Shared by verification scripts; never log credentials or session cookies.
export async function loginAdministrator(origin) {
  const response = await fetch(`${origin}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      username:
        process.env.ADMIN_LOGIN_ID ??
        process.env.ADMIN_INITIAL_ID ??
        'sogang_admin',
      password:
        process.env.ADMIN_LOGIN_PASSWORD ??
        process.env.ADMIN_INITIAL_PASSWORD ??
        '1234567890',
    }),
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok)
    throw new Error(
      `Administrator login failed (${response.status}). Set ADMIN_LOGIN_ID and ADMIN_LOGIN_PASSWORD for an existing account.`,
    );
  const cookie = response.headers
    .getSetCookie()
    .find((value) => value.startsWith('sogang_admin_session='));
  if (!cookie) throw new Error('Administrator session cookie missing');
  return cookie.split(';')[0];
}
