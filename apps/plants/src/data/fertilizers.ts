export type CanonicalFertRoleId =
  | 'schultz'
  | 'espoma-indoor'
  | 'agrothrive'
  | 'espoma-garden-tone'
  | 'bone-meal'
  | 'blood-meal'
  | 'epsom-salt';

export type FertRegion = 'core' | 'us' | 'in' | 'uk' | 'au';

export interface Fertilizer {
  id: CanonicalFertRoleId;
  canonicalName: string;
  name: string;
  roleLabel: string;
  npk: string;
  type: 'liquid' | 'granular' | 'powder' | 'supplement';
  dosage: string;
  applicationMethod: string;
  description: string;
  warning?: string;
}

export interface GlobalFertilizerPreset {
  id: string;
  name: string;
  region: FertRegion;
  npk: string;
  type: 'liquid' | 'granular' | 'powder' | 'supplement';
  roleId: CanonicalFertRoleId;
  shortNote: string;
}

export interface CustomFertilizer {
  id: string;
  name: string;
  npk?: string;
  mappedToId: CanonicalFertRoleId;
}

export const FERTILIZERS: Fertilizer[] = [
  {
    id: 'schultz',
    canonicalName: 'Schultz (10-15-10)',
    name: 'Schultz All Purpose 10-15-10',
    roleLabel: 'Balanced All-Purpose Liquid',
    npk: '10-15-10',
    type: 'liquid',
    dosage: '7 drops per quart of water (or ½ dropper every 2 weeks)',
    applicationMethod: 'Dilute in water and apply directly to base soil during regular watering. Avoid splashing on foliage.',
    description: 'Balanced liquid fertilizer. Good general-purpose for houseplants & ornamentals. High P supports root systems & blooming.',
  },
  {
    id: 'agrothrive',
    canonicalName: 'AgroThrive General',
    name: 'AgroThrive Organic Liquid Fertilizer',
    roleLabel: 'Organic Liquid (Veggies & Edibles)',
    npk: '3-3-2 (GP) / 3-3-5 (F&F)',
    type: 'liquid',
    dosage: '2 tbsp (1 oz) per gallon of water',
    applicationMethod: 'Mix thoroughly with water and drench the root zone. Safe for organic vegetables and edible crops.',
    description: 'Cold-fermented organic liquid concentrate. Fast-absorbing biological nutrition that feeds soil microbes.',
  },
  {
    id: 'espoma-garden-tone',
    canonicalName: 'Espoma Garden-tone',
    name: 'Espoma Garden-tone',
    roleLabel: 'Slow-Release Organic Granular / Compost',
    npk: '3-4-4',
    type: 'granular',
    dosage: '1–2 tbsp for 6–8" pots; ¼ to ½ cup for 12"+ containers or garden beds',
    applicationMethod: 'Sprinkle evenly around the drip line, gently scratch 1–2" into topsoil, then water thoroughly.',
    description: 'Slow-release organic granular enriched with Bio-tone microbes. Long-lasting, gentle, non-burning base nutrition.',
  },
  {
    id: 'espoma-indoor',
    canonicalName: 'Espoma Indoor! Liquid Plant Food',
    name: 'Espoma Indoor! Liquid Plant Food',
    roleLabel: 'Gentle Organic Indoor Liquid',
    npk: '2-2-2',
    type: 'liquid',
    dosage: '½ cap (2 tsp) per quart of water',
    applicationMethod: 'Dilute with room-temperature water and apply to moist potting mix every 2–4 weeks during active growth.',
    description: '100% organic liquid houseplant food derived from natural proteins. Safe for sensitive indoor plants like prayer plants.',
  },
  {
    id: 'bone-meal',
    canonicalName: 'Bone meal',
    name: 'Bone Meal',
    roleLabel: 'High-Phosphorus Root & Bloom Booster',
    npk: '~3-15-0',
    type: 'powder',
    dosage: '1 tbsp per pot (or 1–2 lbs per 100 sq ft)',
    applicationMethod: 'Mix into soil near the root zone at planting/transplanting, or lightly scratch into surface for tuber & root crops.',
    description: 'Rich organic phosphorus and calcium source. Essential for strong root establishment, bulbs, tubers, and flowering.',
  },
  {
    id: 'blood-meal',
    canonicalName: 'Blood meal',
    name: 'Blood Meal',
    roleLabel: 'High-Nitrogen Leafy Growth Booster',
    npk: '~12-0-0',
    type: 'powder',
    dosage: '1 tsp to 1 tbsp scratched into topsoil',
    applicationMethod: 'Scratch lightly into topsoil around heavy foliage feeders (like curry leaf) and water in immediately.',
    description: 'Fast-acting organic nitrogen powerhouse. Quickly reverses yellowing leaves and promotes deep green leafy growth.',
  },
  {
    id: 'epsom-salt',
    canonicalName: 'Epsom salt',
    name: 'Epsom Salt',
    roleLabel: 'Magnesium & Sulfur Mineral Supplement',
    npk: 'Mg + S (supplement)',
    type: 'supplement',
    dosage: '1 tbsp dissolved per gallon of water',
    applicationMethod: 'Dissolve in water and drench soil monthly, or use as a light foliar spray for nightshades (tomatoes, peppers), hibiscus, & ginger.',
    description: 'Magnesium sulfate mineral supplement. Enhances chlorophyll production, magnesium uptake, and prevents blossom end rot symptoms.',
  },
];

