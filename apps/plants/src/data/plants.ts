export type PlantGroup = 'indoor' | 'outdoor-garden' | 'outdoor-potted';
export type EnvironmentSuitability = 'ideal' | 'possible' | 'not-recommended';

export interface PlantVariantCare {
  suitability: EnvironmentSuitability;
  lightRequirements: string;
  /** Standard top-watering frequency [min, max] days */
  waterFreqDays?: [number, number];
  /** Primary fertilizer frequency [min, max] days */
  fertFreqDays: [number, number];
  /** Which fertilizer from inventory to use */
  fertRecommendation: string;
  fertFreqDays2?: [number, number];
  fertRecommendation2?: string;
  altFertilizers?: string[];
  /** Self-watering pot compatibility (for indoor & outdoor-potted) */
  selfWatering?: 'ideal' | 'caution' | 'never';
  /** Water reservoir refill frequency when potted in a self-watering pot [min, max] days */
  selfWaterFreqDays?: [number, number];
  /** Practical guidance or precautions for self-watering pots */
  selfWateringNote?: string;
  /** Required soil mix composition */
  soilType?: string;
  /** Guidance on decorative pebbles / top dressing */
  pebbleRule?: string;
  /** Flag potentially problematic items or unsuitable environment warnings */
  warning?: string;
  /** Special care notes */
  notes: string[];
}

export type PlantVariantsMap = Partial<Record<PlantGroup, PlantVariantCare>>;

export interface PlantDef {
  id: string;
  name: string;
  nickname?: string;
  scientificName?: string;
  emoji: string;
  imageUrl?: string;
  comingSoon?: boolean;
  group: PlantGroup;
  /** Environment suitability for the active variant */
  suitability?: EnvironmentSuitability;
  /** Care profiles for all 3 growing environments (indoor, outdoor-potted, outdoor-garden) */
  variants?: PlantVariantsMap;
  /** Watering frequency [min, max] days */
  waterFreqDays?: [number, number];
  /** All plants — [min, max] days between fertilizing */
  fertFreqDays: [number, number];
  fertFreqDays2?: [number, number];
  fertRecommendation2?: string;
  altFertilizers?: string[];
  /** Which fertilizer(s) from inventory to use */
  fertRecommendation: string;
  /** Special care notes */
  notes: string[];
  bestTimeToPlantSeed?: string;
  bestTimeToTransplant?: string;
  seedToFruitTime?: string;
  bloomingSeason?: string;
  fruitingSeason?: string;
  lightRequirements?: string;
  /** Flag potentially problematic items */
  warning?: string;
  /** Self-watering pot compatibility (for indoor & outdoor-potted plants) */
  selfWatering?: 'ideal' | 'caution' | 'never';
  /** Water reservoir refill frequency when potted in a self-watering pot [min, max] days */
  selfWaterFreqDays?: [number, number];
  /** Practical guidance or precautions for self-watering pots */
  selfWateringNote?: string;
  /** Required soil mix composition */
  soilType?: string;
  /** Guidance on decorative pebbles / top dressing */
  pebbleRule?: string;
}

export const PLANT_GROUPS: { key: PlantGroup; label: string; emoji: string }[] = [
  { key: 'indoor', label: 'Indoor', emoji: '🏠' },
  { key: 'outdoor-garden', label: 'Garden', emoji: '🥕' },
  { key: 'outdoor-potted', label: 'Potted', emoji: '🪴' },
];

export function resolvePlantVariant<T extends PlantDef>(plant: T, effectiveGroup: PlantGroup): T {
  const variant = plant.variants?.[effectiveGroup];
  if (!variant) {
    return {
      ...plant,
      suitability: plant.suitability || 'ideal',
    };
  }

  return {
    ...plant,
    suitability: variant.suitability || 'ideal',
    lightRequirements: variant.lightRequirements,
    waterFreqDays: variant.waterFreqDays,
    fertFreqDays: variant.fertFreqDays || plant.fertFreqDays,
    fertRecommendation: variant.fertRecommendation || plant.fertRecommendation,
    fertFreqDays2: variant.fertFreqDays2,
    fertRecommendation2: variant.fertRecommendation2,
    altFertilizers: variant.altFertilizers,
    selfWatering: variant.selfWatering,
    selfWaterFreqDays: variant.selfWaterFreqDays,
    selfWateringNote: variant.selfWateringNote,
    soilType: variant.soilType,
    pebbleRule: variant.pebbleRule,
    warning: variant.warning,
    notes: Array.isArray(variant.notes) ? variant.notes : plant.notes,
  };
}
