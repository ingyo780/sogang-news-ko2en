import { TranslationProviders, providerError } from './translation-provider.js';
import type { TranslationContext } from './translation-provider.js';
import { LlmClient } from './llm.client.js';
import { Logger } from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service.js';

const source = [
  { id: 'title', textKo: '제목' },
  { id: 'image:photo', textKo: '사진 설명' },
];
const result = {
  items: [
    { id: 'i1', textEn: 'Title', issues: [], entities: [] },
    { id: 'image:2', textEn: 'Photo caption', issues: [], entities: [] },
  ],
};
const context = (provider: 'gemini' | 'claude'): TranslationContext => ({
  provider,
  apiKey: 'private-fixture-key',
  model: provider === 'gemini' ? 'gemini-4-hydrogen' : 'claude-sonnet-5-5',
  credentialId: 'fixture',
});
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status });
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const geminiReply = () =>
  reply({
    candidates: [
      {
        finishReason: 'STOP',
        content: { parts: [{ text: JSON.stringify(result) }] },
      },
    ],
  });
const generate = () =>
  new TranslationProviders().request(context('gemini'), 'translate', '{}', {});

describe('native translation providers', () => {
  it('sends Gemini schema, glossary and captions through the common parser', async () => {
    const fetcher = vi.fn().mockResolvedValue(
      reply({
        candidates: [
          {
            finishReason: 'STOP',
            content: {
              parts: [
                { thought: true, text: 'private reasoning' },
                { text: JSON.stringify(result) },
              ],
            },
          },
        ],
      }),
    );
    vi.stubGlobal('fetch', fetcher);
    const translated = await new LlmClient(
      new TranslationProviders(),
    ).translate(
      source,
      [{ ko: '서강대학교', en: 'Sogang University' }],
      '',
      [],
      context('gemini'),
    );
    expect(translated[1].textEn).toBe('Photo caption');
    const [url, options] = fetcher.mock.calls[0];
    expect(url).not.toContain('private-fixture-key');
    expect(options.headers['x-goog-api-key']).toBe('private-fixture-key');
    const body = JSON.parse(options.body);
    expect(body.generationConfig.responseMimeType).toBe('application/json');
    expect(body.generationConfig.thinkingConfig).toEqual({
      thinkingLevel: 'LOW',
    });
    expect(
      body.generationConfig.responseJsonSchema.properties.items,
    ).toBeDefined();
    expect(body.contents[0].parts[0].text).toContain('Sogang University');
  });
  it('recovers from a non-JSON Gemini 503 and keeps one request deadline', async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(
        new Response('upstream private data', {
          status: 503,
          headers: { 'Retry-After': '2' },
        }),
      )
      .mockResolvedValueOnce(geminiReply());
    vi.stubGlobal('fetch', fetcher);
    const started = Date.now();
    expect(await generate()).toBe(JSON.stringify(result));
    expect(Date.now() - started).toBeGreaterThanOrEqual(1900);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(fetcher.mock.calls[1][1].signal).toBe(
      fetcher.mock.calls[0][1].signal,
    );
    expect(fetcher.mock.calls[1][1].body).toBe(fetcher.mock.calls[0][1].body);
  });
  it('stops after three explicit service failures and never logs upstream secrets', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0);
    const log = vi
      .spyOn(Logger.prototype, 'log')
      .mockImplementation(() => undefined);
    const fetcher = vi
      .fn()
      .mockImplementation(async () =>
        reply(
          { error: { message: 'private-fixture-key and private request' } },
          503,
        ),
      );
    vi.stubGlobal('fetch', fetcher);
    const checked = expect(generate()).rejects.toMatchObject({
      response: { code: 'TRANSLATION_SERVICE_UNAVAILABLE' },
    });
    await checked;
    expect(fetcher).toHaveBeenCalledTimes(3);
    const logs = JSON.stringify(log.mock.calls);
    expect(logs).toContain('503');
    expect(logs).not.toContain('private-fixture-key');
    expect(logs).not.toContain('private request');
  });
  it('does not replay an ambiguous network error or timeout', async () => {
    for (const failure of [
      new TypeError('private connection detail'),
      new DOMException('timeout', 'TimeoutError'),
    ]) {
      const fetcher = vi.fn().mockRejectedValue(failure);
      vi.stubGlobal('fetch', fetcher);
      await expect(generate()).rejects.toMatchObject({
        response: {
          code:
            failure.name === 'TimeoutError'
              ? 'TRANSLATION_TIMEOUT'
              : 'TRANSLATION_API_FAILED',
        },
      });
      expect(fetcher).toHaveBeenCalledTimes(1);
    }
  });
  it('aborts backoff at the shared deadline without sending another request', async () => {
    const controller = new AbortController();
    vi.spyOn(AbortSignal, 'timeout').mockReturnValue(controller.signal);
    const fetcher = vi.fn().mockImplementation(async () => {
      queueMicrotask(() =>
        controller.abort(new DOMException('deadline', 'TimeoutError')),
      );
      return reply({ error: {} }, 503);
    });
    vi.stubGlobal('fetch', fetcher);
    await expect(generate()).rejects.toMatchObject({
      response: { code: 'TRANSLATION_TIMEOUT' },
    });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it('normalizes Claude text blocks and adapts unsupported numeric bounds', async () => {
    const fetcher = vi.fn().mockResolvedValue(
      reply({
        stop_reason: 'end_turn',
        content: [
          { type: 'thinking', thinking: 'private' },
          { type: 'text', text: JSON.stringify(result) },
        ],
      }),
    );
    vi.stubGlobal('fetch', fetcher);
    const translated = await new LlmClient(
      new TranslationProviders(),
    ).translate(source, [], '', [], context('claude'));
    expect(translated).toHaveLength(2);
    expect(fetcher.mock.calls[0][0]).toBe(
      'https://api.anthropic.com/v1/messages',
    );
    expect(fetcher.mock.calls[0][1].headers).toMatchObject({
      'x-api-key': 'private-fixture-key',
      'anthropic-version': '2026-10-21',
      'Content-Type': 'application/json',
    });
    // A Console API key sent as a Bearer token is rejected with 401.
    expect(fetcher.mock.calls[0][1].headers).not.toHaveProperty(
      'Authorization',
    );
    const body = JSON.parse(fetcher.mock.calls[0][1].body);
    expect(body.output_config.format.type).toBe('json_schema');
    expect(JSON.stringify(body.output_config.format.schema)).not.toContain(
      'minimum',
    );
    expect(body.system).toContain(
      'Keep names, numbers, dates and titles accurate.',
    );
  });
  it.each(['gemini', 'claude'] as const)(
    'rejects truncated %s output for a single item without retrying',
    async (provider) => {
      const fetcher = vi
        .fn()
        .mockResolvedValue(
          reply(
            provider === 'gemini'
              ? { candidates: [{ finishReason: 'MAX_TOKENS' }] }
              : { stop_reason: 'max_tokens', content: [] },
          ),
        );
      vi.stubGlobal('fetch', fetcher);
      await expect(
        new LlmClient(new TranslationProviders()).translate(
          source.slice(0, 1),
          [],
          '',
          [],
          context(provider),
        ),
      ).rejects.toMatchObject({ response: { code: 'TRANSLATION_INCOMPLETE' } });
      expect(fetcher).toHaveBeenCalledTimes(1);
    },
  );
  it.each(['gemini', 'claude'] as const)(
    'splits confirmed %s truncation once',
    async (provider) => {
      const wrap = (output: string) =>
        provider === 'gemini'
          ? {
              candidates: [
                {
                  finishReason: 'STOP',
                  content: { parts: [{ text: output }] },
                },
              ],
            }
          : {
              stop_reason: 'end_turn',
              content: [{ type: 'text', text: output }],
            };
      const fetcher = vi
        .fn()
        .mockResolvedValueOnce(
          reply(
            provider === 'gemini'
              ? { candidates: [{ finishReason: 'MAX_TOKENS' }] }
              : { stop_reason: 'max_tokens', content: [] },
          ),
        )
        .mockResolvedValueOnce(
          reply(wrap(JSON.stringify({ items: [result.items[0]] }))),
        )
        .mockResolvedValueOnce(
          reply(wrap(JSON.stringify({ items: [result.items[1]] }))),
        );
      vi.stubGlobal('fetch', fetcher);
      await expect(
        new LlmClient(new TranslationProviders()).translate(
          source,
          [],
          '',
          [],
          context(provider),
        ),
      ).resolves.toMatchObject([{ id: 'title' }, { id: 'image:photo' }]);
      expect(fetcher).toHaveBeenCalledTimes(3);
    },
  );
  it('keeps valid results and upstream errors when usage recording fails', async () => {
    const create = vi.fn().mockRejectedValue(new Error('database unavailable'));
    const prisma = { translationUsage: { create } } as unknown as PrismaService;
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(geminiReply())
      .mockResolvedValueOnce(reply({}, 401));
    vi.stubGlobal('fetch', fetcher);
    const llm = new LlmClient(new TranslationProviders(prisma));
    const account = { ...context('gemini'), accountId: 'account' };
    await expect(
      llm.translate(source, [], '', [], account),
    ).resolves.toMatchObject([{ id: 'title' }, { id: 'image:photo' }]);
    await expect(
      llm.translate(source, [], '', [], account),
    ).rejects.toMatchObject({ response: { code: 'TRANSLATION_INVALID_KEY' } });
    expect(create).toHaveBeenCalledTimes(2);
  });
  it.each([
    null,
    { candidates: [{ finishReason: 'STOP', content: { parts: {} } }] },
  ])(
    'handles malformed provider envelopes without an internal server error',
    async (body) => {
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(reply(body)));
      await expect(generate()).rejects.toMatchObject({
        response: { code: 'TRANSLATION_INCOMPLETE' },
      });
    },
  );
  it('rejects malformed Claude output using the same item ID checks', async () => {
    const fetcher = vi.fn().mockImplementation(async () =>
      reply({
        stop_reason: 'end_turn',
        content: [
          {
            type: 'text',
            text: JSON.stringify({
              items: [
                {
                  id: 'unexpected',
                  textEn: 'Title',
                  issues: [],
                  entities: [],
                },
              ],
            }),
          },
        ],
      }),
    );
    vi.stubGlobal('fetch', fetcher);
    await expect(
      new LlmClient(new TranslationProviders()).translate(
        source,
        [],
        '',
        [],
        context('claude'),
      ),
    ).rejects.toMatchObject({
      response: {
        code: 'TRANSLATION_INVALID_RESPONSE',
        validationReason: 'UNKNOWN_ITEM_ID',
      },
    });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
  it('filters unsupported models and reads all Gemini list pages', async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(
        reply({
          models: [
            {
              name: 'models/gemini-embedding-001',
              supportedGenerationMethods: ['embedContent'],
            },
            {
              name: 'models/gemini-2.5-flash',
              supportedGenerationMethods: ['generateContent'],
            },
          ],
          nextPageToken: 'next',
        }),
      )
      .mockResolvedValueOnce(
        reply({
          models: [
            {
              name: 'models/gemini-4-hydrogen',
              supportedGenerationMethods: ['generateContent'],
            },
          ],
        }),
      );
    vi.stubGlobal('fetch', fetcher);
    expect(
      await new TranslationProviders().listModels(
        'gemini',
        'private-fixture-key',
      ),
    ).toEqual([{ id: 'gemini-4-hydrogen', label: 'gemini-4-hydrogen' }]);
    expect(fetcher.mock.calls[1][0]).toContain('pageToken=next');
  });
  it('reads all Claude list pages and excludes unsupported entries', async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(
        reply({
          data: [{ id: 'unrecognized-model' }],
          has_more: true,
          last_id: 'cursor',
        }),
      )
      .mockResolvedValueOnce(
        reply({ data: [{ id: 'claude-sonnet-5-5' }], has_more: false }),
      );
    vi.stubGlobal('fetch', fetcher);
    expect(
      await new TranslationProviders().listModels(
        'claude',
        'private-fixture-key',
      ),
    ).toEqual([{ id: 'claude-sonnet-5-5', label: 'claude-sonnet-5-5' }]);
  });
  it.each([
    [401, 'TRANSLATION_INVALID_KEY'],
    [403, 'TRANSLATION_PERMISSION_DENIED'],
    [429, 'TRANSLATION_RATE_LIMITED'],
    [404, 'TRANSLATION_MODEL_UNAVAILABLE'],
  ])('maps %s without leaking upstream secrets', async (status, code) => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          reply(
            { error: { message: 'private-fixture-key and private request' } },
            status as number,
          ),
        ),
    );
    try {
      await new TranslationProviders().listModels(
        'gemini',
        'private-fixture-key',
      );
      expect.unreachable();
    } catch (error) {
      expect(error).toMatchObject({ response: { code } });
      expect(JSON.stringify(error)).not.toContain('private-fixture-key');
    }
  });
  it('distinguishes billing quota from rate limits', () => {
    expect(() => providerError(429, 'openai', 'insufficient_quota')).toThrow(
      expect.objectContaining({
        response: expect.objectContaining({
          code: 'TRANSLATION_QUOTA_EXCEEDED',
        }),
      }),
    );
  });
  it.each([
    [529, 'overloaded_error', 'TRANSLATION_SERVICE_UNAVAILABLE'],
    [429, 'contract_spend_limit_reached', 'TRANSLATION_QUOTA_EXCEEDED'],
    [429, 'enforced_spend_limit_reached', 'TRANSLATION_QUOTA_EXCEEDED'],
    [429, 'rate_limit_error', 'TRANSLATION_RATE_LIMITED'],
    [500, 'timeout_error', 'TRANSLATION_TIMEOUT'],
    [504, 'timeout_error', 'TRANSLATION_TIMEOUT'],
  ])(
    'classifies Claude %s %s without leaking upstream text',
    async (status, type, code) => {
      const fetcher = vi.fn().mockImplementation(async () =>
        reply(
          {
            error: {
              type: type.includes('spend_limit') ? 'rate_limit_error' : type,
              ...(type.includes('spend_limit')
                ? { details: { error_code: type } }
                : {}),
              message: 'private-fixture-key and private request',
            },
          },
          status,
        ),
      );
      vi.stubGlobal('fetch', fetcher);
      await expect(
        new TranslationProviders().request(
          context('claude'),
          'translate',
          '{}',
          {},
        ),
      ).rejects.toMatchObject({
        response: { code, message: expect.stringContaining('Claude') },
      });
      expect(fetcher).toHaveBeenCalledTimes(1);
    },
  );
  it('does not retry Gemini daily quota even when the message suggests retrying', async () => {
    const fetcher = vi.fn().mockImplementation(async () =>
      reply(
        {
          error: {
            message:
              'You exceeded your current quota, please check your plan and billing details.',
            details: [
              {
                '@type': 'type.googleapis.com/google.rpc.QuotaFailure',
                violations: [
                  {
                    quotaId:
                      'GenerateRequestsPerDayPerProjectPerModel-FreeTier',
                    quotaValue: '20',
                  },
                ],
              },
              {
                '@type': 'type.googleapis.com/google.rpc.RetryInfo',
                retryDelay: '12340s',
              },
            ],
          },
        },
        429,
      ),
    );
    vi.stubGlobal('fetch', fetcher);
    await expect(generate()).rejects.toMatchObject({
      response: {
        code: 'TRANSLATION_DAILY_QUOTA_EXCEEDED',
        message: expect.stringContaining('일일'),
      },
    });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it('honors Gemini retry info for temporary per-minute limits without confusing billing guidance with depleted credits', async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(
        reply(
          {
            error: {
              message:
                'You exceeded your current quota, please check your plan and billing details.',
              details: [
                {
                  '@type': 'type.googleapis.com/google.rpc.QuotaFailure',
                  violations: [
                    { quotaId: 'GenerateRequestsPerMinutePerProjectPerModel' },
                  ],
                },
                {
                  '@type': 'type.googleapis.com/google.rpc.RetryInfo',
                  retryDelay: '2s',
                },
              ],
            },
          },
          429,
        ),
      )
      .mockResolvedValueOnce(geminiReply());
    vi.stubGlobal('fetch', fetcher);
    const start = Date.now();
    expect(await generate()).toBe(JSON.stringify(result));
    expect(Date.now() - start).toBeGreaterThanOrEqual(1900);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
  it('returns a rate-limit error when the suggested retry cannot fit the deadline', async () => {
    const fetcher = vi.fn().mockImplementation(async () =>
      reply(
        {
          error: {
            details: [
              {
                '@type': 'type.googleapis.com/google.rpc.RetryInfo',
                retryDelay: '300s',
              },
            ],
          },
        },
        429,
      ),
    );
    vi.stubGlobal('fetch', fetcher);
    await expect(generate()).rejects.toMatchObject({
      response: { code: 'TRANSLATION_RATE_LIMITED' },
    });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});
