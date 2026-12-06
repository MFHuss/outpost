// Draft tag taxonomy from docs/product/calgary-launch.md (interest clusters) and
// docs/product/identity-communities.md (culture, faith, language, identity).
// It is reference data: the seed upserts it by slug in every environment.
// Refine it with the community advisory group before launch (open-questions.md).
import type { TagCategory } from '../generated/prisma/client.js';

export interface TagSeed {
  slug: string;
  en: string;
  category: TagCategory;
  parent?: string;
}

/** Interest clusters are the top-level activity tags Explore groups by. */
export const CLUSTERS: TagSeed[] = [
  { slug: 'active-sports', en: 'Active and sports', category: 'activity' },
  { slug: 'outdoors', en: 'Outdoors', category: 'activity' },
  { slug: 'food-drink', en: 'Food and drink', category: 'activity' },
  { slug: 'creative-making', en: 'Creative and making', category: 'activity' },
  { slug: 'games-social', en: 'Games and social', category: 'activity' },
  { slug: 'learning-talks', en: 'Learning and talks', category: 'activity' },
  { slug: 'newcomers-culture', en: 'Newcomers and culture', category: 'activity' },
  { slug: 'family-neighbourhood', en: 'Family and neighbourhood', category: 'activity' },
];

const activities: [string, string, string][] = [
  ['active-sports', 'pickleball', 'Pickleball'],
  ['active-sports', 'hockey', 'Hockey'],
  ['active-sports', 'volleyball', 'Volleyball'],
  ['active-sports', 'soccer', 'Soccer'],
  ['active-sports', 'basketball', 'Basketball'],
  ['active-sports', 'running', 'Running'],
  ['active-sports', 'climbing', 'Climbing'],
  ['active-sports', 'yoga', 'Yoga'],
  ['active-sports', 'skating', 'Skating'],
  ['active-sports', 'badminton', 'Badminton'],
  ['outdoors', 'hiking', 'Hiking'],
  ['outdoors', 'skiing', 'Skiing and snowboarding'],
  ['outdoors', 'cycling', 'Cycling'],
  ['outdoors', 'paddling', 'Paddling'],
  ['outdoors', 'camping', 'Camping'],
  ['food-drink', 'supper-club', 'Supper clubs'],
  ['food-drink', 'cooking-class', 'Cooking classes'],
  ['food-drink', 'brunch', 'Brunch'],
  ['food-drink', 'food-tour', 'Food tours'],
  ['food-drink', 'coffee', 'Coffee meetups'],
  ['creative-making', 'pottery', 'Pottery'],
  ['creative-making', 'painting', 'Painting and drawing'],
  ['creative-making', 'photography', 'Photography'],
  ['creative-making', 'writing', 'Writing'],
  ['creative-making', 'crafts', 'Knitting and crafts'],
  ['creative-making', 'music', 'Music jams'],
  ['games-social', 'board-games', 'Board games'],
  ['games-social', 'trivia', 'Trivia'],
  ['games-social', 'escape-rooms', 'Escape rooms'],
  ['games-social', 'bowling', 'Bowling'],
  ['games-social', 'karaoke', 'Karaoke'],
  ['learning-talks', 'book-club', 'Book clubs'],
  ['learning-talks', 'language-exchange', 'Language exchange'],
  ['learning-talks', 'tech-meetup', 'Tech meetups'],
  ['learning-talks', 'workshop', 'Workshops'],
  ['learning-talks', 'talks', 'Talks'],
  ['newcomers-culture', 'new-to-calgary', 'New to Calgary meetups'],
  ['newcomers-culture', 'cultural-association', 'Cultural associations'],
  ['family-neighbourhood', 'community-association', 'Community associations'],
  ['family-neighbourhood', 'family-day', 'Family days'],
  ['family-neighbourhood', 'volunteering', 'Volunteering'],
];

