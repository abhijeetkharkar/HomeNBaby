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

const CANONICAL_FERTILIZERS = new Set([
    'Schultz (10-15-10)',
    'Espoma Indoor! Liquid Plant Food',
    'AgroThrive General',
    'Espoma Garden-tone',
    'Bone meal',
    'Blood meal',
    'Epsom salt',
]);

const REQUIRED_VARIANTS = ['indoor', 'outdoor-potted', 'outdoor-garden'];
const VALID_SELF_WATERING = new Set(['ideal', 'caution', 'never']);

function validateCatalogPlant(plant) {
    const errors = [];
    if (!plant || typeof plant !== 'object') {
        return ['Plant payload must be an object.'];
    }
    const id = String(plant.id || plant.plantId || '').trim();
    if (!id || !/^[a-z0-9-]+$/.test(id)) {
        errors.push('"id" must be a lowercase kebab-case slug.');
    }
    if (!plant.name || /[()]/.test(plant.name)) {
        errors.push('"name" must be a clean common name without parentheses.');
    }
    if (!plant.scientificName || !String(plant.scientificName).trim()) {
        errors.push('"scientificName" is required.');
    }
    if (!plant.emoji) {
        errors.push('"emoji" is required.');
    }
    if (!VALID_GROUPS.has(plant.group)) {
        errors.push('"group" must be indoor, outdoor-potted, or outdoor-garden.');
    }

    if (!plant.variants || typeof plant.variants !== 'object') {
        errors.push('"variants" object with indoor, outdoor-potted, and outdoor-garden is required.');
        return errors;
    }

    let hasIdeal = false;
    for (const envKey of REQUIRED_VARIANTS) {
        const v = plant.variants[envKey];
        if (!v || typeof v !== 'object') {
            errors.push(`Missing required variant "${envKey}".`);
            continue;
        }
        if (!VALID_SUITABILITY.has(v.suitability)) {
            errors.push(`${envKey}: "suitability" must be ideal, possible, or not-recommended.`);
        }
        if (v.suitability === 'ideal') hasIdeal = true;
        if (v.suitability === 'not-recommended' && (!v.warning || String(v.warning).trim().length < 15)) {
            errors.push(`${envKey}: "warning" (at least 15 chars) is required when suitability is not-recommended.`);
        }
        if (!v.lightRequirements) errors.push(`${envKey}: "lightRequirements" is required.`);
        if (!Array.isArray(v.waterFreqDays) || v.waterFreqDays.length !== 2 || v.waterFreqDays[0] > v.waterFreqDays[1]) {
            errors.push(`${envKey}: "waterFreqDays" must be a valid [min, max] number tuple.`);
        }
        if (!Array.isArray(v.fertFreqDays) || v.fertFreqDays.length !== 2 || v.fertFreqDays[0] > v.fertFreqDays[1]) {
            errors.push(`${envKey}: "fertFreqDays" must be a valid [min, max] number tuple.`);
        }
        if (!CANONICAL_FERTILIZERS.has(v.fertRecommendation)) {
            errors.push(`${envKey}: "fertRecommendation" must be a canonical fertilizer name.`);
        }
        if (v.fertRecommendation2 && !CANONICAL_FERTILIZERS.has(v.fertRecommendation2)) {
            errors.push(`${envKey}: "fertRecommendation2" must be a canonical fertilizer name.`);
        }
        if (Array.isArray(v.altFertilizers)) {
            for (const alt of v.altFertilizers) {
                if (!CANONICAL_FERTILIZERS.has(alt)) {
                    errors.push(`${envKey}: altFertilizer "${alt}" is not a canonical fertilizer.`);
                }
            }
        }
        if (!v.soilType) errors.push(`${envKey}: "soilType" is required.`);
        if (!Array.isArray(v.notes) || v.notes.length < 2) {
            errors.push(`${envKey}: "notes" must contain at least 2 care tips.`);
        }
        if (v.warning && Array.isArray(v.notes)) {
            const wt = String(v.warning).trim().toLowerCase();
            if (wt && v.notes.some(n => String(n || '').toLowerCase().includes(wt))) {
                errors.push(`${envKey}: "notes" should not repeat "warning" verbatim.`);
            }
        }
        if (envKey === 'indoor' || envKey === 'outdoor-potted') {
            if (!VALID_SELF_WATERING.has(v.selfWatering)) {
                errors.push(`${envKey}: "selfWatering" must be ideal, caution, or never.`);
            }
            if (
                (v.selfWatering === 'ideal' || v.selfWatering === 'caution') &&
                (!Array.isArray(v.selfWaterFreqDays) || v.selfWaterFreqDays.length !== 2)
            ) {
                errors.push(`${envKey}: "selfWaterFreqDays" is required when selfWatering is "${v.selfWatering}".`);
            }
            if (!v.selfWateringNote) errors.push(`${envKey}: "selfWateringNote" is required.`);
            if (!v.pebbleRule || String(v.pebbleRule).trim().split(/\s+/).length <= 3) {
                errors.push(`${envKey}: "pebbleRule" must be a descriptive guidance sentence.`);
            }
        }
    }

    if (!hasIdeal) {
        errors.push('At least one variant must have suitability "ideal".');
    }
    if (VALID_GROUPS.has(plant.group) && plant.variants[plant.group]?.suitability === 'not-recommended') {
        errors.push(`Default group "${plant.group}" cannot have suitability "not-recommended".`);
    }

    const vIn = plant.variants.indoor;
    const vPot = plant.variants['outdoor-potted'];
    const vBed = plant.variants['outdoor-garden'];
    if (vIn && vPot && vBed) {
        if (vIn.lightRequirements !== vPot.lightRequirements || vIn.lightRequirements !== vBed.lightRequirements) {
            errors.push('"lightRequirements" must be identical across all 3 variants.');
        }
        if (
            Array.isArray(vIn.waterFreqDays) &&
            Array.isArray(vPot.waterFreqDays) &&
            (vIn.waterFreqDays[0] < vPot.waterFreqDays[0] || vIn.waterFreqDays[1] < vPot.waterFreqDays[1])
        ) {
            errors.push('Indoor waterFreqDays should not be faster than outdoor-potted.');
        }
        if (
            Array.isArray(vBed.waterFreqDays) &&
            Array.isArray(vPot.waterFreqDays) &&
            (vBed.waterFreqDays[0] < vPot.waterFreqDays[0] || vBed.waterFreqDays[1] < vPot.waterFreqDays[1])
        ) {
            errors.push('Outdoor-garden waterFreqDays should not be faster than outdoor-potted.');
        }
        if (vIn.selfWatering && vPot.selfWatering && vIn.selfWatering !== vPot.selfWatering) {
            errors.push('"selfWatering" must match between indoor and outdoor-potted.');
        }
    }

    return errors;
}

module.exports = {
    VALID_GROUPS,
    VALID_SUITABILITY,
    VARIANT_CARE_FIELDS,
    CANONICAL_FERTILIZERS,
    resolvePlantVariant,
    validateCatalogPlant,
};
