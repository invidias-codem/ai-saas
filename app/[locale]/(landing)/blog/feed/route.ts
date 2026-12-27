import { getAllPosts } from "@/lib/blog/mdx";
import { getSiteUrl } from "@/lib/site-url";

export const dynamic = "force-static";

export async function GET() {
  const siteUrl = getSiteUrl();
  const posts = getAllPosts();
  const cdata = (value: string) => value.replaceAll("]]>", "]]]]><![CDATA[>");

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:dc="http://purl.org/dc/elements/1.1/">
  <channel>
    <title>Lattice OS Blog</title>
    <link>${siteUrl}/en/blog</link>
    <description>Personal intelligence, AI memory and Weaver updates from Lattice Systems.</description>
    <language>en</language>
    <atom:link href="${siteUrl}/en/blog/feed" rel="self" type="application/rss+xml" />
    <lastBuildDate>${new Date().toUTCString()}</lastBuildDate>
    ${posts.map((post) => `
    <item>
      <title><![CDATA[${cdata(post.title)}]]></title>
      <link>${siteUrl}/en/blog/${post.slug}</link>
      <guid isPermaLink="true">${siteUrl}/en/blog/${post.slug}</guid>
      <description><![CDATA[${cdata(post.description)}]]></description>
      <pubDate>${new Date(post.publishedAt).toUTCString()}</pubDate>
      <dc:creator><![CDATA[${cdata(post.author.name)}]]></dc:creator>
    </item>
    `).join("")}
  </channel>
</rss>`;

  return new Response(xml, {
    headers: {
      "Content-Type": "application/rss+xml; charset=utf-8",
      "Cache-Control": "public, s-maxage=600, stale-while-revalidate=3600",
    },
  });
}
