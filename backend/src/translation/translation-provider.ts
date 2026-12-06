import { PrismaService } from '../prisma/prisma.service.js';
import {
  BadGatewayException,
  HttpException,
  Injectable,
  Logger,
  Optional,
} from '@nestjs/common';
import { setTimeout as delay } from 'node:timers/promises';
import OpenAI from 'openai';

export const translationProviders = ['openai', 'gemini', 'claude'] as const;
export type TranslationProvider = (typeof translationProviders)[number];
export interface TranslationContext {
  credentialId: string;
  accountId?: string;
  articleId?: string;
  provider: TranslationProvider;
  model: string;
  apiKey: string;
}
export interface TranslationModel {
  id: string;
  label: string;
}
export const providerLabels = {
  openai: 'GPT · OpenAI',
  gemini: 'Gemini · Google',
  claude: 'Claude · Anthropic',
};

// Only models whose text/structured-output APIs are supported by these adapters.
const supportedModels: Record<TranslationProvider, string[]> = {
  openai: [
    'gpt-6.2-sol',
    'gpt-6.2-astra',
    'gpt-6.1-sol',
    'gpt-6.1-terra',
    'gpt-6-luna',
    'gpt-5.4',
    'gpt-5.2',
    'gpt-5-mini',
    'gpt-4.1',
    'gpt-4.1-mini',
  ],
  gemini: ['gemini-4-hydrogen', 'gemini-4-carbon'],
  claude: [
    'claude-sonnet-5-5',
    'claude-opus-5-5',
    'claude-haiku-5-5',
    'claude-sonnet-4-6',
    'claude-opus-4-6',
    'claude-haiku-4-5-20251001',
    'claude-sonnet-4-5-20250929',
  ],
};

export const credentialErrorCodes = [
  'TRANSLATION_NOT_CONFIGURED',
  'TRANSLATION_CREDENTIAL_EXPIRED',
  'TRANSLATION_INVALID_KEY',
  'TRANSLATION_PERMISSION_DENIED',
  'TRANSLATION_QUOTA_EXCEEDED',
  'TRANSLATION_DAILY_QUOTA_EXCEEDED',
];
export function isCredentialError(error: unknown): boolean {
  if (!(error instanceof HttpException)) return false;
  const body = error.getResponse();
  return (
    typeof body === 'object' &&
    'code' in body &&
    credentialErrorCodes.includes(String(body.code))
  );
}

function quotaKind(
  provider: TranslationProvider,
  details: string,
): 'daily' | 'billing' | null {
  if (
    provider === 'claude' &&
    /contract_spend_limit_reached|enforced_spend_limit_reached/i.test(details)
  )
    return 'billing';
  if (provider === 'gemini') {
    // Google's generic rate-limit message mentions "billing details" even for
    // temporary per-minute limits. Classify the actual limit, not that slogan.
    if (/PerDay|per day|daily (?:limit|quota)/i.test(details)) return 'daily';
    if (
      /PerMinute|per minute|rate_limit_exceeded|too_many_requests/i.test(
        details,
      )
    )
      return null;
    if (
      /insufficient_quota|quota_exceeded|credit balance|credits? (?:depleted|exhausted)|billing (?:disabled|not enabled)/i.test(
        details,
      )
    )
      return 'billing';
    return null;
  }
  return /insufficient_quota|billing|credit balance|quota exceeded|quota_exceeded/i.test(
    details,
  )
    ? 'billing'
    : null;
}

