import { redirect } from 'next/navigation';
import { redirectToModels } from '@/components/marketing/weaver/redirectToModels';
import { venueExample } from '@/components/marketing/weaver/modelExample';

jest.mock('next/navigation', () => ({ redirect: jest.fn() }));

describe('Weaver Models preview', () => {
  it('keeps both outcomes draft-only and uses only the confirmed venue', () => {
    const tentative = venueExample(false);
    const confirmed = venueExample(true);
    expect(tentative.reply).toContain('courtyard');
    expect(tentative.reply).not.toContain('library');
    expect(confirmed.reply).toContain('library');
    expect(confirmed.reply).not.toContain('courtyard');
    for (const outcome of [tentative, confirmed]) expect(outcome.status).toBe('Draft only');
  });

  it('preserves repeated referral parameters without letting a query replace the destination', async () => {
    await redirectToModels(Promise.resolve({ ref: 'field notes', tag: ['one', 'two'], next: '/account' }));
    expect(redirect).toHaveBeenCalledWith('/en/models?ref=field+notes&tag=one&tag=two&next=%2Faccount');
    await redirectToModels(Promise.resolve({}));
    expect(redirect).toHaveBeenLastCalledWith('/en/models');
  });
});
