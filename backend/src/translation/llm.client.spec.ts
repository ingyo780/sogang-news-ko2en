import { LlmClient } from './llm.client.js';
import { TranslationProviders } from './translation-provider.js';
import { Logger } from '@nestjs/common';

const { request, ApiFailure } = vi.hoisted(() => {
  class ApiFailure extends Error {
    status = 429;
  }
  return { request: vi.fn(), ApiFailure };
});
vi.mock('openai', () => ({
  default: class {
    static APIError = ApiFailure;
    responses = { create: request };
  },
}));

const items = [
  { id: 'title', textKo: '제목' },
  { id: 'body', textKo: '본문' },
];
function client(key = 'test-key') {
  const llm = new LlmClient(new TranslationProviders());
  const context = key
    ? {
        provider: 'openai' as const,
        apiKey: key,
        model: 'test-model',
        credentialId: 'fixture',
      }
    : undefined;
  return {
    translate: (
      items: Parameters<LlmClient['translate']>[0],
      glossary?: Parameters<LlmClient['translate']>[1],
      instructions?: string,
      previous?: Parameters<LlmClient['translate']>[3],
    ) => llm.translate(items, glossary, instructions, previous, context),
  };
}
function respond(value: unknown) {
  request.mockResolvedValue({
    status: 'completed',
    output_text: JSON.stringify(value),
  });
}
beforeEach(() => {
  request.mockReset();
});

