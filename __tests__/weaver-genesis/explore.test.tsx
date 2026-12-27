import { renderToStaticMarkup } from 'react-dom/server';
import { EXPLORE_FEATURES, eventDetails, getFeature, readVenue, tourUrl } from '@/components/explore/explore-config';
import { ExploreTour } from '@/components/explore/ExploreTour';

jest.mock('@/components/explore/tour.module.css', () => ({}));
jest.mock('@/components/marketing/weaver/PublicFrame', () => ({ ThreadFigure: () => null }));

describe('Public Explore tour', () => {
  it('keeps a single known venue in the URL and falls back on invalid or repeated values', () => {
    expect(readVenue('rooftop')).toBe('rooftop');
    for (const input of [null, undefined, '', 'Roof', '/other', ['rooftop', 'courtyard']]) {
      expect(readVenue(input)).toBe('courtyard');
    }
    expect(tourUrl('courtyard')).toBe('/en/explore');
    expect(tourUrl('rooftop', 'code')).toBe('/en/explore/code?venue=rooftop');
    expect(eventDetails('rooftop').time).toBe(eventDetails('courtyard').time);
  });

  it('only lists working tour stops and leaves Experts to the Models redirect', () => {
    expect(EXPLORE_FEATURES.map(stop => stop.slug)).toEqual(['conversation', 'memory', 'media', 'code', 'telemetry']);
    for (const name of ['expert', 'missing', 'constructor']) expect(getFeature(name)).toBeUndefined();
    expect(getFeature('memory')?.destination).toBe('/en/memory-center');
    expect(getFeature('media')?.destination).toBe('/en/dashboard');
  });

  it('renders every step and its navigation with both meeting locations', () => {
    for (const venue of ['courtyard', 'rooftop'] as const) {
      const start = renderToStaticMarkup(<ExploreTour initialVenue={venue} />);
      expect(start).toContain(venue.toUpperCase());
      for (const item of EXPLORE_FEATURES) {
        expect(start).toContain('href="' + tourUrl(venue, item.slug) + '"');
        const page = renderToStaticMarkup(<ExploreTour initialVenue={venue} slug={item.slug} />);
        expect(page).toContain(item.title);
        expect(page).toContain('aria-current="step"');
        expect(page).toContain('href="' + tourUrl(venue) + '#tour"');
        expect(page).toContain(eventDetails(venue).title);
        expect(page).not.toContain('/api/');
      }
    }
  });
});