// Provider errors may contain credentials or request bodies. Never expose them.
export function providerError(
  status: number,
  provider: TranslationProvider,
  details = '',
): never {
  const label = providerLabels[provider];
  const quota = quotaKind(provider, details);
  let upstreamTimeout = false;
  if (provider === 'claude') {
    try {
      const payload = JSON.parse(details) as {
        error?: { type?: unknown };
      } | null;
      upstreamTimeout = payload?.error?.type === 'timeout_error';
    } catch {
      // Non-JSON gateway errors are still classified by their HTTP status.
    }
  }
  const [code, message] = upstreamTimeout
    ? [
        'TRANSLATION_TIMEOUT',
        `${label} 서버에서 모델 응답 시간이 초과되었습니다. 저장된 기사 상태를 확인한 뒤 다시 시도해 주세요.`,
      ]
    : status === 401 ||
        (status === 400 && /API_KEY_INVALID|API key not valid/i.test(details))
      ? [
          'TRANSLATION_INVALID_KEY',
          `${label} API 키가 올바르지 않습니다. 키를 다시 연결해 주세요.`,
        ]
      : status === 403
        ? [
            'TRANSLATION_PERMISSION_DENIED',
            `${label} API 또는 선택한 모델에 접근할 권한이 없습니다.`,
          ]
        : quota === 'daily'
          ? [
              'TRANSLATION_DAILY_QUOTA_EXCEEDED',
              `${label}에서 선택한 모델의 일일 API 사용 한도에 도달했습니다. 한도가 초기화된 뒤 다시 시도하거나 다른 지원 모델을 선택해 주세요.`,
            ]
          : status === 402 || quota
            ? [
                'TRANSLATION_QUOTA_EXCEEDED',
                `${label} 사용 가능 잔액 또는 할당량을 확인해 주세요.`,
              ]
            : status === 429
              ? [
                  'TRANSLATION_RATE_LIMITED',
                  `${label} 요청 한도에 도달했습니다. 잠시 후 다시 시도해 주세요.`,
                ]
              : status === 404
                ? [
                    'TRANSLATION_MODEL_UNAVAILABLE',
                    `${label}에서 선택한 모델을 사용할 수 없습니다. 모델을 다시 선택해 주세요.`,
                  ]
                : [500, 502, 503, 504].includes(status) ||
                    (provider === 'claude' && status === 529)
                  ? [
                      'TRANSLATION_SERVICE_UNAVAILABLE',
                      `${label} 서비스가 일시적으로 요청을 처리하지 못했습니다. 잠시 후 다시 시도해 주세요.`,
                    ]
                  : status === 400
                    ? [
                        'TRANSLATION_REQUEST_REJECTED',
                        `${label}에서 번역 요청 형식을 지원하지 않습니다. 다른 지원 모델을 선택해 주세요.`,
                      ]
                    : [
                        'TRANSLATION_API_FAILED',
                        `${label}에 연결하지 못했습니다. 잠시 후 다시 시도해 주세요.`,
                      ];
  throw new BadGatewayException({ code, message });
}

export function incomplete(outputLimit = false): never {
  throw new BadGatewayException({
    code: 'TRANSLATION_INCOMPLETE',
    ...(outputLimit ? { outputLimit: true } : {}),
    message: outputLimit
      ? '모델 출력 한도에 도달해 번역문을 끝까지 받지 못했습니다.'
      : '모델 응답이 끝까지 오지 않았거나 번역 요청이 거절되었습니다.',
  });
}

// Claude doesn't enforce numeric bounds in its generation schema. The common
// parser still enforces the original occurrence constraints for every provider.
function claudeSchema(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(claudeSchema);
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value)
        .filter(([key]) => key !== 'minimum')
        .map(([key, entry]) => [key, claudeSchema(entry)]),
    );
  return value;
}

@Injectable()
export class TranslationProviders {
  private readonly logger = new Logger(TranslationProviders.name);
  constructor(@Optional() private readonly prisma?: PrismaService) {}

  private async recordUsage(
    context: TranslationContext | undefined,
    httpStatus: number,
    usage: unknown,
  ) {
    if (!context?.accountId || !this.prisma) return;
    const source =
      usage && typeof usage === 'object'
        ? (usage as Record<string, unknown>)
        : {};
    const tokens: Record<string, number> = Object.fromEntries(
      Object.entries(source)
        .filter(
          ([key, value]) =>
            [
              'input_tokens',
              'output_tokens',
              'total_tokens',
              'cache_creation_input_tokens',
              'cache_read_input_tokens',
              'promptTokenCount',
              'candidatesTokenCount',
              'thoughtsTokenCount',
              'totalTokenCount',
              'cachedContentTokenCount',
            ].includes(key) &&
            Number.isSafeInteger(value) &&
            Number(value) >= 0,
        )
        .map(([key, value]) => [key, Number(value)]),
    );
    // Never persist keys, prompts, generated text or upstream error bodies.
    try {
      await this.prisma.translationUsage.create({
        data: {
          accountId: context.accountId,
          articleId: context.articleId,
          credentialId: context.credentialId,
          provider: context.provider,
          model: context.model,
          httpStatus,
          tokens,
        },
      });
    } catch {
      // Do not replace a valid response or the provider's actual error.
      this.logger.warn(
        `Could not record translation usage: provider=${context.provider} status=${httpStatus}`,
      );
    }
  }

