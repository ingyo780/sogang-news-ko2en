import { ConfigService } from '@nestjs/config';
import { WordPressClient, WordPressError } from './wordpress.client.js';

function client() {
  return new WordPressClient(
    new ConfigService({
      WP_BASE_URL: 'http://localhost:8080',
      WP_USERNAME: 'test-publisher',
      WP_APP_PASSWORD: 'test-application-password',
    }),
  );
}

afterEach(() => vi.unstubAllGlobals());

describe('WordPress client failure semantics', () => {
  it('maps the logical category by exact slug and rejects an absent mapping', async () => {
    const request = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify([{ id: 8, slug: 'research-highlights' }])),
      )
      .mockResolvedValueOnce(new Response('[]'));
    vi.stubGlobal('fetch', request);
    expect(await client().getCategoryId('RESEARCH')).toBe(8);
    await expect(client().getCategoryId('PEOPLE')).rejects.toMatchObject({
      code: 'WORDPRESS_CATEGORY_MISSING',
      uncertain: false,
    });
  });
  it('creates a draft with a stable article identifier and blocks redirects', async () => {
    const request = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          id: 1,
          link: 'http://localhost:8080/?p=1',
          status: 'draft',
        }),
      ),
    );
    vi.stubGlobal('fetch', request);
    await client().createDraft('article-id', 'English title');
    const [url, options] = request.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('http://localhost:8080/?rest_route=%2Fwp%2Fv2%2Fposts');
    expect(options.redirect).toBe('error');
    expect(JSON.parse(options.body as string)).toMatchObject({
      slug: 'sogang-article-article-id',
      status: 'draft',
    });
  });

  it.each([401, 403, 400, 429])(
    'treats HTTP %s as a known failure',
    async (status) => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue(new Response('{}', { status })),
      );
      await expect(client().createDraft('id', 'title')).rejects.toMatchObject({
        uncertain: false,
      });
    },
  );

  it.each([500, 502, 504])(
    'does not blindly retry mutations after HTTP %s',
    async (status) => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue(new Response('{}', { status })),
      );
      await expect(client().createDraft('id', 'title')).rejects.toMatchObject({
        uncertain: true,
      });
    },
  );

  it('distinguishes uncertain writes from failed reads after a disconnected response', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockRejectedValue(new TypeError('network error')),
    );
    await expect(client().createDraft('id', 'title')).rejects.toMatchObject({
      uncertain: true,
    });
    await expect(client().getPost(1)).rejects.toMatchObject({
      uncertain: false,
    });
  });

  it('treats a malformed successful write response as unknown', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('not json')));
    await expect(client().createDraft('id', 'title')).rejects.toBeInstanceOf(
      WordPressError,
    );
  });
});
