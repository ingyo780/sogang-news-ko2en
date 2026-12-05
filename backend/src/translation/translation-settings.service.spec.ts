import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { TranslationProviders } from './translation-provider.js';
import { TranslationSettingsService } from './translation-settings.service.js';

const accountId = '00000000-0000-4000-8000-000000000001';
const otherAccountId = '00000000-0000-4000-8000-000000000002';
const apiKey = 'private-fixture-api-key';
const model = 'gemini-4-hydrogen';
const encryptionKey = Buffer.alloc(32, 7).toString('base64');

type Credential = {
  id: string;
  sessionId: string;
  provider: string;
  encryptedKey: string;
  models: unknown;
  expiresAt: Date | null;
  createdAt: Date;
};

// Just enough of Prisma for the settings service: sessions and credentials in
// memory, with the filters configuration() relies on.
function setup(readKey: () => string | undefined = () => encryptionKey) {
  const sessions = new Map<string, Record<string, unknown>>();
  const credentials: Credential[] = [];
  const prisma = {
    translationSession: {
      upsert: vi.fn(async ({ where, create, update }) => {
        const value = sessions.has(where.id)
          ? { ...sessions.get(where.id), ...update }
          : { activeCredentialId: null, activeModel: null, ...create };
        sessions.set(where.id, value);
        return value;
      }),
      findUnique: vi.fn(async ({ where, include }) => {
        const session = sessions.get(where.id);
        if (!session || !include?.credentials) return session ?? null;
        return {
          ...session,
          credentials: credentials
            .filter(
              (entry) =>
                entry.sessionId === where.id &&
                (!entry.expiresAt || entry.expiresAt > new Date()) &&
                entry.encryptedKey !== '',
            )
            .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()),
        };
      }),
      update: vi.fn(async ({ where, data }) => {
        const value = { ...sessions.get(where.id), ...data };
        sessions.set(where.id, value);
        return value;
      }),
    },
    translationCredential: {
      create: vi.fn(async ({ data }) => {
        const entry = { id: randomUUID(), createdAt: new Date(), ...data };
        credentials.push(entry);
        return entry;
      }),
      findUnique: vi.fn(async ({ where }) => {
        const entry = credentials.find((value) => value.id === where.id);
        return entry
          ? { ...entry, session: sessions.get(entry.sessionId) }
          : null;
      }),
      updateMany: vi.fn(async ({ where, data }) => {
        const matched = credentials.filter(
          (entry) =>
            entry.sessionId === where.sessionId &&
            entry.provider === where.provider,
        );
        for (const entry of matched) Object.assign(entry, data);
        return { count: matched.length };
      }),
    },
    $transaction: vi.fn(async (work: (tx: unknown) => unknown) => work(prisma)),
  };
  const config = {
    get: vi.fn((name: string) =>
      name === 'TRANSLATION_ENCRYPTION_KEY' ? readKey() : undefined,
    ),
  };
  const providers = {
    listModels: vi.fn().mockResolvedValue([{ id: model, label: model }]),
  };
  const service = new TranslationSettingsService(
    prisma as unknown as PrismaService,
    config as unknown as ConfigService,
    providers as unknown as TranslationProviders,
  );
  return { service, credentials };
}

describe('translation credential settings', () => {
  it('stores only ciphertext and decrypts the key for the account that connected it', async () => {
    const { service, credentials } = setup();
    const config = await service.connect(
      '00000000-0000-4000-8000-000000000001',
      'gemini',
      apiKey,
    );
    const credentialId = config.providers.find(
      (provider) => provider.id === 'gemini',
    )!.credentialId!;
    expect(JSON.stringify(credentials)).not.toContain(apiKey);
    expect(JSON.stringify(config)).not.toContain(apiKey);
    await expect(
      service.resolve(accountId, credentialId, model),
    ).resolves.toMatchObject({ provider: 'gemini', model, apiKey });
  });

  it("rejects another account's credential reference", async () => {
    const { service } = setup();
    const owner = await service.connect(
      '00000000-0000-4000-8000-000000000001',
      'gemini',
      apiKey,
    );
    await service.connect(otherAccountId, 'gemini', 'another-api-key');
    const credentialId = owner.providers.find(
      (provider) => provider.id === 'gemini',
    )!.credentialId!;
    await expect(
      service.resolve(otherAccountId, credentialId, model),
    ).rejects.toMatchObject({
      response: { code: 'TRANSLATION_NOT_CONFIGURED' },
    });
  });

  it('refuses a disconnected key and a model the key cannot use', async () => {
    const { service } = setup();
    const config = await service.connect(
      '00000000-0000-4000-8000-000000000001',
      'gemini',
      apiKey,
    );
    const credentialId = config.providers.find(
      (provider) => provider.id === 'gemini',
    )!.credentialId!;
    await expect(
      service.apply(accountId, credentialId, 'unlisted-model'),
    ).rejects.toMatchObject({
      response: { code: 'TRANSLATION_MODEL_UNAVAILABLE' },
    });
    await service.apply(accountId, credentialId, model);
    await service.disconnect(accountId, 'gemini');
    await expect(service.forJob(credentialId, model)).rejects.toMatchObject({
      response: { code: 'TRANSLATION_CREDENTIAL_EXPIRED' },
    });
  });

  it('retries loading the encryption key after a failed attempt', async () => {
    let attempts = 0;
    const { service } = setup(() =>
      ++attempts === 1 ? 'too-short' : encryptionKey,
    );
    await expect(
      service.connect('00000000-0000-4000-8000-000000000001', 'gemini', apiKey),
    ).rejects.toThrow('32-byte');
    await expect(
      service.connect('00000000-0000-4000-8000-000000000001', 'gemini', apiKey),
    ).resolves.toMatchObject({ providers: expect.any(Array) });
  });
});