export const FERTILIZER_IDS = FERTILIZERS.map(f => f.id);

export const FERT_REGIONS: Array<{ key: FertRegion | 'all'; label: string }> = [
  { key: 'all', label: '🌎 All' },
  { key: 'core', label: '⭐ Core 7' },
  { key: 'us', label: '🇺🇸 US / CA' },
  { key: 'in', label: '🇮🇳 India' },
  { key: 'uk', label: '🇬🇧 UK' },
  { key: 'au', label: '🇦🇺 AU / NZ' },
];

export const GLOBAL_FERTILIZER_PRESETS: GlobalFertilizerPreset[] = [
  // Core 7 (canonical catalog defaults)
  { id: 'schultz', name: 'Schultz All Purpose (10-15-10)', region: 'core', npk: '10-15-10', type: 'liquid', roleId: 'schultz', shortNote: 'Balanced liquid for houseplants & ornamentals' },
  { id: 'espoma-indoor', name: 'Espoma Indoor! Liquid Plant Food', region: 'core', npk: '2-2-2', type: 'liquid', roleId: 'espoma-indoor', shortNote: 'Gentle organic liquid for sensitive indoor foliage' },
  { id: 'agrothrive', name: 'AgroThrive General Organic Liquid', region: 'core', npk: '3-3-2', type: 'liquid', roleId: 'agrothrive', shortNote: 'Organic bio-liquid for veggies & edibles' },
  { id: 'espoma-garden-tone', name: 'Espoma Garden-tone Granular', region: 'core', npk: '3-4-4', type: 'granular', roleId: 'espoma-garden-tone', shortNote: 'Slow-release organic granular for pots & beds' },
  { id: 'bone-meal', name: 'Bone Meal Powder', region: 'core', npk: '3-15-0', type: 'powder', roleId: 'bone-meal', shortNote: 'Organic phosphorus for roots, bulbs & blooms' },
  { id: 'blood-meal', name: 'Blood Meal Powder', region: 'core', npk: '12-0-0', type: 'powder', roleId: 'blood-meal', shortNote: 'Organic nitrogen booster for lush green leaves' },
  { id: 'epsom-salt', name: 'Epsom Salt (Magnesium Sulfate)', region: 'core', npk: 'Mg + S', type: 'supplement', roleId: 'epsom-salt', shortNote: 'Magnesium booster for tomatoes, peppers & hibiscus' },

  // US / Canada popular brands
  { id: 'us-miracle-gro-all-purpose', name: 'Miracle-Gro All Purpose Plant Food', region: 'us', npk: '24-8-16', type: 'powder', roleId: 'schultz', shortNote: 'Water-soluble all-purpose feed (dilute ½ strength indoors)' },
  { id: 'us-miracle-gro-indoor', name: 'Miracle-Gro Indoor Plant Food', region: 'us', npk: '1-1-1', type: 'liquid', roleId: 'espoma-indoor', shortNote: 'Ready-to-use pump liquid for indoor houseplants' },
  { id: 'us-osmocote-smart-release', name: 'Osmocote Smart-Release Plus', region: 'us', npk: '15-9-12', type: 'granular', roleId: 'espoma-garden-tone', shortNote: 'Slow-release pelleted feed for containers & outdoor pots' },
  { id: 'us-foxfarm-grow-big', name: 'FoxFarm Grow Big Liquid', region: 'us', npk: '6-4-4', type: 'liquid', roleId: 'agrothrive', shortNote: 'Concentrated liquid feed for vigorous garden & container growth' },
  { id: 'us-alaska-fish-emulsion', name: 'Alaska Fish Emulsion', region: 'us', npk: '5-1-1', type: 'liquid', roleId: 'blood-meal', shortNote: 'Organic nitrogen-rich liquid emulsion for leafy greens' },
  { id: 'us-jacks-classic', name: "Jack's Classic All Purpose", region: 'us', npk: '20-20-20', type: 'powder', roleId: 'schultz', shortNote: 'Balanced water-soluble feed with micronutrients' },
  { id: 'us-down-to-earth-bio-live', name: 'Down To Earth Bio-Live / All Purpose', region: 'us', npk: '5-4-2', type: 'granular', roleId: 'espoma-garden-tone', shortNote: 'Organic granular blend with beneficial microbes' },

  // India popular brands & traditional organic feeds
  { id: 'in-npk-19-19-19', name: 'NPK 19-19-19 Water Soluble (IFFCO / TrustBasket)', region: 'in', npk: '19-19-19', type: 'powder', roleId: 'schultz', shortNote: 'Balanced water-soluble feed widely used in India' },
  { id: 'in-vermicompost', name: 'Vermicompost (TrustBasket / Ugaoo)', region: 'in', npk: '1.5-1-1', type: 'granular', roleId: 'espoma-garden-tone', shortNote: 'Gentle slow-release organic compost base for pots & beds' },
  { id: 'in-seaweed-sagarika', name: 'Seaweed Liquid Extract (Sagarika / Biozyme)', region: 'in', npk: 'Bio-Liquid', type: 'liquid', roleId: 'agrothrive', shortNote: 'Organic liquid bio-stimulant for veggies, flowers & fruits' },
  { id: 'in-mustard-cake', name: 'Mustard Cake (Sarson Khali)', region: 'in', npk: '4-1-1', type: 'powder', roleId: 'blood-meal', shortNote: 'Traditional Indian organic nitrogen feed for lush growth' },
  { id: 'in-ugaoo-houseplant', name: 'Ugaoo / Casa De Amor Houseplant Food', region: 'in', npk: 'Balanced', type: 'liquid', roleId: 'espoma-indoor', shortNote: 'Gentle liquid indoor plant food for foliage plants' },
  { id: 'in-neem-cake', name: 'Neem Cake Powder (Neem Khali)', region: 'in', npk: '5-1-2', type: 'granular', roleId: 'espoma-garden-tone', shortNote: 'Organic slow-release soil amendment + natural pest deterrent' },

  // UK popular brands
  { id: 'uk-baby-bio', name: 'Baby Bio Original Houseplant Food', region: 'uk', npk: '10.6-4.4-1.7', type: 'liquid', roleId: 'espoma-indoor', shortNote: 'Iconic UK drop-by-drop indoor houseplant feed' },
  { id: 'uk-tomorite', name: 'Levington Tomorite Liquid', region: 'uk', npk: '4-3-8', type: 'liquid', roleId: 'agrothrive', shortNote: 'Seaweed-enriched liquid feed for tomatoes & fruiting crops' },
  { id: 'uk-westland-feedall', name: 'Westland FeedAll All Purpose Liquid', region: 'uk', npk: '6-5-7', type: 'liquid', roleId: 'schultz', shortNote: 'Balanced liquid feed for indoor & patio plants' },

  // Australia / NZ popular brands
  { id: 'au-seasol', name: 'Seasol Liquid Seaweed Concentrate', region: 'au', npk: 'Seaweed', type: 'liquid', roleId: 'espoma-indoor', shortNote: 'Gentle Australian plant tonic safe for all indoor & native plants' },
  { id: 'au-yates-thrive', name: 'Yates Thrive All Purpose Liquid', region: 'au', npk: '12.4-3-6.2', type: 'liquid', roleId: 'schultz', shortNote: 'Fast-acting balanced liquid feed for ornamentals & pots' },
  { id: 'au-powerfeed', name: 'PowerFeed All Purpose Organic Liquid', region: 'au', npk: '14-1.4-9', type: 'liquid', roleId: 'agrothrive', shortNote: 'Fish & liquid compost blend for veggies, citrus & gardens' },
];

