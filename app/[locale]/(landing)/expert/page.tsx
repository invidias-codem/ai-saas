import { redirectToModels, type ModelSearch } from '@/components/marketing/weaver/redirectToModels';

export default async function ExpertPage({ searchParams }: { searchParams: ModelSearch }) {
  return redirectToModels(searchParams);
}
