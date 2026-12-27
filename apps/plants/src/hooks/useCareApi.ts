import { useState, useEffect, useCallback, useMemo } from 'react';
import { useAuth } from '../context/AuthContext';
import { resolvePlantVariant, type PlantDef, type PlantGroup } from '../data/plants';

export interface CareLog {
  plantId: string;
  timestamp: string;
  logId: string;
  type: 'water' | 'fertilize' | 'fertilize-2';
  fertilizer?: string;
  notes?: string;
  loggedBy?: string;
}

export interface HomePlantDef extends PlantDef {
  homePlantId: string;
  catalogId: string;
  nickname?: string;
  displayName?: string;
  potType?: 'self-watering' | 'standard';
  trackWatering?: boolean;
  groupOverride?: PlantGroup;
  preferredFertilizer?: string;
  preferredFertilizer2?: string;
  trackFertilizer2?: boolean;
  deleted?: boolean;
}

const PLANTS_API_BASE =
  import.meta.env.VITE_PLANTS_API_URL || 'https://plantsapi.abhijeetkharkar.com';

export function useCareApi(activeHomeId: string | null) {
  const { getIdToken } = useAuth();
  const [latestLogs, setLatestLogs] = useState<Record<string, CareLog>>({});
  const [loading, setLoading] = useState(true);

  const fetchLatest = useCallback(async () => {
    if (!activeHomeId) {
      setLatestLogs({});
      setLoading(false);
      return;
    }

    setLoading(true);
    try {
      const token = await getIdToken();
      if (!token) {
        setLatestLogs({});
        return;
      }
      const res = await fetch(`${PLANTS_API_BASE}/plants/v2/logs`, {
        headers: {
          Authorization: `Bearer ${token}`,
          'X-Home-Id': activeHomeId,
        },
      });
      if (res.ok) {
        const items: CareLog[] = await res.json();
        const map: Record<string, CareLog> = {};
        for (const item of items) {
          const key = `${item.plantId}__${item.type}`;
          if (!map[key] || item.timestamp > map[key].timestamp) {
            map[key] = item;
          }
        }
        setLatestLogs(map);
      }
    } catch (e) {
      console.error('Failed to fetch care logs', e);
    } finally {
      setLoading(false);
    }
  }, [activeHomeId, getIdToken]);

  useEffect(() => {
    fetchLatest();
  }, [fetchLatest]);

  const logCare = useCallback(
    async (
      plantId: string,
      type: 'water' | 'fertilize' | 'fertilize-2',
      fertilizer?: string,
      notes?: string,
      customTimestamp?: string,
    ) => {
      if (!activeHomeId) return;
      const token = await getIdToken();
      if (!token) return;

      const timestamp = customTimestamp || new Date().toISOString();
      const optimistic: CareLog = {
        plantId,
        timestamp,
        logId: crypto.randomUUID(),
        type,
        ...(fertilizer ? { fertilizer } : {}),
        ...(notes ? { notes } : {}),
      };

      // Optimistic update so consecutive logCare calls (e.g. liquid fert + auto-water) both appear immediately
      setLatestLogs(prev => {
        const key = `${plantId}__${type}`;
        const existing = prev[key];
        if (!existing || timestamp >= existing.timestamp) {
          return { ...prev, [key]: optimistic };
        }
        return prev;
      });

      await fetch(`${PLANTS_API_BASE}/plants/v2/logs`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
          'X-Home-Id': activeHomeId,
        },
        body: JSON.stringify({ plantId, type, fertilizer, notes, timestamp }),
      });

      await fetchLatest();
    },
    [activeHomeId, getIdToken, fetchLatest],
  );

  const deleteLog = useCallback(
    async (plantId: string, timestamp: string, type?: string) => {
      if (!activeHomeId) return;
      const token = await getIdToken();
      if (!token) return;

      const path = type
        ? `${PLANTS_API_BASE}/plants/v2/logs/${encodeURIComponent(plantId)}/${encodeURIComponent(timestamp)}/${encodeURIComponent(type)}`
        : `${PLANTS_API_BASE}/plants/v2/logs/${encodeURIComponent(plantId)}/${encodeURIComponent(timestamp)}`;

      await fetch(path, {
        method: 'DELETE',
        headers: {
          Authorization: `Bearer ${token}`,
          'X-Home-Id': activeHomeId,
        },
      });
      await fetchLatest();
    },
    [activeHomeId, getIdToken, fetchLatest],
  );

  const getLatest = useCallback(
    (plantId: string, type: 'water' | 'fertilize') => {
      return latestLogs[`${plantId}__${type}`] || null;
    },
    [latestLogs],
  );

  return { latestLogs, loading, logCare, deleteLog, getLatest, refresh: fetchLatest };
}