export const PRESET_BY_ID: Record<string, GlobalFertilizerPreset> = Object.fromEntries(
  GLOBAL_FERTILIZER_PRESETS.map(p => [p.id, p]),
);

export const ROLE_BY_ID: Record<CanonicalFertRoleId, Fertilizer> = Object.fromEntries(
  FERTILIZERS.map(f => [f.id, f]),
) as Record<CanonicalFertRoleId, Fertilizer>;

/**
 * Maps any catalog canonical fertilizer string (e.g. "Schultz (10-15-10)", "Bone meal")
 * to its CanonicalFertRoleId.
 */
export function canonicalNameToRoleId(name?: string | null): CanonicalFertRoleId | null {
  if (!name) return null;
  const lower = name.trim().toLowerCase();
  if (!lower) return null;
  if (lower.includes('schultz')) return 'schultz';
  if (lower.includes('espoma indoor') || lower.includes('indoor!')) return 'espoma-indoor';
  if (lower.includes('agrothrive')) return 'agrothrive';
  if (lower.includes('garden-tone') || lower.includes('garden tone')) return 'espoma-garden-tone';
  if (lower.includes('bone meal')) return 'bone-meal';
  if (lower.includes('blood meal')) return 'blood-meal';
  if (lower.includes('epsom')) return 'epsom-salt';
  return null;
}