describe('translation response validation', () => {
  const geminiContext = {
    provider: 'gemini' as const,
    apiKey: 'private-fixture-key',
    model: 'gemini-4-hydrogen',
    credentialId: 'fixture',
  };
  it('preserves article context, order, captions and entity identities across Gemini groups', async () => {
    const input = Array.from({ length: 8 }, (_, i) => ({
      id: i === 7 ? 'image:photo' : `block:${i}`,
      textKo: `홍길동이 방문했다. ${i}`,
    }));
    const providers = {
      request: vi
        .fn()
        .mockImplementation(async (_context, _instructions, text, schema) => {
          const payload = JSON.parse(text);
          expect(payload.articleContext).toEqual(
            input.map((item, index) => ({
              ...item,
              id: index === 7 ? 'image:8' : `i${index + 1}`,
            })),
          );
          expect(schema.properties.items.items.properties.id.enum).toEqual(
            payload.items.map((item) => item.id),
          );
          if (payload.items[0].id === 'i7') {
            expect(payload.completedItems[0].entities[0].entityKey).toBe(
              'hong',
            );
            expect(payload.completedItems[0].textEn).toBe('Hong visited.');
          }
          return JSON.stringify({
            items: payload.items.map((item) => ({
              id: item.id,
              textEn: 'Hong visited.',
              issues: [],
              entities: [
                {
                  entityKey: 'hong',
                  kind: 'person',
                  source: '홍길동',
                  translation: 'Hong',
                  occurrence: 0,
                  role: 'name',
                  reason: '',
                },
              ],
            })),
          });
        }),
    };
    const output = await new LlmClient(
      providers as unknown as TranslationProviders,
    ).translate(input, [], '', [], geminiContext);
    expect(providers.request).toHaveBeenCalledTimes(2);
    expect(output.map((item) => item.id)).toEqual(input.map((item) => item.id));
    expect(output.at(-1)?.entities?.[0].entityKey).toBe('hong');
  });
  it.each(['gemini', 'openai', 'claude'] as const)(
    'corrects a %s entity overlap once and validates the corrected response',
    async (provider) => {
      const entity = {
        entityKey: 'sogang',
        kind: 'organization',
        source: '서강대학교',
        translation: 'Sogang University',
        occurrence: 0,
        role: 'name',
        reason: '',
      };
      const valid = {
        items: [
          {
            id: 'i1',
            textEn: 'Sogang University hosted the event.',
            issues: [],
            entities: [entity],
          },
        ],
      };
      const invalid = {
        items: [
          {
            ...valid.items[0],
            entities: [
              entity,
              { ...entity, entityKey: 'sogang-short', translation: 'Sogang' },
            ],
          },
        ],
      };
      const providers = {
        request: vi
          .fn()
          .mockResolvedValueOnce(JSON.stringify(invalid))
          .mockResolvedValueOnce(JSON.stringify(valid)),
      };
      const output = await new LlmClient(
        providers as unknown as TranslationProviders,
      ).translate(
        [{ id: 'body', textKo: '서강대학교에서 행사를 열었다.' }],
        [],
        '',
        [],
        { ...geminiContext, provider },
      );
      expect(output[0].entities).toHaveLength(1);
      expect(providers.request).toHaveBeenCalledTimes(2);
      const correction = JSON.parse(
        providers.request.mock.calls[1][2],
      ).responseCorrection;
      expect(correction.reason).toBe('ENTITY_SPAN_OVERLAP');
      expect(JSON.parse(correction.previousResponse)).toEqual(invalid);
    },
  );
  it('limits Gemini correction to one attempt for the entire article and rejects a still-invalid answer', async () => {
    const providers = {
      request: vi.fn().mockResolvedValue(JSON.stringify({ items: [] })),
    };
    await expect(
      new LlmClient(providers as unknown as TranslationProviders).translate(
        items,
        [],
        '',
        [],
        geminiContext,
      ),
    ).rejects.toMatchObject({ response: { code: 'TRANSLATION_INCOMPLETE' } });
    expect(providers.request).toHaveBeenCalledTimes(2);
  });
  it('does not retry a Gemini network timeout as a response correction', async () => {
    const providers = {
      request: vi.fn().mockRejectedValue(
        new (await import('@nestjs/common')).BadGatewayException({
          code: 'TRANSLATION_TIMEOUT',
        }),
      ),
    };
    await expect(
      new LlmClient(providers as unknown as TranslationProviders).translate(
        items,
        [],
        '',
        [],
        geminiContext,
      ),
    ).rejects.toMatchObject({ response: { code: 'TRANSLATION_TIMEOUT' } });
    expect(providers.request).toHaveBeenCalledTimes(1);
  });
  it('labels Gemini validation errors correctly and logs no key or response text', async () => {
    const logger = vi
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    const providers = {
      request: vi.fn().mockResolvedValue(
        JSON.stringify({
          items: [
            {
              id: 'i1',
              textEn: 'Hong visited.',
              issues: [],
              entities: [
                {
                  entityKey: 'hong',
                  kind: 'person',
                  source: '존재하지 않는 원문',
                  translation: 'Hong',
                  occurrence: 0,
                  role: 'name',
                  reason: '',
                },
              ],
            },
          ],
        }),
      ),
    };
    try {
      await expect(
        new LlmClient(providers as unknown as TranslationProviders).translate(
          [{ id: 'body', textKo: '홍길동이 방문했다.' }],
          [],
          '',
          [],
          {
            provider: 'gemini',
            model: 'gemini-4-hydrogen',
            credentialId: 'fixture',
            apiKey: 'private-fixture-api-key',
          },
        ),
      ).rejects.toMatchObject({
        response: {
          code: 'TRANSLATION_INVALID_RESPONSE',
          validationReason: 'ENTITY_SOURCE_MISMATCH',
          message: expect.stringContaining('Gemini'),
        },
      });
      const logs = JSON.stringify(logger.mock.calls);
      expect(logs).toContain('provider=gemini');
      expect(logs).toContain('reason=ENTITY_SOURCE_MISMATCH');
      expect(logs).not.toContain('private-fixture-api-key');
      expect(logs).not.toContain('존재하지 않는 원문');
      expect(logs).not.toContain('Hong visited.');
    } finally {
      logger.mockRestore();
    }
  });
  it('identifies malformed JSON without naming the wrong provider', async () => {
    request.mockResolvedValue({
      status: 'completed',
      output_text: '{bad-json',
    });
    await expect(client().translate(items)).rejects.toMatchObject({
      response: {
        code: 'TRANSLATION_INVALID_RESPONSE',
        validationReason: 'INVALID_JSON',
        message: expect.stringContaining('GPT'),
      },
    });
  });
  it('corrects a reused organization key across batches without discarding the accepted batch', async () => {
    const source = Array.from({ length: 7 }, (_, index) => ({
      id: `block-${index}`,
      textKo: index < 6 ? '교무팀' : '발전홍보팀',
    }));
    const request = vi.fn(async (_context, _instructions, raw: string) => {
      const payload = JSON.parse(raw);
      return JSON.stringify({
        items: payload.items.map(
          ({ id, textKo }: { id: string; textKo: string }) => {
            const textEn =
              textKo === '교무팀'
                ? 'Office of Academic Administration'
                : 'Office of Public Affairs';
            return {
              id,
              textEn,
              issues: [],
              entities: [
                {
                  entityKey: payload.responseCorrection
                    ? 'public-affairs'
                    : 'office',
                  kind: 'organization',
                  source: textKo,
                  translation: textEn,
                  occurrence: 0,
                  role: 'name',
                  reason: '',
                },
              ],
            };
          },
        ),
      });
    });
    const llm = new LlmClient({ request } as unknown as TranslationProviders);
    const result = await llm.translate(source, [], '', [], geminiContext);
    expect(result[0].entities?.[0].entityKey).toBe('office');
    expect(result[6].entities?.[0].entityKey).toBe('public-affairs');
    expect(JSON.parse(request.mock.calls[2][2]).responseCorrection.reason).toBe(
      'ENTITY_IDENTITY_CONFLICT',
    );
    expect(request).toHaveBeenCalledTimes(3);
  });
  it('recovers malformed OpenAI output without including it in the next request', async () => {
    request.mockResolvedValueOnce({
      status: 'completed',
      output_text: '{bad-json',
    });
    respond({
      items: [
        { id: 'i1', textEn: 'Title', issues: [], entities: [] },
        { id: 'i2', textEn: 'Body', issues: [], entities: [] },
      ],
    });
    await expect(client().translate(items)).resolves.toMatchObject([
      { id: 'title' },
      { id: 'body' },
    ]);
    expect(request).toHaveBeenCalledTimes(2);
    expect(
      JSON.parse(request.mock.calls[1][0].input).responseCorrection,
    ).toEqual({ reason: 'INVALID_JSON' });
  });
  it('recovers from OpenAI max output tokens and preserves the original order', async () => {
    request
      .mockResolvedValueOnce({
        status: 'incomplete',
        incomplete_details: { reason: 'max_output_tokens' },
      })
      .mockImplementation(async ({ input }) => ({
        status: 'completed',
        output_text: JSON.stringify({
          items: JSON.parse(input).items.map(({ id }: { id: string }) => ({
            id,
            textEn: 'English',
            issues: [],
            entities: [],
          })),
        }),
      }));
    await expect(client().translate(items)).resolves.toMatchObject([
      { id: 'title' },
      { id: 'body' },
    ]);
    expect(request).toHaveBeenCalledTimes(3);
    expect(JSON.parse(request.mock.calls[2][0].input)).toMatchObject({
      articleContext: [{ id: 'i1' }, { id: 'i2' }],
      completedItems: [{ id: 'i1' }],
    });
  });
  it.each(['gemini', 'openai', 'claude'] as const)(
    'recovers an unknown %s item ID and restores original title and image IDs',
    async (provider) => {
      const input = [
        { id: 'title-original', textKo: '기사 제목' },
        { id: 'image:original-photo', textKo: '사진 설명' },
      ];
      const providers = {
        request: vi
          .fn()
          .mockImplementation(
            async (_context, _instructions, payload, schema) => {
              const request = JSON.parse(payload);
              expect(request.items.map((item) => item.id)).toEqual([
                'i1',
                'image:2',
              ]);
              expect(schema.properties.items.items.properties.id.enum).toEqual([
                'i1',
                'image:2',
              ]);
              expect(request.previousEntities[0].occurrences[0].key).toBe(
                'image:2',
              );
              if (!request.responseCorrection)
                return JSON.stringify({
                  items: [
                    { id: 'e1', textEn: 'Wrong', issues: [], entities: [] },
                  ],
                });
              expect(request.responseCorrection).toEqual({
                reason: 'UNKNOWN_ITEM_ID',
              });
              return JSON.stringify({
                items: [
                  {
                    id: 'image:2',
                    textEn: 'Caption',
                    issues: [],
                    entities: [],
                  },
                  { id: 'i1', textEn: 'Title', issues: [], entities: [] },
                ],
              });
            },
          ),
      };
      const result = await new LlmClient(
        providers as unknown as TranslationProviders,
      ).translate(
        input,
        [],
        '',
        [
          {
            id: 'entity-id',
            identity: 'e1',
            kind: 'term',
            source: '사진',
            canonicalEn: 'Photo',
            confirmed: true,
            occurrences: [
              {
                key: 'image:original-photo',
                start: 0,
                end: 5,
                text: 'Photo',
                role: 'name',
              },
            ],
          },
        ],
        { ...geminiContext, provider },
      );
      expect(result).toMatchObject([
        { id: 'title-original', textEn: 'Title' },
        { id: 'image:original-photo', textEn: 'Caption' },
      ]);
      expect(providers.request).toHaveBeenCalledTimes(2);
    },
  );
  it.each([
    [
      'UNKNOWN_ITEM_ID',
      [{ id: 'unknown', textEn: 'Title', issues: [], entities: [] }],
    ],
    [
      'DUPLICATE_ITEM_ID',
      [
        { id: 'i1', textEn: 'Title', issues: [], entities: [] },
        { id: 'i1', textEn: 'Title', issues: [], entities: [] },
      ],
    ],
  ])(
    'distinguishes %s from entity alignment problems',
    async (reason, values) => {
      respond({ items: values });
      await expect(client().translate(items)).rejects.toMatchObject({
        response: { validationReason: reason },
      });
    },
  );
  it.each([
    [
      'ENTITY_OCCURRENCE_MISMATCH',
      [
        {
          entityKey: 'hong',
          kind: 'person',
          source: '홍길동',
          translation: 'Hong',
          occurrence: 1,
          role: 'name',
          reason: '',
        },
      ],
    ],
    [
      'ENTITY_SPAN_OVERLAP',
      [
        {
          entityKey: 'hong',
          kind: 'person',
          source: '홍길동',
          translation: 'Hong',
          occurrence: 0,
          role: 'name',
          reason: '',
        },
        {
          entityKey: 'hong',
          kind: 'person',
          source: '홍길동',
          translation: 'Hong',
          occurrence: 0,
          role: 'name',
          reason: '',
        },
      ],
    ],
  ])('preserves strict rejection and reports %s', async (reason, entities) => {
    respond({
      items: [{ id: 'i1', textEn: 'Hong visited.', issues: [], entities }],
    });
    await expect(
      client().translate([{ id: 'body', textKo: '홍길동이 방문했다.' }]),
    ).rejects.toMatchObject({
      response: {
        code: 'TRANSLATION_INVALID_RESPONSE',
        validationReason: reason,
      },
    });
  });
  it('reports OpenAI timeouts without retrying or exposing error details', async () => {
    class APIConnectionTimeoutError extends Error {}
    request.mockRejectedValueOnce(
      new APIConnectionTimeoutError('private request'),
    );
    await expect(client().translate(items)).rejects.toMatchObject({
      response: { code: 'TRANSLATION_TIMEOUT' },
    });
    expect(request).toHaveBeenCalledTimes(1);
  });
  it('does not trust server-only canonical source metadata returned by a model', async () => {
    respond({
      items: [
        {
          id: 'i1',
          textEn: 'Hong',
          issues: [],
          entities: [
            {
              entityKey: 'hong',
              kind: 'person',
              source: '홍길동',
              translation: 'Hong',
              occurrence: 0,
              role: 'name',
              reason: '',
              canonicalSource: '화학',
            },
          ],
        },
      ],
    });
    const result = await client().translate([{ id: 'body', textKo: '홍길동' }]);
    expect(result[0].entities![0]).not.toHaveProperty('canonicalSource');
  });
  it('validates entity identities and exact occurrence locations alongside structured review reasons', async () => {
    const input = [{ id: 'body', textKo: '홍길동은 12일 방문했다.' }];
    const entity = {
      entityKey: 'hong',
      kind: 'person',
      source: '홍길동',
      translation: 'Hong',
      occurrence: 0,
      role: 'name',
      reason: '공식 표기 확인',
    };
    const issue = {
      category: 'number',
      source: '12일',
      translation: '13th',
      reason: '날짜가 원문과 다릅니다.',
    };
    respond({
      items: [
        {
          id: 'i1',
          textEn: 'Hong visited on the 13th.',
          entities: [entity],
          issues: [issue],
        },
      ],
    });
    expect(await client().translate(input)).toMatchObject([
      { entities: [entity], issues: [issue] },
    ]);
    respond({
      items: [
        {
          id: 'i1',
          textEn: 'Hong visited on the 13th.',
          entities: [{ ...entity, occurrence: 1 }],
          issues: [],
        },
      ],
    });
    await expect(client().translate(input)).rejects.toMatchObject({
      response: { code: 'TRANSLATION_INVALID_RESPONSE' },
    });
    respond({
      items: [
        {
          id: 'i1',
          textEn: 'Hong visited.',
          entities: [entity, entity],
          issues: [],
        },
      ],
    });
    await expect(client().translate(input)).rejects.toMatchObject({
      response: { code: 'TRANSLATION_INVALID_RESPONSE' },
    });
  });
  it('includes editor guidance while keeping the structured output contract', async () => {
    respond({
      items: [
        { id: 'i1', textEn: 'Title', issues: [], entities: [] },
        { id: 'i2', textEn: 'Body', issues: [], entities: [] },
      ],
    });
    await client().translate(items, [], 'Use short sentences.');
    expect(request.mock.calls[0][0].instructions).toContain(
      'Use short sentences.',
    );
    expect(request.mock.calls[0][0].instructions).toContain(
      'Keep names, numbers, dates and titles accurate.',
    );
    expect(request.mock.calls[0][0].text.format.strict).toBe(true);
  });
  it('requires an explicit credential context instead of a server-wide key', async () => {
    await expect(client('').translate(items)).rejects.toMatchObject({
      response: { code: 'TRANSLATION_NOT_CONFIGURED' },
    });
    expect(request).not.toHaveBeenCalled();
  });
  it('matches IDs rather than output order and preserves line breaks', async () => {
    respond({
      items: [
        { id: 'i2', textEn: 'First\nSecond', issues: [], entities: [] },
        { id: 'i1', textEn: ' Title ', issues: [], entities: [] },
      ],
    });
    expect(
      await client().translate(items, [
        { ko: '발전홍보팀', en: 'Office of Public Affairs' },
      ]),
    ).toEqual([
      { id: 'title', textEn: 'Title', issues: [], entities: [] },
      { id: 'body', textEn: 'First\nSecond', issues: [], entities: [] },
    ]);
    expect(JSON.parse(request.mock.calls[0][0].input).glossary).toEqual([
      { ko: '발전홍보팀', en: 'Office of Public Affairs' },
    ]);
  });
  it('returns trimmed issue reasons for each item and drops empty ones', async () => {
    respond({
      items: [
        { id: 'i1', textEn: 'Title', issues: [], entities: [] },
        {
          id: 'i2',
          textEn: 'Body',
          issues: [' "홍길동"을 "Hong Gil-dong"으로 옮겼습니다. ', ' '],
          entities: [],
        },
      ],
    });
    expect(await client().translate(items)).toEqual([
      { id: 'title', textEn: 'Title', issues: [], entities: [] },
      {
        id: 'body',
        textEn: 'Body',
        issues: ['"홍길동"을 "Hong Gil-dong"으로 옮겼습니다.'],
        entities: [],
      },
    ]);
    expect(request.mock.calls[0][0].instructions).toContain('In issues');
    expect(
      request.mock.calls[0][0].text.format.schema.properties.items.items
        .required,
    ).toContain('issues');
  });
  it.each([
    null,
    {},
    { items: null },
    { items: 'wrong' },
    { items: [{ id: 'i1', textEn: 'Title', issues: [] }] },
    { items: [{ id: 'i1', textEn: 123 }] },
    {
      items: [
        { id: 'i1', textEn: 'A' },
        { id: 'i2', textEn: 'B' },
      ],
    },
    {
      items: [
        { id: 'i1', textEn: 'A', issues: [1] },
        { id: 'i2', textEn: 'B', issues: [], entities: [] },
      ],
    },
    {
      items: [
        { id: 'i1', textEn: 'A' },
        { id: 'i1', textEn: 'B' },
      ],
    },
    {
      items: [
        { id: 'i1', textEn: 'A' },
        { id: 'i2', textEn: 'B' },
        { id: 'extra', textEn: 'C' },
      ],
    },
  ])('rejects malformed or ambiguous output: %j', async (value) => {
    respond(value);
    await expect(client().translate(items)).rejects.toMatchObject({
      response: { code: 'TRANSLATION_INVALID_RESPONSE' },
    });
  });
  it('rejects missing or empty translations', async () => {
    respond({
      items: [{ id: 'i1', textEn: 'Title', issues: [], entities: [] }],
    });
    await expect(client().translate(items)).rejects.toMatchObject({
      response: { code: 'TRANSLATION_INCOMPLETE' },
    });
    respond({
      items: [
        { id: 'i1', textEn: 'Title', issues: [], entities: [] },
        { id: 'i2', textEn: ' ', issues: [], entities: [] },
      ],
    });
    await expect(client().translate(items)).rejects.toMatchObject({
      response: { code: 'TRANSLATION_INCOMPLETE' },
    });
  });
  it('maps API errors and incomplete responses to explicit errors', async () => {
    request.mockRejectedValueOnce(new ApiFailure('quota'));
    await expect(client().translate(items)).rejects.toMatchObject({
      response: { code: 'TRANSLATION_RATE_LIMITED' },
    });
    request.mockResolvedValueOnce({ status: 'incomplete', output_text: '' });
    await expect(client().translate(items)).rejects.toMatchObject({
      response: { code: 'TRANSLATION_INCOMPLETE' },
    });
  });
  it('rejects missing credentials without making a request', async () => {
    await expect(client('').translate(items)).rejects.toMatchObject({
      response: { code: 'TRANSLATION_NOT_CONFIGURED' },
    });
    expect(request).not.toHaveBeenCalled();
  });
});
