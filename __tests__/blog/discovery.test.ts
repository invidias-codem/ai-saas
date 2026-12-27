import { GET } from '@/app/[locale]/(landing)/blog/feed/route';
import sitemap from '@/app/sitemap';
import { formatDate } from '@/lib/blog/utils';

jest.mock('@/lib/site-url', () => ({ getSiteUrl: () => 'https://gen1e.xyz' }));
jest.mock('@/i18n', () => ({ locales: ['en'] }));
jest.mock('@/lib/blog/mdx', () => {
  const post = {
    slug: 'example', featured: true, title: 'A ]]> B', description: 'AI & memory',
    author: { name: 'A & B' }, publishedAt: '2026-12-26', updatedAt: '2026-12-27',
  };
  return {
    getAllPosts: () => [post],
    getFeaturedPosts: () => [post],
    getAllSeries: () => ['lattice-os'],
  };
});

it('emits a featured post once and escapes XML text', async () => {
  const response = await GET();
  const xml = await response.text();
  expect(response.headers.get('Content-Type')).toContain('application/rss+xml');
  expect(xml.match(/<item>/g)).toHaveLength(1);
  expect(xml).toContain('<title><![CDATA[A ]]]]><![CDATA[> B]]></title>');
  expect(xml).toContain('<dc:creator><![CDATA[A & B]]></dc:creator>');
  expect(xml).toContain('<link>https://gen1e.xyz/en/blog/example</link>');
});

it('lists only the English blog, published series and dated canonical article', () => {
  const blog = sitemap().filter(({ url }) => url.includes('/blog'));
  expect(blog).toHaveLength(3);
  expect(blog).toEqual(expect.arrayContaining([
    expect.objectContaining({ url: 'https://gen1e.xyz/en/blog' }),
    expect.objectContaining({ url: 'https://gen1e.xyz/en/blog/series/lattice-os' }),
    expect.objectContaining({ url: 'https://gen1e.xyz/en/blog/example', lastModified: '2026-12-27' }),
  ]));
});

it('displays a calendar date without shifting it into the previous day', () => {
  expect(formatDate('2026-12-26')).toBe('December 26, 2026');
});
