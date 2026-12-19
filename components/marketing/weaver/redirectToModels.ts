import { redirect } from 'next/navigation';

export type ModelSearch = Promise<Record<string, string | string[] | undefined>>;

// Keep campaign and referral parameters, including repeated keys, on old public links.
export async function redirectToModels(searchParams: ModelSearch) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(await searchParams)) {
    if (typeof value === 'string') query.append(key, value);
    else value?.forEach(item => query.append(key, item));
  }
  const search = query.toString();
  return redirect(search ? '/en/models?' + search : '/en/models');
}
