import { PageIntro } from "@/components/marketing/weaver/PublicFrame";
import { Metadata } from "next";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { BlogCard } from "@/components/blog/blog-card";
import { BlogFollow } from "@/components/blog/blog-follow";
import { getSiteUrl } from "@/lib/site-url";
import { getAllPosts, getFeaturedPosts } from "@/lib/blog/mdx";
import { BLOG_CATEGORIES, BlogCategory } from "@/lib/blog/types";
import { cn } from "@/lib/utils";
import { Sparkles } from "lucide-react";

const SERIES_DISPLAY: Record<string, string> = {
  "ucol": "UCOL",
  "integrations": "Integrations",
  "lattice-os": "Lattice OS",
};

const SERIES_LINKS = Object.entries(SERIES_DISPLAY).map(([slug, name]) => ({
  slug,
  name,
}));

const title = "Personal AI, Weaver and Lattice OS | Lattice Systems Blog";
const description = "Practical guides to AI memory and privacy, research explained in plain language, and updates on Weaver and the devices we’re exploring at Lattice Systems.";
const blogUrl = `${getSiteUrl()}/en/blog`;

export const metadata: Metadata = {
  title,
  description,
  keywords: ["personal intelligence", "AI memory", "Weaver", "Lattice OS", "Lattice Systems"],
  alternates: {
    canonical: blogUrl,
    types: { "application/rss+xml": `${blogUrl}/feed` },
  },
  openGraph: {
    title, description, type: "website", url: blogUrl, siteName: "Lattice OS",
    images: [{ url: "/og-image.jpg", width: 1200, height: 630, alt: "Lattice OS Blog" }],
  },
  twitter: { card: "summary_large_image", title, description, images: ["/og-image.jpg"] },
};

// Revalidate blog index every 60 seconds for ISR
export const revalidate = 60;

interface BlogPageProps {
  searchParams: Promise<{ category?: string; tag?: string }>;
}

