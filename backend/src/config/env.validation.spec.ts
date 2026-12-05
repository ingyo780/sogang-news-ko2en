import { validateEnvironment } from './env.validation.js';

const environment = {
  DATABASE_URL: 'postgresql://test:example@localhost:5432/test',
  PUBLISHING_ENABLED: 'true',
  WP_USERNAME: 'publisher',
  WP_APP_PASSWORD: 'test-password',
};

describe('WordPress publishing configuration', () => {
  it('requires a separate encryption key for production credential storage', () => {
    expect(() =>
      validateEnvironment({ ...environment, NODE_ENV: 'production' }),
    ).toThrow('TRANSLATION_ENCRYPTION_KEY');
    const key = Buffer.alloc(32, 7).toString('base64');
    expect(
      validateEnvironment({
        ...environment,
        NODE_ENV: 'production',
        TRANSLATION_ENCRYPTION_KEY: key,
      }).TRANSLATION_ENCRYPTION_KEY,
    ).toBe(key);
  });
  it('rejects malformed encryption keys rather than silently changing them', () => {
    expect(() =>
      validateEnvironment({
        ...environment,
        TRANSLATION_ENCRYPTION_KEY: 'too-short',
      }),
    ).toThrow('32-byte');
  });
  it('allows local HTTP for the Docker test site', () => {
    expect(
      validateEnvironment({
        ...environment,
        WP_BASE_URL: 'http://localhost:8080',
      }).PUBLISHING_ENABLED,
    ).toBe(true);
  });
  it('requires HTTPS for non-local publishing targets', () => {
    expect(() =>
      validateEnvironment({
        ...environment,
        WP_BASE_URL: 'http://example.com',
      }),
    ).toThrow('loopback');
    expect(
      validateEnvironment({
        ...environment,
        WP_BASE_URL: 'https://example.com',
      }).WP_BASE_URL,
    ).toBe('https://example.com');
  });
});
