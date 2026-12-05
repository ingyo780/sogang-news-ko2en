import { BadGatewayException } from '@nestjs/common';
import type { ArgumentsHost } from '@nestjs/common';
import { ApiExceptionFilter } from './api-exception.filter.js';

function render(body: Record<string, unknown>) {
  const response = { status: vi.fn(), json: vi.fn() };
  response.status.mockReturnValue(response);
  new ApiExceptionFilter().catch(new BadGatewayException(body), {
    switchToHttp: () => ({ getResponse: () => response }),
  } as unknown as ArgumentsHost);
  return response.json.mock.calls[0][0];
}
describe('safe translation validation diagnostics', () => {
  it('returns the fixed validation code without raw response fields or credentials', () => {
    const body = render({
      code: 'TRANSLATION_INVALID_RESPONSE',
      message: 'Gemini 응답 검증 실패',
      validationReason: 'ENTITY_SPAN_OVERLAP',
      rawResponse: 'private-model-response',
      apiKey: 'private-fixture-api-key',
    });
    expect(body).toEqual({
      statusCode: 502,
      code: 'TRANSLATION_INVALID_RESPONSE',
      message: 'Gemini 응답 검증 실패',
      validationReason: 'ENTITY_SPAN_OVERLAP',
    });
    expect(JSON.stringify(body)).not.toContain('private');
  });
  it('does not reflect arbitrary diagnostic text or diagnostics from unrelated errors', () => {
    expect(
      render({
        code: 'TRANSLATION_INVALID_RESPONSE',
        validationReason: 'private response or key',
      }),
    ).not.toHaveProperty('validationReason');
    expect(
      render({ code: 'OTHER_ERROR', validationReason: 'ENTITY_SPAN_OVERLAP' }),
    ).not.toHaveProperty('validationReason');
  });
});