export default async function BlogPage({ searchParams }: BlogPageProps) {
  const { category: activeCategory, tag: activeTag } = await searchParams;
  const allPosts = getAllPosts();
  const featuredPosts = getFeaturedPosts(1);
  const featuredPost = featuredPosts[0];

  // Filter posts based on search params
  let filteredPosts = allPosts;

  if (activeCategory && BLOG_CATEGORIES[activeCategory as BlogCategory]) {
    filteredPosts = allPosts.filter((post) => post.category === activeCategory);
  }

  if (activeTag) {
    filteredPosts = filteredPosts.filter((post) =>
      post.tags.map((t) => t.toLowerCase()).includes(activeTag.toLowerCase())
    );
  }

  // Remove featured post from regular list if showing all posts
  const regularPosts = !activeCategory && !activeTag && featuredPost
    ? filteredPosts.filter((post) => post.slug !== featuredPost.slug)
    : filteredPosts;

  const categories = Object.values(BLOG_CATEGORIES);

  const blog = {
    "@context": "https://schema.org",
    "@type": "Blog",
    name: "The Lattice OS Blog",
    url: blogUrl,
    description,
    inLanguage: "en",
    publisher: { "@type": "Organization", name: "Lattice Systems" },
    blogPost: filteredPosts.map((post) => ({
      "@type": "BlogPosting",
      headline: post.title,
      url: `${blogUrl}/${post.slug}`,
      datePublished: post.publishedAt,
    })),
  };

  return (
    <main className="min-w-0">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(blog).replace(/</g, "\\u003c") }}
      />
      {/* Hero Section */}
      <PageIntro>
      <section className="pt-10 sm:pt-14 pb-10 px-4 text-center space-y-6 max-w-4xl mx-auto">
        <div className="inline-flex items-center rounded-full border border-border bg-accent px-4 py-2 text-sm text-accent-foreground">
          <Sparkles className="w-4 h-4 mr-2" />
          Personal intelligence · Lattice Systems
        </div>

        <h1 className="text-4xl sm:text-5xl md:text-6xl font-extrabold text-foreground tracking-tight leading-[1.1]">
          The Lattice OS Blog
        </h1>

        <p className="text-lg text-muted-foreground max-w-2xl mx-auto">
          How should an AI assistant remember a correction, protect your privacy or pick up a task on another device? Follow the team building Weaver as we explore these questions.
        </p>
      </section>
      </PageIntro>

      {/* Category Filters */}
      <section id="posts" className="px-4 pb-8 max-w-7xl mx-auto">
        <div className="flex flex-wrap items-center justify-center gap-3">
          <Link
            href="/blog"
            aria-current={!activeCategory && !activeTag ? "page" : undefined}
            className={cn(
              "inline-flex items-center min-h-11 rounded-full px-4 py-2 text-sm font-medium transition-colors duration-200",
              !activeCategory && !activeTag
                ? "bg-accent text-accent-foreground"
                : "text-muted-foreground hover:text-foreground hover:bg-chrome"
            )}
          >
            All Posts
          </Link>
          {categories.map((category) => (
            <Link
              key={category.slug}
              href={`/blog?category=${category.slug}`}
              aria-current={activeCategory === category.slug ? "page" : undefined}
              className={cn(
                "inline-flex items-center min-h-11 rounded-full px-4 py-2 text-sm font-medium transition-colors duration-200",
                activeCategory === category.slug
                  ? "bg-accent text-accent-foreground"
                  : "text-muted-foreground hover:text-foreground hover:bg-chrome"
              )}
            >
              {category.name}
            </Link>
          ))}
        </div>

        {/* Series sub-nav */}
        <div className="flex flex-wrap items-center justify-center gap-2 mt-4">
          <span className="text-muted-foreground text-xs uppercase tracking-wider mr-2">Series:</span>
          {SERIES_LINKS.map((series) => (
            <Link
              key={series.slug}
              href={`/blog/series/${series.slug}`}
              className="inline-flex items-center rounded-full border border-border px-3 py-1 text-xs text-muted-foreground hover:text-foreground hover:border-primary transition-colors duration-200"
            >
              {series.name}
            </Link>
          ))}
        </div>

        {/* Active filter indicator */}
        {(activeCategory || activeTag) && (
          <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
            <span className="text-muted-foreground text-sm">Showing:</span>
            {activeCategory && (activeCategory as BlogCategory) in BLOG_CATEGORIES && (
              <span className="rounded-full bg-accent px-3 py-1 text-sm text-accent-foreground">
                {BLOG_CATEGORIES[activeCategory as BlogCategory].name}
              </span>
            )}
            {activeTag && (
              <span className="px-3 py-1 rounded-full text-sm bg-accent text-accent-foreground">
                #{activeTag}
              </span>
            )}
            <Link href="/blog" className="text-muted-foreground hover:text-foreground text-sm ml-2">
              Clear
            </Link>
          </div>
        )}
      </section>

      {/* Featured Post */}
      {featuredPost && !activeCategory && !activeTag && (
        <section className="px-4 pb-12 max-w-7xl mx-auto">
          <BlogCard post={featuredPost} featured />
        </section>
      )}

      {/* Posts Grid */}
      <section className="px-4 pb-16 max-w-7xl mx-auto">
        {regularPosts.length > 0 ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {regularPosts.map((post) => (
              <BlogCard key={post.slug} post={post} />
            ))}
          </div>
        ) : (
          <div className="text-center py-16">
            <p className="text-muted-foreground text-lg mb-4">No posts found.</p>
            <Button asChild variant="outline">
              <Link href="/blog">
                View All Posts
              </Link>
            </Button>
          </div>
        )}
      </section>

      {/* Follow the blog */}
      <section className="px-4 pb-16 max-w-3xl mx-auto">
        <BlogFollow />
      </section>
    </main>
  );
}
