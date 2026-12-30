import Link from "next/link";
import { Button } from "@/components/ui/button";

export function BlogFollow() {
  return (
    <aside className="rounded-2xl border border-border bg-chrome p-6 text-center">
      <h2 className="text-xl font-semibold">Follow the Lattice OS blog</h2>
      <p className="mt-2 text-muted-foreground">
        Add the feed to your RSS reader for new articles from Lattice Systems.
      </p>
      <div className="mt-5 flex flex-wrap justify-center gap-3">
        <Button asChild><Link href="/en/explore">Explore Lattice OS</Link></Button>
        <Button asChild variant="outline"><a href="/en/blog/feed">Open RSS feed</a></Button>
      </div>
    </aside>
  );
}
