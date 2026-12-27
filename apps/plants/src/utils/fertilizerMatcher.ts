import {
  FERTILIZERS,
  PRESET_BY_ID,
  ROLE_BY_ID,
  canonicalNameToRoleId,
  type CanonicalFertRoleId,
  type CustomFertilizer,
} from '../data/fertilizers';
import type { PlantDef } from '../data/plants';

export interface OwnedCabinetProduct {
  id: string;
  name: string;
  npk?: string;
  roleId: CanonicalFertRoleId;
  isCustom: boolean;
}

export interface OwnedFertilizerOption {
  id: string;
  name: string;
  roleId: CanonicalFertRoleId;
  matchQuality: 'primary' | 'alt';
  isCustom: boolean;
}

export type PrimarySlotStatus = 'unconfigured' | 'owned-primary' | 'owned-alt' | 'missing';
export type SecondarySlotStatus = 'unconfigured' | 'owned-primary' | 'missing';

export interface PrimarySlotMatch {
  status: PrimarySlotStatus;
  idealCanonicalName: string;
  idealRoleId: CanonicalFertRoleId | null;
  activeDisplayName: string;
  applicableOwned: OwnedFertilizerOption[];
  isUserSelected: boolean;
}

export interface SecondarySlotMatch {
  enabled: boolean;
  status: SecondarySlotStatus;
  idealCanonicalName: string;
  idealRoleId: CanonicalFertRoleId | null;
  activeDisplayName: string;
  applicableOwned: OwnedFertilizerOption[];
  isUserSelected: boolean;
}

export interface PlantFertMatch {
  configured: boolean;
  primary: PrimarySlotMatch;
  secondary?: SecondarySlotMatch;
  isFullyCovered: boolean;
}

export interface ShoppingSuggestion {
  roleId: CanonicalFertRoleId;
  roleLabel: string;
  canonicalName: string;
  newlyCoveredSlots: number;
  cumulativeCoveragePct: number;
  samplePlantNames: string[];
}

export function buildOwnedCabinetProducts(
  cabinetIds: string[] = [],
  customFertilizers: CustomFertilizer[] = [],
): OwnedCabinetProduct[] {
  const products: OwnedCabinetProduct[] = [];
  const seen = new Set<string>();

  for (const id of cabinetIds) {
    const preset = PRESET_BY_ID[id];
    if (preset && !seen.has(preset.id)) {
      seen.add(preset.id);
      products.push({
        id: preset.id,
        name: preset.name,
        npk: preset.npk,
        roleId: preset.roleId,
        isCustom: false,
      });
    }
  }

  for (const custom of customFertilizers) {
    if (!custom?.name || !custom.mappedToId || seen.has(custom.id)) continue;
    seen.add(custom.id);
    products.push({
      id: custom.id,
      name: custom.name,
      npk: custom.npk,
      roleId: custom.mappedToId,
      isCustom: true,
    });
  }

  return products;
}

