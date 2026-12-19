import { notFound } from "next/navigation";
import { redirectToModels, type ModelSearch } from "@/components/marketing/weaver/redirectToModels";

const VALID_VARIANTS = ["a", "b", "c"] as const;
type Variant = (typeof VALID_VARIANTS)[number];

interface PageProps {
  searchParams: ModelSearch;
  params: Promise<{ variant: string }>;
}

export default async function ExpertVariantPage({ params, searchParams }: PageProps) {
  const { variant } = await params;

  if (!VALID_VARIANTS.includes(variant as Variant)) {
    notFound();
  }

  return redirectToModels(searchParams);
}

// Static generation for all variant slugs
export function generateStaticParams() {
  return VALID_VARIANTS.map((variant) => ({ variant }));
}