  private async json(
    provider: TranslationProvider,
    apiKey: string,
    url: string,
    body?: unknown,
    model?: string,
    context?: TranslationContext,
  ): Promise<any> {
    // One deadline covers all attempts and backoff, rather than granting another
    // three minutes for every retry. Do not replay an ambiguous network timeout.
    const signal = AbortSignal.timeout(body === undefined ? 20000 : 180000);
    const started = Date.now();
    const retries = provider === 'gemini' ? 2 : 0;
    try {
      for (let attempt = 0; attempt <= retries; attempt++) {
        const response = await fetch(url, {
          method: body === undefined ? 'GET' : 'POST',
          redirect: 'error',
          headers:
            provider === 'gemini'
              ? { 'x-goog-api-key': apiKey, 'Content-Type': 'application/json' }
              : provider === 'claude'
                ? {
                    // Anthropic API keys go in x-api-key. Bearer is only for
                    // OAuth access tokens and rejects a Console API key.
                    'x-api-key': apiKey,
                    'anthropic-version': '2026-10-21',
                    'Content-Type': 'application/json',
                  }
                : {
                    Authorization: `Bearer ${apiKey}`,
                    'Content-Type': 'application/json',
                  },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
          signal,
        });
        // A gateway may return HTML instead of JSON. Keep the HTTP status so a
        // non-JSON 503 still follows the transient-service recovery path.
        let result: any;
        try {
          result = await response.json();
        } catch (error) {
          if (signal.aborted || response.ok) throw error;
        }
        const usage = result?.usageMetadata;
        const tokens = Object.fromEntries(
          ['promptTokenCount', 'candidatesTokenCount', 'thoughtsTokenCount']
            .filter(
              (key) => Number.isSafeInteger(usage?.[key]) && usage[key] >= 0,
            )
            .map((key) => [key, usage[key]]),
        );
        // Never log upstream error messages, response text, URLs or credentials.
        this.logger.log(
          `Provider response: ${JSON.stringify({
            provider,
            ...(model ? { model } : {}),
            status: response.status,
            attempt: attempt + 1,
            elapsedMs: Date.now() - started,
            ...tokens,
          })}`,
        );
        await this.recordUsage(
          context,
          response.status,
          result?.usageMetadata ?? result?.usage,
        );
        if (response.ok) return result;
        if (
          attempt < retries &&
          !quotaKind(provider, JSON.stringify(result) ?? '') &&
          ([500, 502, 503, 504].includes(response.status) ||
            response.status === 429)
        ) {
          const header = response.headers.get('retry-after');
          const requestedDelay = header
            ? /^\d+(?:\.\d+)?$/.test(header)
              ? Number(header) * 1000
              : Date.parse(header) - Date.now()
            : 0;
          const retryInfo = Array.isArray(result?.error?.details)
            ? result.error.details.find(
                (entry: any) =>
                  entry?.['@type'] ===
                  'type.googleapis.com/google.rpc.RetryInfo',
              )
            : undefined;
          const seconds =
            typeof retryInfo?.retryDelay === 'string' &&
            /^\d+(?:\.\d+)?s$/.test(retryInfo.retryDelay)
              ? Number.parseFloat(retryInfo.retryDelay) * 1000
              : 0;
          const backoff = 1000 * 2 ** attempt + Math.floor(Math.random() * 250);
          const wait = Math.max(backoff, requestedDelay || 0, seconds);
          // Do not shorten the provider's reset window or wait beyond our
          // request deadline. Daily limits never enter this retry path.
          if (
            wait > 60000 ||
            Date.now() - started + wait >= (body === undefined ? 20000 : 180000)
          )
            providerError(
              response.status,
              provider,
              JSON.stringify(result) ?? '',
            );
          await delay(wait, undefined, { signal });
          continue;
        }
        providerError(response.status, provider, JSON.stringify(result) ?? '');
      }
      return providerError(0, provider);
    } catch (error) {
      if (error instanceof HttpException) throw error;
      this.logger.warn(
        `Provider request failed: ${JSON.stringify({ provider, ...(model ? { model } : {}), elapsedMs: Date.now() - started, timeout: signal.aborted })}`,
      );
      if (
        error instanceof Error &&
        ['TimeoutError', 'AbortError'].includes(error.name)
      )
        throw new BadGatewayException({
          code: 'TRANSLATION_TIMEOUT',
          message:
            '모델 응답 대기 시간이 초과되었습니다. 저장된 기사 상태를 확인한 뒤 다시 시도해 주세요.',
        });
      providerError(0, provider);
    }
  }