export function resolvePlantFertilizerMatch(
  activePlant: PlantDef,
  cabinetIds: string[] = [],
  customFertilizers: CustomFertilizer[] = [],
  preferredFertilizer?: string,
  preferredFertilizer2?: string,
  trackFertilizer2?: boolean,
): PlantFertMatch {
  const ownedProducts = buildOwnedCabinetProducts(cabinetIds, customFertilizers);
  const configured = ownedProducts.length > 0;

  const idealRoleId = canonicalNameToRoleId(activePlant.fertRecommendation);
  const altRoleIds = new Set<CanonicalFertRoleId>();
  for (const alt of activePlant.altFertilizers || []) {
    const r = canonicalNameToRoleId(alt);
    if (r && r !== idealRoleId) altRoleIds.add(r);
  }

  // Collect ALL owned products that satisfy primary OR alt roles (for A OR B radio selector)
  const applicableOwned: OwnedFertilizerOption[] = [];
  if (configured) {
    for (const prod of ownedProducts) {
      if (idealRoleId && prod.roleId === idealRoleId) {
        applicableOwned.push({
          id: prod.id,
          name: prod.name,
          roleId: prod.roleId,
          matchQuality: 'primary',
          isCustom: prod.isCustom,
        });
      }
    }
    for (const prod of ownedProducts) {
      if (altRoleIds.has(prod.roleId)) {
        applicableOwned.push({
          id: prod.id,
          name: prod.name,
          roleId: prod.roleId,
          matchQuality: 'alt',
          isCustom: prod.isCustom,
        });
      }
    }
  }

  let primaryStatus: PrimarySlotStatus = 'unconfigured';
  let activeDisplayName = activePlant.fertRecommendation;
  let isUserSelected = false;

  if (configured) {
    const userPicked = preferredFertilizer
      ? applicableOwned.find(o => o.name === preferredFertilizer || o.id === preferredFertilizer)
      : undefined;

    if (userPicked) {
      activeDisplayName = userPicked.name;
      primaryStatus = userPicked.matchQuality === 'primary' ? 'owned-primary' : 'owned-alt';
      isUserSelected = true;
    } else if (applicableOwned.length > 0) {
      const best = applicableOwned[0]; // primaries are pushed first
      activeDisplayName = best.name;
      primaryStatus = best.matchQuality === 'primary' ? 'owned-primary' : 'owned-alt';
    } else {
      activeDisplayName = activePlant.fertRecommendation;
      primaryStatus = 'missing';
    }
  }

  const primary: PrimarySlotMatch = {
    status: primaryStatus,
    idealCanonicalName: activePlant.fertRecommendation,
    idealRoleId,
    activeDisplayName,
    applicableOwned,
    isUserSelected,
  };

  // Secondary slot (A AND B)
  let secondary: SecondarySlotMatch | undefined;
  if (activePlant.fertFreqDays2 && activePlant.fertRecommendation2) {
    const enabled = trackFertilizer2 !== false;
    const secRoleId = canonicalNameToRoleId(activePlant.fertRecommendation2);
    const secOwned: OwnedFertilizerOption[] = [];
    if (configured && secRoleId) {
      for (const prod of ownedProducts) {
        if (prod.roleId === secRoleId) {
          secOwned.push({
            id: prod.id,
            name: prod.name,
            roleId: prod.roleId,
            matchQuality: 'primary',
            isCustom: prod.isCustom,
          });
        }
      }
    }

    let secStatus: SecondarySlotStatus = 'unconfigured';
    let secActiveName = activePlant.fertRecommendation2;
    let secUserSelected = false;

    if (configured) {
      const userPicked2 = preferredFertilizer2
        ? secOwned.find(o => o.name === preferredFertilizer2 || o.id === preferredFertilizer2)
        : undefined;
      if (userPicked2) {
        secActiveName = userPicked2.name;
        secStatus = 'owned-primary';
        secUserSelected = true;
      } else if (secOwned.length > 0) {
        secActiveName = secOwned[0].name;
        secStatus = 'owned-primary';
      } else {
        secActiveName = activePlant.fertRecommendation2;
        secStatus = 'missing';
      }
    }

    secondary = {
      enabled,
      status: secStatus,
      idealCanonicalName: activePlant.fertRecommendation2,
      idealRoleId: secRoleId,
      activeDisplayName: secActiveName,
      applicableOwned: secOwned,
      isUserSelected: secUserSelected,
    };
  }

  const primaryCovered = primary.status === 'owned-primary' || primary.status === 'owned-alt';
  const secondaryCovered =
    !secondary || !secondary.enabled || secondary.status === 'owned-primary';

  return {
    configured,
    primary,
    secondary,
    isFullyCovered: configured ? primaryCovered && secondaryCovered : false,
  };
}

export interface CoveragePlantInput {
  plant: PlantDef;
  preferredFertilizer?: string;
  preferredFertilizer2?: string;
  trackFertilizer2?: boolean;
}

export function computeHomeCoverage(
  activePlants: CoveragePlantInput[],
  cabinetIds: string[] = [],
  customFertilizers: CustomFertilizer[] = [],
): { coveredCount: number; totalCount: number; coveragePct: number } {
  const totalCount = activePlants.length;
  if (totalCount === 0) return { coveredCount: 0, totalCount: 0, coveragePct: 100 };

  let coveredCount = 0;
  for (const item of activePlants) {
    const match = resolvePlantFertilizerMatch(
      item.plant,
      cabinetIds,
      customFertilizers,
      item.preferredFertilizer,
      item.preferredFertilizer2,
      item.trackFertilizer2,
    );
    if (match.isFullyCovered) coveredCount++;
  }

  return {
    coveredCount,
    totalCount,
    coveragePct: Math.round((coveredCount / totalCount) * 100),
  };
}

/**
 * Greedy Set-Cover algorithm over uncovered feeding slots of active home plants.
 * Recommends the minimum number of missing canonical fertilizer roles to reach 100% coverage.
 */