export interface PlantSettings {
  potTypeOverrides: Record<string, 'self-watering' | 'standard'>;
  deletedPlantIds: string[];
  permanentlyDeletedIds: string[];
  trackWateringOverrides: Record<string, boolean>;
  groupOverrides?: Record<string, PlantGroup>;
  preferredFertilizerOverrides: Record<string, string>;
  preferredFertilizer2Overrides: Record<string, string>;
  trackFertilizer2Overrides: Record<string, boolean>;
}

export function usePlantSettings(activeHomeId: string | null) {
  const { getIdToken } = useAuth();
  const [homePlants, setHomePlants] = useState<HomePlantDef[]>([]);
  const [plantsLoading, setPlantsLoading] = useState(true);

  const fetchHomePlants = useCallback(async () => {
    if (!activeHomeId) {
      setHomePlants([]);
      setPlantsLoading(false);
      return;
    }

    setPlantsLoading(true);
    try {
      const token = await getIdToken();
      if (!token) {
        setHomePlants([]);
        return;
      }
      const res = await fetch(`${PLANTS_API_BASE}/plants/my-plants`, {
        headers: {
          Authorization: `Bearer ${token}`,
          'X-Home-Id': activeHomeId,
        },
      });
      if (res.ok) {
        const data: { homeId: string; plants: HomePlantDef[] } = await res.json();
        setHomePlants(data.plants || []);
      }
    } catch (e) {
      console.error('Failed to fetch home plants', e);
    } finally {
      setPlantsLoading(false);
    }
  }, [activeHomeId, getIdToken]);

  useEffect(() => {
    fetchHomePlants();
  }, [fetchHomePlants]);

  const settings = useMemo<PlantSettings>(() => {
    const potTypeOverrides: Record<string, 'self-watering' | 'standard'> = {};
    const deletedPlantIds: string[] = [];
    const trackWateringOverrides: Record<string, boolean> = {};
    const groupOverrides: Record<string, PlantGroup> = {};
    const preferredFertilizerOverrides: Record<string, string> = {};
    const preferredFertilizer2Overrides: Record<string, string> = {};
    const trackFertilizer2Overrides: Record<string, boolean> = {};

    for (const p of homePlants) {
      if (p.potType) potTypeOverrides[p.id] = p.potType;
      if (p.deleted) deletedPlantIds.push(p.id);
      if (typeof p.trackWatering === 'boolean') trackWateringOverrides[p.id] = p.trackWatering;
      if (p.groupOverride) groupOverrides[p.id] = p.groupOverride;
      if (p.preferredFertilizer) preferredFertilizerOverrides[p.id] = p.preferredFertilizer;
      if (p.preferredFertilizer2) preferredFertilizer2Overrides[p.id] = p.preferredFertilizer2;
      if (typeof p.trackFertilizer2 === 'boolean') trackFertilizer2Overrides[p.id] = p.trackFertilizer2;
    }

    return {
      potTypeOverrides,
      deletedPlantIds,
      permanentlyDeletedIds: [],
      trackWateringOverrides,
      groupOverrides,
      preferredFertilizerOverrides,
      preferredFertilizer2Overrides,
      trackFertilizer2Overrides,
    };
  }, [homePlants]);

  const patchHomePlant = useCallback(
    async (
      plantId: string,
      patch: Partial<
        Pick<
          HomePlantDef,
          | 'potType'
          | 'trackWatering'
          | 'groupOverride'
          | 'deleted'
          | 'nickname'
          | 'preferredFertilizer'
          | 'preferredFertilizer2'
          | 'trackFertilizer2'
        >
      >,
    ) => {
      if (!activeHomeId) return;
      setHomePlants(prev =>
        prev.map(p => {
          if (p.id !== plantId) return p;
          const updated = { ...p, ...patch };
          return patch.groupOverride ? resolvePlantVariant(updated, patch.groupOverride) : updated;
        }),
      );
      try {
        const token = await getIdToken();
        if (!token) return;
        const res = await fetch(`${PLANTS_API_BASE}/plants/my-plants/${encodeURIComponent(plantId)}`, {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
            'X-Home-Id': activeHomeId,
          },
          body: JSON.stringify(patch),
        });
        if (res.ok) {
          const data: { plant?: HomePlantDef } = await res.json();
          if (data.plant) {
            setHomePlants(prev => prev.map(p => (p.id === plantId ? data.plant! : p)));
          }
        }
      } catch (e) {
        console.error('Failed to update plant in home', e);
      }
    },
    [activeHomeId, getIdToken],
  );

  const setPotType = useCallback(
    (plantId: string, potType: 'self-watering' | 'standard') => {
      patchHomePlant(plantId, { potType });
    },
    [patchHomePlant],
  );

  const softDeletePlant = useCallback(
    (plantId: string) => {
      patchHomePlant(plantId, { deleted: true });
    },
    [patchHomePlant],
  );

  const restorePlant = useCallback(
    (plantId: string) => {
      patchHomePlant(plantId, { deleted: false });
    },
    [patchHomePlant],
  );

  const permanentlyDeletePlant = useCallback(
    async (plantId: string) => {
      if (!activeHomeId) return;
      setHomePlants(prev => prev.filter(p => p.id !== plantId));
      try {
        const token = await getIdToken();
        if (!token) return;
        await fetch(`${PLANTS_API_BASE}/plants/my-plants/${encodeURIComponent(plantId)}`, {
          method: 'DELETE',
          headers: {
            Authorization: `Bearer ${token}`,
            'X-Home-Id': activeHomeId,
          },
        });
      } catch (e) {
        console.error('Failed to permanently delete plant from home', e);
      }
    },
    [activeHomeId, getIdToken],
  );

  const setTrackWatering = useCallback(
    (plantId: string, track: boolean) => {
      patchHomePlant(plantId, { trackWatering: track });
    },
    [patchHomePlant],
  );

  const setPlantGroup = useCallback(
    (plantId: string, group: PlantGroup) => {
      patchHomePlant(plantId, { groupOverride: group });
    },
    [patchHomePlant],
  );

  const setPlantNickname = useCallback(
    (plantId: string, nickname: string) => {
      patchHomePlant(plantId, { nickname: nickname.trim() });
    },
    [patchHomePlant],
  );

  const setPreferredFertilizer = useCallback(
    (plantId: string, preferredFertilizer: string) => {
      patchHomePlant(plantId, { preferredFertilizer: preferredFertilizer.trim() });
    },
    [patchHomePlant],
  );

  const setPreferredFertilizer2 = useCallback(
    (plantId: string, preferredFertilizer2: string) => {
      patchHomePlant(plantId, { preferredFertilizer2: preferredFertilizer2.trim() });
    },
    [patchHomePlant],
  );

  const setTrackFertilizer2 = useCallback(
    (plantId: string, trackFertilizer2: boolean) => {
      patchHomePlant(plantId, { trackFertilizer2 });
    },
    [patchHomePlant],
  );

  const addPlantsToHome = useCallback(
    async (
      items: Array<{
        catalogId: string;
        nickname?: string;
        potType?: 'self-watering' | 'standard';
        trackWatering?: boolean;
        groupOverride?: PlantGroup;
      }>,
    ) => {
      if (!activeHomeId || items.length === 0) return [];
      const token = await getIdToken();
      if (!token) throw new Error('Not authenticated');
      const res = await fetch(`${PLANTS_API_BASE}/plants/my-plants`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
          'X-Home-Id': activeHomeId,
        },
        body: JSON.stringify({ items }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to add plants to home');
      }
      await fetchHomePlants();
      return data.added || [];
    },
    [activeHomeId, getIdToken, fetchHomePlants],
  );

  const requestUnknownPlant = useCallback(
    async (req: {
      name: string;
      group: 'indoor' | 'outdoor-potted' | 'outdoor-garden';
      nickname?: string;
      potType?: 'self-watering' | 'standard';
    }) => {
      if (!activeHomeId) throw new Error('No active home selected');
      const token = await getIdToken();
      if (!token) throw new Error('Not authenticated');
      const res = await fetch(`${PLANTS_API_BASE}/plants/my-plants/request`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
          'X-Home-Id': activeHomeId,
        },
        body: JSON.stringify(req),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to request plant');
      }
      await fetchHomePlants();
      return data.plant as HomePlantDef;
    },
    [activeHomeId, getIdToken, fetchHomePlants],
  );

  return {
    homePlants,
    plantsLoading,
    settings,
    setPotType,
    setTrackWatering,
    setPlantGroup,
    setPlantNickname,
    setPreferredFertilizer,
    setPreferredFertilizer2,
    setTrackFertilizer2,
    softDeletePlant,
    restorePlant,
    permanentlyDeletePlant,
    addPlantsToHome,
    requestUnknownPlant,
    refreshSettings: fetchHomePlants,
  };
}

