const VALID_GROUPS = new Set(['indoor', 'outdoor-potted', 'outdoor-garden']);
const VALID_SUITABILITY = new Set(['ideal', 'possible', 'not-recommended']);

const VARIANT_CARE_FIELDS = [
    'suitability',
    'lightRequirements',
    'waterFreqDays',
    'fertFreqDays',
    'fertRecommendation',
    'fertFreqDays2',
    'fertRecommendation2',
    'altFertilizers',
    'selfWatering',
    'selfWaterFreqDays',
    'selfWateringNote',
    'soilType',
    'pebbleRule',
    'warning',
    'notes',
];

/**
 * Resolves environment-specific care fields from `catalogItem.variants[effectiveGroup]`
 * onto a copy of `catalogItem`, preserving `variants` and shared species metadata.
 * Falls back cleanly to top-level fields if `variants` is absent (backwards compatibility).
 */
function resolvePlantVariant(catalogItem, effectiveGroup) {
    if (!catalogItem || typeof catalogItem !== 'object') return catalogItem;

    const targetGroup = VALID_GROUPS.has(effectiveGroup)
        ? effectiveGroup
        : (VALID_GROUPS.has(catalogItem.group) ? catalogItem.group : 'indoor');

    const variant = catalogItem.variants && catalogItem.variants[targetGroup];
    if (!variant || typeof variant !== 'object') {
        return {
            ...catalogItem,
            suitability: catalogItem.suitability || 'ideal',
        };
    }

    const resolved = { ...catalogItem };

    // Remove previous/default variant-scoped fields so stale warnings or secondary fertilizers
    // from another environment never bleed into the active variant.
    for (const field of VARIANT_CARE_FIELDS) {
        delete resolved[field];
    }

    for (const field of VARIANT_CARE_FIELDS) {
        if (variant[field] !== undefined) {
            resolved[field] = variant[field];
        }
    }

    if (!resolved.fertFreqDays && catalogItem.fertFreqDays) {
        resolved.fertFreqDays = catalogItem.fertFreqDays;
    }
    if (!resolved.fertRecommendation && catalogItem.fertRecommendation) {
        resolved.fertRecommendation = catalogItem.fertRecommendation;
    }
    if (!Array.isArray(resolved.notes)) {
        resolved.notes = Array.isArray(catalogItem.notes) ? catalogItem.notes : [];
    }
    if (!VALID_SUITABILITY.has(resolved.suitability)) {
        resolved.suitability = 'ideal';
    }

    return resolved;
}

module.exports = {
    VALID_GROUPS,
    VALID_SUITABILITY,
    VARIANT_CARE_FIELDS,
    resolvePlantVariant,
};
