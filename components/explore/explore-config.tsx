// Public, authored examples. No user data, provider calls or plan enforcement.
export type Venue = 'courtyard' | 'rooftop';

export function readVenue(value: string | string[] | null | undefined): Venue {
  return value === 'rooftop' ? 'rooftop' : 'courtyard';
}

export const EXPLORE_FEATURES = [
  {
    slug: 'conversation', name: 'Conversation', title: 'Write the invitation',
    description: 'Start with the essentials. Try a shorter draft and see which details survive the edit.',
    destination: '/en/conversation', tier: 'standard',
  },
  {
    slug: 'memory', name: 'Memory Center', title: 'Trace a detail',
    description: 'Pick a detail to see where it came from. Change the venue and check what stays the same.',
    destination: '/en/memory-center', tier: 'standard',
  },
  {
    slug: 'media', name: 'Media Studio', title: 'Design a poster',
    description: 'Carry the invitation into a poster, then see how the same idea could become a music or video brief.',
    destination: '/en/dashboard', tier: 'premium',
  },
  {
    slug: 'code', name: 'Code Builder', title: 'Build a sky journal',
    description: 'Try a tiny app for recording what you saw. Mark your sightings, then open the code behind the counter.',
    destination: '/en/code', tier: 'standard',
  },
  {
    slug: 'telemetry', name: 'Sovereign Telemetry', title: 'Follow the request',
    description: 'Open each step of a sample activity log. See the context a draft uses and where the work stops.',
    destination: '/en/telemetry', tier: 'premium',
  },
] as const;

export type ExploreFeature = (typeof EXPLORE_FEATURES)[number];
export type FeatureSlug = ExploreFeature['slug'];

export function getFeature(slug: string): ExploreFeature | undefined {
  return EXPLORE_FEATURES.find(item => item.slug === slug);
}

export function tourUrl(venue: Venue, slug?: FeatureSlug) {
  const path = slug ? '/en/explore/' + slug : '/en/explore';
  return venue === 'rooftop' ? path + '?venue=rooftop' : path;
}

export function eventDetails(venue: Venue) {
  const place = venue === 'rooftop' ? 'on the rooftop' : 'in the courtyard';
  return {
    title: venue === 'rooftop' ? 'Rooftop' : 'Courtyard',
    place,
    time: 'Friday at 9 PM',
    gear: 'A blanket and a warm drink',
    short: `Stargazing ${place} this Friday at 9 PM. Bring a blanket!`,
    invitation: `Lights out, eyes up! Join us ${place} this Friday at 9 PM. Bring a blanket and a warm drink. We’ll bring the star maps. No telescope needed.`,
  };
}
