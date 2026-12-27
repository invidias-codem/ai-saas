import type { Metadata } from 'next';
import Link from 'next/link';
import { ArrowUpRight } from 'lucide-react';
import { getAuthor } from '@/lib/blog/authors';
import { getPostBySlug, formatDate } from '@/lib/blog/mdx';
import { PageIntro } from '@/components/marketing/weaver/PublicFrame';

export const metadata: Metadata = {
  title: 'Joshua-Jair E. Mohammed · Building Weaver',
  description: 'Meet the founder of Lattice OS, read his engineering notes and visit his LinkedIn profile.',
};

const selections = [
  ['post-generation-critic-loops', 'How do you catch a mistake in a draft?'],
  ['ucol-routing-without-latency', 'What travels with a task when it changes models?'],
  ['building-better-memory-supabase', 'How does a memory find its way back?'],
] as const;

export default function FounderPage() {
  const author = getAuthor('joshua-jair');
  return (
    <main>
      <PageIntro>{null}</PageIntro>
      <section className="wv-byline" id="notes" aria-labelledby="notes-title">
        <div>
          <span className="wv-kicker">Selected writing</span>
          <h2 id="notes-title">Field notes</h2>
          <p>By {author.name}</p>
        </div>
        <ol>
          {selections.map(([slug, question]) => {
            const post = getPostBySlug(slug);
            if (!post || post.draft || post.author.id !== author.id) return null;
            return (
              <li key={slug}>
                <Link href={'/en/blog/' + slug}>
                  <time dateTime={post.publishedAt}>{formatDate(post.publishedAt)}</time>
                  <span>{question}</span>
                  <ArrowUpRight aria-hidden="true" size={20} />
                </Link>
              </li>
            );
          })}
        </ol>
      </section>
    </main>
  );
}
