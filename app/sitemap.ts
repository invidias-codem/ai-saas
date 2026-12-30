import type { MetadataRoute } from 'next';
import { getSiteUrl } from '@/lib/site-url';
import { getAllPosts, getAllSeries } from '@/lib/blog/mdx';
import { locales } from '@/i18n';

export default function sitemap(): MetadataRoute.Sitemap {
    const baseUrl = getSiteUrl();
    const routes = ['', '/dashboard', '/pricing', '/support', '/checkout'];
    const posts = getAllPosts();
    const series = getAllSeries();
    const sitemap: MetadataRoute.Sitemap = [];

    sitemap.push(
        { url: `${baseUrl}/en/explore`, changeFrequency: 'monthly', priority: 0.8 },
        { url: `${baseUrl}/en/models`, changeFrequency: 'monthly', priority: 0.8 },
    );

    for (const locale of locales) {
        for (const route of routes) {
            sitemap.push({
                url: `${baseUrl}/${locale}${route}`,
                lastModified: new Date(),
                changeFrequency: 'daily',
                priority: route === '' ? 1 : 0.8,
                alternates: {
                    languages: Object.fromEntries(locales.map((l) => [l, `${baseUrl}/${l}${route}`])),
                },
            });
        }
    }

    // All current articles use the same English canonical URLs.
    const blog = `${baseUrl}/en/blog`;
    sitemap.push({ url: blog, changeFrequency: 'weekly', priority: 0.8 });
    for (const slug of series) {
        sitemap.push({ url: `${blog}/series/${slug}` });
    }
    for (const post of posts) {
        sitemap.push({
            url: `${blog}/${post.slug}`,
            lastModified: post.updatedAt || post.publishedAt,
            priority: 0.6,
        });
    }
    return sitemap;
}