export interface CatalogPlantItem extends PlantDef {
  plantId: string;
}

export function useCatalogPlants() {
  const { user, getIdToken } = useAuth();
  const [catalog, setCatalog] = useState<CatalogPlantItem[]>([]);
  const [catalogLoading, setCatalogLoading] = useState(false);

  const fetchCatalog = useCallback(async () => {
    if (!user) return;
    setCatalogLoading(true);
    try {
      const token = await getIdToken();
      if (!token) return;
      const res = await fetch(`${PLANTS_API_BASE}/plants/catalog`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        const items: CatalogPlantItem[] = await res.json();
        setCatalog(
          items.map(item => ({
            ...item,
            id: item.plantId || item.id,
          })),
        );
      }
    } catch (e) {
      console.error('Failed to fetch plant catalog', e);
    } finally {
      setCatalogLoading(false);
    }
  }, [user, getIdToken]);

  useEffect(() => {
    fetchCatalog();
  }, [fetchCatalog]);

  return { catalog, catalogLoading, refreshCatalog: fetchCatalog };
}

// Given last care date and [min, max] frequency, compute urgency
export function computeUrgency(lastDate: string | null, freqDays: [number, number]): {
  daysUntil: number;
  status: 'overdue' | 'due-today' | 'due-soon' | 'ok' | 'never';
} {
  if (!lastDate) return { daysUntil: -999, status: 'never' };
  const last = new Date(lastDate);
  const now = new Date();
  const daysSince = Math.floor((now.getTime() - last.getTime()) / 86400000);
  const target = freqDays[1]; // use max frequency as "due by" target
  const daysUntil = target - daysSince;

  let status: 'overdue' | 'due-today' | 'due-soon' | 'ok';
  if (daysUntil < 0) status = 'overdue';
  else if (daysUntil === 0) status = 'due-today';
  else if (daysUntil <= 2) status = 'due-soon';
  else status = 'ok';

  return { daysUntil, status };
}
