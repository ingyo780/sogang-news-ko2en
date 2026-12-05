function readString(
  config: Record<string, unknown>,
  key: string,
  fallback = '',
): string {
  const value = config[key];
  if (value === undefined) return fallback;
  if (typeof value !== 'string') throw new Error(`${key} must be a string.`);
  return value;
}

export function validateEnvironment(config: Record<string, unknown>) {
  const nodeEnv = readString(config, 'NODE_ENV', 'development');
  if (!['development', 'test', 'production'].includes(nodeEnv)) {
    throw new Error('NODE_ENV must be development, test, or production.');
  }

  const rawPort = readString(config, 'PORT', '3000');
  const port = Number(rawPort);
  if (
    !/^\d+$/.test(rawPort) ||
    !Number.isInteger(port) ||
    port < 1 ||
    port > 65535
  ) {
    throw new Error('PORT must be an integer between 1 and 65535.');
  }

  const databaseUrl = readString(config, 'DATABASE_URL');
  try {
    const parsed = new URL(databaseUrl);
    if (
      !['postgresql:', 'postgres:'].includes(parsed.protocol) ||
      !parsed.hostname ||
      !parsed.username ||
      parsed.pathname.length < 2
    ) {
      throw new Error();
    }
  } catch {
    throw new Error('DATABASE_URL must be a valid PostgreSQL connection URL.');
  }

  const frontendOrigin = readString(
    config,
    'FRONTEND_ORIGIN',
    'http://localhost:5173',
  );
  try {
    const parsed = new URL(frontendOrigin);
    if (
      !['http:', 'https:'].includes(parsed.protocol) ||
      parsed.origin !== frontendOrigin
    ) {
      throw new Error();
    }
  } catch {
    throw new Error(
      'FRONTEND_ORIGIN must be an HTTP(S) origin without a path or trailing slash.',
    );
  }

  const host = readString(config, 'HOST', '127.0.0.1');
  if (!host.trim()) throw new Error('HOST must not be empty.');

  const rawPublishingEnabled = readString(
    config,
    'PUBLISHING_ENABLED',
    'false',
  );
  if (!['true', 'false'].includes(rawPublishingEnabled)) {
    throw new Error('PUBLISHING_ENABLED must be true or false.');
  }
  const publishingEnabled = rawPublishingEnabled === 'true';

  const storageRoot = readString(config, 'STORAGE_ROOT', 'storage').trim();
  if (!storageRoot) throw new Error('STORAGE_ROOT must not be empty.');
  const publicBaseUrl = readString(
    config,
    'PUBLIC_BASE_URL',
    `http://localhost:${port}`,
  );
  try {
    const parsed = new URL(publicBaseUrl);
    if (
      !['http:', 'https:'].includes(parsed.protocol) ||
      parsed.origin !== publicBaseUrl
    )
      throw new Error();
  } catch {
    throw new Error(
      'PUBLIC_BASE_URL must be an HTTP(S) origin without a path or trailing slash.',
    );
  }

  // Docker Compose reaches the bundled WordPress by its service name (for
  // example http://wordpress). Only a single-label name, which cannot be a
  // public internet host, may be allowed over HTTP in addition to loopback.
  const wpHttpAllowedHost = readString(config, 'WP_HTTP_ALLOWED_HOST')
    .trim()
    .toLowerCase();
  if (
    wpHttpAllowedHost &&
    !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(wpHttpAllowedHost)
  ) {
    throw new Error(
      'WP_HTTP_ALLOWED_HOST must be a single-label internal host name such as wordpress.',
    );
  }
  const wpHttpHosts = ['localhost', '127.0.0.1', '[::1]'];
  if (wpHttpAllowedHost) wpHttpHosts.push(wpHttpAllowedHost);

  const wpBaseUrl = readString(config, 'WP_BASE_URL', 'http://localhost:8080');
  try {
    const parsed = new URL(wpBaseUrl);
    if (
      !['http:', 'https:'].includes(parsed.protocol) ||
      parsed.origin !== wpBaseUrl ||
      (publishingEnabled &&
        parsed.protocol === 'http:' &&
        !wpHttpHosts.includes(parsed.hostname))
    ) {
      throw new Error();
    }
  } catch {
    throw new Error(
      'WP_BASE_URL must be an HTTP(S) origin without a path or trailing slash. Publishing over HTTP is only supported on loopback hosts or WP_HTTP_ALLOWED_HOST.',
    );
  }

  const wpUsername = readString(config, 'WP_USERNAME').trim();
  if (publishingEnabled && !wpUsername) {
    throw new Error(
      'WP_USERNAME must not be empty when PUBLISHING_ENABLED=true.',
    );
  }

  const wpAppPassword = readString(config, 'WP_APP_PASSWORD').trim();
  if (publishingEnabled && !wpAppPassword) {
    throw new Error(
      'WP_APP_PASSWORD must not be empty when PUBLISHING_ENABLED=true.',
    );
  }

  const encryptionKey = readString(config, 'TRANSLATION_ENCRYPTION_KEY').trim();
  if (
    encryptionKey &&
    (!/^[A-Za-z0-9+/]{43}=$/.test(encryptionKey) ||
      Buffer.from(encryptionKey, 'base64').length !== 32)
  )
    throw new Error(
      'TRANSLATION_ENCRYPTION_KEY must be a base64-encoded 32-byte key.',
    );
  if (nodeEnv === 'production' && !encryptionKey)
    throw new Error('TRANSLATION_ENCRYPTION_KEY is required in production.');
  const openaiApiKey = readString(config, 'OPENAI_API_KEY').trim();
  const openaiModel = readString(config, 'OPENAI_MODEL', 'gpt-6.2-sol').trim();
  if (!openaiModel) throw new Error('OPENAI_MODEL must not be empty.');

  const adminId = readString(config, 'ADMIN_INITIAL_ID', 'sogang_admin');
  const adminPassword = readString(
    config,
    'ADMIN_INITIAL_PASSWORD',
    '1234567890',
  );
  if (!/^[A-Za-z0-9_.-]{3,64}$/.test(adminId))
    throw new Error(
      'ADMIN_INITIAL_ID must be 3-64 letters, digits, _, . or -.',
    );
  if (adminPassword.length < 10 || adminPassword.length > 128)
    throw new Error('ADMIN_INITIAL_PASSWORD must be 10-128 characters.');

  return {
    NODE_ENV: nodeEnv,
    HOST: host,
    PORT: port,
    DATABASE_URL: databaseUrl,
    FRONTEND_ORIGIN: frontendOrigin,
    PUBLISHING_ENABLED: publishingEnabled,
    STORAGE_ROOT: storageRoot,
    PUBLIC_BASE_URL: publicBaseUrl,
    WP_BASE_URL: wpBaseUrl,
    WP_HTTP_ALLOWED_HOST: wpHttpAllowedHost,
    WP_USERNAME: wpUsername,
    WP_APP_PASSWORD: wpAppPassword,
    OPENAI_API_KEY: openaiApiKey,
    OPENAI_MODEL: openaiModel,
    TRANSLATION_ENCRYPTION_KEY: encryptionKey,
    ADMIN_INITIAL_ID: adminId,
    ADMIN_INITIAL_PASSWORD: adminPassword,
  };
}