export const INCLUSION: TagSeed[] = [
  ['beginner-friendly', 'Beginner friendly'],
  ['newcomers-welcome', 'Newcomers welcome'],
  ['come-solo', 'Come solo, lots do'],
  ['sober-friendly', 'Sober-friendly'],
  ['family-friendly', 'Family friendly'],
  ['wheelchair-accessible', 'Wheelchair-accessible venue'],
  ['low-sensory', 'Low-sensory'],
  ['everyone-welcome', 'Everyone welcome'],
  ['allies-welcome', 'Allies welcome'],
].map(([slug, en]) => ({ slug: slug!, en: en!, category: 'inclusion' as const }));

const lifeStage: [string, string][] = [
  ['newcomers', 'Newcomers'],
  ['students', 'Students'],
  ['parents', 'Parents'],
  ['fifty-plus', '50+'],
  ['young-professionals', 'Young professionals'],
];

const culture: [string, string, string?][] = [
  ['african', 'African'],
  ['nigerian', 'Nigerian', 'african'],
  ['ghanaian', 'Ghanaian', 'african'],
  ['ethiopian', 'Ethiopian', 'african'],
  ['somali', 'Somali', 'african'],
  ['eritrean', 'Eritrean', 'african'],
  ['caribbean', 'Caribbean'],
  ['south-asian', 'South Asian'],
  ['punjabi', 'Punjabi', 'south-asian'],
  ['gujarati', 'Gujarati', 'south-asian'],
  ['pakistani', 'Pakistani', 'south-asian'],
  ['tamil', 'Tamil', 'south-asian'],
  ['filipino', 'Filipino'],
  ['chinese', 'Chinese'],
  ['korean', 'Korean'],
  ['vietnamese', 'Vietnamese'],
  ['latin-american', 'Latin American'],
  ['arab', 'Arab'],
  ['persian', 'Persian'],
  ['indigenous', 'Indigenous'],
  ['ukrainian', 'Ukrainian'],
];

const faith: [string, string][] = [
  ['muslim', 'Muslim'],
  ['christian', 'Christian'],
  ['sikh', 'Sikh'],
  ['hindu', 'Hindu'],
  ['jewish', 'Jewish'],
  ['buddhist', 'Buddhist'],
  ['interfaith', 'Interfaith'],
];

const practice: [string, string][] = [
  ['halal-food', 'Halal food'],
  ['prayer-break', 'Prayer break'],
];

const languages: [string, string][] = [
  ['held-in-punjabi', 'Held in Punjabi'],
  ['held-in-tagalog', 'Held in Tagalog'],
  ['held-in-arabic', 'Held in Arabic'],
  ['held-in-mandarin', 'Held in Mandarin'],
  ['held-in-cantonese', 'Held in Cantonese'],
  ['held-in-spanish', 'Held in Spanish'],
  ['held-in-french', 'Held in French'],
  ['held-in-urdu', 'Held in Urdu'],
  ['held-in-amharic', 'Held in Amharic'],
  ['held-in-yoruba', 'Held in Yoruba'],
];

const identity: [string, string][] = [
  ['women', 'Women'],
  ['men', 'Men'],
  ['lgbtq', 'LGBTQ+'],
  ['non-binary-inclusive', 'Non-binary inclusive'],
];

export const TAGS: TagSeed[] = [
  ...CLUSTERS,
  ...activities.map(([parent, slug, en]) => ({ slug, en, category: 'activity' as const, parent })),
  ...INCLUSION,
  ...lifeStage.map(([slug, en]) => ({ slug, en, category: 'life_stage' as const })),
  ...culture.map(([slug, en, parent]) => ({
    slug,
    en,
    category: 'culture_heritage' as const,
    parent,
  })),
  ...faith.map(([slug, en]) => ({ slug, en, category: 'faith' as const })),
  ...practice.map(([slug, en]) => ({ slug, en, category: 'practice' as const })),
  ...languages.map(([slug, en]) => ({ slug, en, category: 'language' as const })),
  ...identity.map(([slug, en]) => ({ slug, en, category: 'identity' as const })),
];

/** ADR 0008: culture, faith, identity and language tags are sensitive. */
export const SENSITIVE_CATEGORIES: readonly TagCategory[] = [
  'culture_heritage',
  'faith',
  'identity',
  'language',
];
