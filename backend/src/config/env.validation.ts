export function validateEnvironment(config: Record<string, unknown>) {
  const nodeEnv = String(config.NODE_ENV ?? 'development');
  if (!['development', 'test', 'production'].includes(nodeEnv)) {
    throw new Error('NODE_ENV must be development, test, or production.');
  }

  const rawPort = String(config.PORT ?? '3000');
  const port = Number(rawPort);
  if (!/^\d+$/.test(rawPort) || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('PORT must be an integer between 1 and 65535.');
  }

  const databaseUrl = String(config.DATABASE_URL ?? '');
  try {
    const parsed = new URL(databaseUrl);
    if (!['postgresql:', 'postgres:'].includes(parsed.protocol) ||
        !parsed.hostname || !parsed.username || parsed.pathname.length < 2) {
      throw new Error();
    }
  } catch {
    throw new Error('DATABASE_URL must be a valid PostgreSQL connection URL.');
  }

  const frontendOrigin = String(config.FRONTEND_ORIGIN ?? 'http://localhost:5173');
  try {
    const parsed = new URL(frontendOrigin);
    if (!['http:', 'https:'].includes(parsed.protocol) || parsed.origin !== frontendOrigin) {
      throw new Error();
    }
  } catch {
    throw new Error('FRONTEND_ORIGIN must be an HTTP(S) origin without a path or trailing slash.');
  }

  const host = String(config.HOST ?? '127.0.0.1');
  if (!host.trim()) throw new Error('HOST must not be empty.');

  return {
    NODE_ENV: nodeEnv,
    HOST: host,
    PORT: port,
    DATABASE_URL: databaseUrl,
    FRONTEND_ORIGIN: frontendOrigin,
  };
}
