import { ConfigService } from '@nestjs/config';
import { LlmClient } from './llm.client.js';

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
  return new LlmClient(
    new ConfigService({ OPENAI_API_KEY: key, OPENAI_MODEL: 'test-model' }),
  );
}
function respond(value: unknown) {
  request.mockResolvedValue({
    status: 'completed',
    output_text: JSON.stringify(value),
  });
}
beforeEach(() => request.mockReset());

describe('translation response validation', () => {
  it('does not trust server-only canonical source metadata returned by a model', async () => {
    respond({
      items: [
        {
          id: 'body',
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
          id: 'body',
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
          id: 'body',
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
          id: 'body',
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
        { id: 'title', textEn: 'Title', issues: [], entities: [] },
        { id: 'body', textEn: 'Body', issues: [], entities: [] },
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
  it('exposes configuration without exposing the API key', () => {
    expect(client('private-test-key').configuration()).toEqual({
      configured: true,
      model: 'test-model',
    });
    expect(client('').configuration()).toEqual({
      configured: false,
      model: 'test-model',
    });
  });
  it('matches IDs rather than output order and preserves line breaks', async () => {
    respond({
      items: [
        { id: 'body', textEn: 'First\nSecond', issues: [], entities: [] },
        { id: 'title', textEn: ' Title ', issues: [], entities: [] },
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
        { id: 'title', textEn: 'Title', issues: [], entities: [] },
        {
          id: 'body',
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
    { items: [{ id: 'title', textEn: 'Title', issues: [] }] },
    { items: [{ id: 'title', textEn: 123 }] },
    {
      items: [
        { id: 'title', textEn: 'A' },
        { id: 'body', textEn: 'B' },
      ],
    },
    {
      items: [
        { id: 'title', textEn: 'A', issues: [1] },
        { id: 'body', textEn: 'B', issues: [], entities: [] },
      ],
    },
    {
      items: [
        { id: 'title', textEn: 'A' },
        { id: 'title', textEn: 'B' },
      ],
    },
    {
      items: [
        { id: 'title', textEn: 'A' },
        { id: 'body', textEn: 'B' },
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
      items: [{ id: 'title', textEn: 'Title', issues: [], entities: [] }],
    });
    await expect(client().translate(items)).rejects.toMatchObject({
      response: { code: 'TRANSLATION_INCOMPLETE' },
    });
    respond({
      items: [
        { id: 'title', textEn: 'Title', issues: [], entities: [] },
        { id: 'body', textEn: ' ', issues: [], entities: [] },
      ],
    });
    await expect(client().translate(items)).rejects.toMatchObject({
      response: { code: 'TRANSLATION_INCOMPLETE' },
    });
  });
  it('maps API errors and incomplete responses to explicit errors', async () => {
    request.mockRejectedValueOnce(new ApiFailure('quota'));
    await expect(client().translate(items)).rejects.toMatchObject({
      response: { code: 'TRANSLATION_API_FAILED' },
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