  async listModels(
    provider: TranslationProvider,
    apiKey: string,
  ): Promise<TranslationModel[]> {
    const ids = new Set<string>();
    let cursor = '';
    for (let page = 0; page < 20; page++) {
      const url =
        provider === 'openai'
          ? 'https://api.openai.com/v1/models'
          : provider === 'gemini'
            ? `https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000${cursor ? `&pageToken=${encodeURIComponent(cursor)}` : ''}`
            : `https://api.anthropic.com/v1/models?limit=100${cursor ? `&after_id=${encodeURIComponent(cursor)}` : ''}`;
      const data = await this.json(provider, apiKey, url);
      for (const model of data.data ?? data.models ?? []) {
        if (
          provider === 'gemini' &&
          !model.supportedGenerationMethods?.includes('generateContent')
        )
          continue;
        ids.add(String(model.id ?? model.name ?? '').replace(/^models\//, ''));
      }
      cursor =
        provider === 'gemini'
          ? (data.nextPageToken ?? '')
          : provider === 'claude' && data.has_more
            ? (data.last_id ?? '')
            : '';
      if (!cursor) break;
    }
    const models = supportedModels[provider]
      .filter((id) => ids.has(id))
      .map((id) => ({ id, label: id }));
    if (!models.length)
      throw new BadGatewayException({
        code: 'TRANSLATION_NO_SUPPORTED_MODELS',
        message:
          '이 키로 접근할 수 있는 지원 번역 모델이 없습니다. API 권한을 확인해 주세요.',
      });
    return models;
  }

  async request(
    context: TranslationContext,
    instructions: string,
    input: string,
    schema: Record<string, unknown>,
  ): Promise<string> {
    const { provider, apiKey, model } = context;
    if (provider === 'openai') {
      try {
        const response = await new OpenAI({
          apiKey,
          timeout: 180000,
          maxRetries: 0,
        }).responses.create({
          model,
          instructions,
          input,
          store: false,
          text: {
            format: {
              type: 'json_schema',
              name: 'article_translation',
              schema,
              strict: true,
            },
          },
        });
        await this.recordUsage(context, 200, response.usage);
        if (response.status === 'completed' && response.output_text)
          return response.output_text;
        if (response.status === 'incomplete')
          return incomplete(
            response.incomplete_details?.reason === 'max_output_tokens',
          );
      } catch (error) {
        if (
          error instanceof Error &&
          error.constructor.name === 'APIConnectionTimeoutError'
        )
          throw new BadGatewayException({
            code: 'TRANSLATION_TIMEOUT',
            message:
              '모델 응답 대기 시간이 초과되었습니다. 저장된 기사 상태를 확인한 뒤 다시 시도해 주세요.',
          });
        if (error instanceof OpenAI.APIError) {
          await this.recordUsage(context, error.status ?? 0, undefined);
          providerError(error.status ?? 0, provider, String(error.code ?? ''));
        }
        if (error instanceof HttpException) throw error;
        providerError(0, provider);
      }
      return incomplete();
    }
    if (provider === 'gemini') {
      const response = await this.json(
        provider,
        apiKey,
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
        {
          systemInstruction: { parts: [{ text: instructions }] },
          contents: [{ role: 'user', parts: [{ text: input }] }],
          generationConfig: {
            responseMimeType: 'application/json',
            responseJsonSchema: schema,
            thinkingConfig: { thinkingLevel: 'LOW' },
          },
        },
        model,
        context,
      );
      const candidate = response?.candidates?.[0];
      if (candidate?.finishReason !== 'STOP')
        return incomplete(candidate?.finishReason === 'MAX_TOKENS');
      const parts = candidate.content?.parts;
      const text = Array.isArray(parts)
        ? parts
            .filter(
              (part: any) => !part?.thought && typeof part?.text === 'string',
            )
            .map((part: any) => part.text)
            .join('')
        : '';
      return text || incomplete();
    }
    const response = await this.json(
      provider,
      apiKey,
      'https://api.anthropic.com/v1/messages',
      {
        model,
        max_tokens: 32000,
        system: instructions,
        messages: [{ role: 'user', content: input }],
        output_config: {
          format: { type: 'json_schema', schema: claudeSchema(schema) },
        },
      },
      model,
      context,
    );
    if (response?.stop_reason !== 'end_turn')
      return incomplete(response?.stop_reason === 'max_tokens');
    const text = Array.isArray(response.content)
      ? response.content
          .filter(
            (part: any) =>
              part?.type === 'text' && typeof part?.text === 'string',
          )
          .map((part: any) => part.text)
          .join('')
      : '';
    return text || incomplete();
  }
}