export function computeShoppingSuggestions(
  activePlants: CoveragePlantInput[],
  cabinetIds: string[] = [],
  customFertilizers: CustomFertilizer[] = [],
): ShoppingSuggestion[] {
  if (activePlants.length === 0) return [];

  const ownedProducts = buildOwnedCabinetProducts(cabinetIds, customFertilizers);
  const ownedRoles = new Set<CanonicalFertRoleId>(ownedProducts.map(p => p.roleId));

  interface UncoveredSlot {
    key: string;
    plantLabel: string;
    primaryRole: CanonicalFertRoleId;
    satisfies: Set<CanonicalFertRoleId>;
  }

  let remaining: UncoveredSlot[] = [];

  for (const item of activePlants) {
    const p = item.plant;
    const label = p.nickname ? `${p.nickname} (${p.name})` : p.name;
    const priRole = canonicalNameToRoleId(p.fertRecommendation);
    if (priRole) {
      const satisfies = new Set<CanonicalFertRoleId>([priRole]);
      for (const alt of p.altFertilizers || []) {
        const altRole = canonicalNameToRoleId(alt);
        if (altRole) satisfies.add(altRole);
      }
      const alreadyCovered = Array.from(satisfies).some(r => ownedRoles.has(r));
      if (!alreadyCovered) {
        remaining.push({
          key: `${p.id}__p`,
          plantLabel: label,
          primaryRole: priRole,
          satisfies,
        });
      }
    }

    if (p.fertFreqDays2 && p.fertRecommendation2 && item.trackFertilizer2 !== false) {
      const secRole = canonicalNameToRoleId(p.fertRecommendation2);
      if (secRole && !ownedRoles.has(secRole)) {
        remaining.push({
          key: `${p.id}__s`,
          plantLabel: `${label} (2nd)`,
          primaryRole: secRole,
          satisfies: new Set<CanonicalFertRoleId>([secRole]),
        });
      }
    }
  }

  const totalPlants = activePlants.length;
  const simulatedOwnedRoles = new Set<CanonicalFertRoleId>(ownedRoles);
  const candidateRoles = FERTILIZERS.map(f => f.id).filter(id => !ownedRoles.has(id));
  const suggestions: ShoppingSuggestion[] = [];

  while (remaining.length > 0) {
    let bestRole: CanonicalFertRoleId | null = null;
    let bestHits: UncoveredSlot[] = [];
    let bestPrimaryHits = 0;

    for (const roleId of candidateRoles) {
      if (simulatedOwnedRoles.has(roleId)) continue;
      const hits = remaining.filter(s => s.satisfies.has(roleId));
      const priHits = hits.filter(s => s.primaryRole === roleId).length;
      if (
        hits.length > bestHits.length ||
        (hits.length === bestHits.length && priHits > bestPrimaryHits)
      ) {
        bestRole = roleId;
        bestHits = hits;
        bestPrimaryHits = priHits;
      }
    }

    if (!bestRole || bestHits.length === 0) break;

    simulatedOwnedRoles.add(bestRole);
    const hitKeys = new Set(bestHits.map(h => h.key));
    remaining = remaining.filter(s => !hitKeys.has(s.key));

    // Calculate cumulative plant coverage after adding this role
    let coveredAfter = 0;
    for (const item of activePlants) {
      const p = item.plant;
      const priRole = canonicalNameToRoleId(p.fertRecommendation);
      const priSatisfied =
        !priRole ||
        simulatedOwnedRoles.has(priRole) ||
        (p.altFertilizers || []).some(a => {
          const r = canonicalNameToRoleId(a);
          return r ? simulatedOwnedRoles.has(r) : false;
        });
      const secRole =
        p.fertFreqDays2 && p.fertRecommendation2 && item.trackFertilizer2 !== false
          ? canonicalNameToRoleId(p.fertRecommendation2)
          : null;
      const secSatisfied = !secRole || simulatedOwnedRoles.has(secRole);
      if (priSatisfied && secSatisfied) coveredAfter++;
    }

    const roleMeta = ROLE_BY_ID[bestRole];
    const uniqueNames = Array.from(new Set(bestHits.map(h => h.plantLabel)));

    suggestions.push({
      roleId: bestRole,
      roleLabel: roleMeta.roleLabel,
      canonicalName: roleMeta.canonicalName,
      newlyCoveredSlots: bestHits.length,
      cumulativeCoveragePct: Math.round((coveredAfter / totalPlants) * 100),
      samplePlantNames: uniqueNames,
    });
  }

  return suggestions;
}
