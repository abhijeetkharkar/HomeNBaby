import { useState, useMemo, useCallback, useRef, useEffect } from 'react';
import {
  useCareApi,
  usePlantSettings,
  useCatalogPlants,
  computeUrgency,
  type PlantSettings,
} from './hooks/useCareApi';
import { PLANT_GROUPS, resolvePlantVariant } from './data/plants';
import type { PlantGroup, PlantDef } from './data/plants';
import { PlantCard } from './components/PlantCard';
import { FertilizerCabinetPanel } from './components/FertilizerCabinetPanel';
import { LogCareModal } from './components/LogCareModal';
import {
  resolvePlantFertilizerMatch,
  type CoveragePlantInput,
  type PlantFertMatch,
} from './utils/fertilizerMatcher';
import { DeleteConfirmModal } from './components/DeleteConfirmModal';
import { HomeManagerModal } from './components/HomeManagerModal';
import { UserSettingsModal } from './components/UserSettingsModal';
import { OnboardingWizard } from './components/OnboardingWizard';
import { AddPlantModal } from './components/AddPlantModal';
import { AdminDashboard } from './components/AdminDashboard';
import { AuthContainer } from './components/auth/AuthContainer';
import { useAuth } from './context/AuthContext';
import { useHomeProfile } from './hooks/useHomeProfile';
import { useTelemetry } from './hooks/useTelemetry';

type ExtendedGroup = PlantGroup | 'all';
type TaskFilter = 'all' | 'water-due' | 'fert-due';
type StatusFilter = 'active' | 'deleted';
type FertFilter =
  | 'all'
  | 'in-cabinet'
  | 'needs-fert'
  | 'schultz'
  | 'agrothrive'
  | 'espoma-garden-tone'
  | 'espoma-indoor'
  | 'bone-meal'
  | 'blood-meal'
  | 'epsom-salt';

function rankUrgency(u: { status: 'overdue' | 'due-today' | 'due-soon' | 'never' | 'ok'; daysUntil: number }): number {
  switch (u.status) {
    case 'overdue': return 1;
    case 'due-today': return 2;
    case 'due-soon': return 3;
    case 'never': return 4;
    case 'ok': return 5;
    default: return 6;
  }
}

function getEffectiveGroup(plant: PlantDef, settings: PlantSettings): PlantGroup {
  return settings.groupOverrides?.[plant.id] || plant.group;
}

function getPlantUrgency(
  plant: PlantDef,
  latestLogs: Record<string, { timestamp: string } | undefined>,
  taskFilter: TaskFilter,
  isSelfWatering: boolean = false,
  isWaterTrackingActive: boolean = true,
  effectiveGroup?: PlantGroup,
) {
  const currentGroup = effectiveGroup || plant.group;
  const canSelfWater =
    currentGroup !== 'outdoor-garden' &&
    (plant.selfWatering === 'ideal' || plant.selfWatering === 'caution');
  const effectiveWaterFreq =
    canSelfWater && isSelfWatering && plant.selfWaterFreqDays
      ? plant.selfWaterFreqDays
      : plant.waterFreqDays;

  const waterUrgency =
    isWaterTrackingActive && effectiveWaterFreq
      ? computeUrgency(latestLogs[`${plant.id}__water`]?.timestamp || null, effectiveWaterFreq)
      : null;
  const fertUrgency = computeUrgency(
    latestLogs[`${plant.id}__fertilize`]?.timestamp || null,
    plant.fertFreqDays,
  );
  const fert2Urgency = plant.fertFreqDays2
    ? computeUrgency(latestLogs[`${plant.id}__fertilize-2`]?.timestamp || null, plant.fertFreqDays2)
    : null;

  if (taskFilter === 'water-due') {
    return waterUrgency || { status: 'ok' as const, daysUntil: 999 };
  }

  if (taskFilter === 'fert-due') {
    const urgencies = [fertUrgency, ...(fert2Urgency ? [fert2Urgency] : [])];
    return urgencies.reduce(
      (prev, curr) => (rankUrgency(curr) < rankUrgency(prev) ? curr : prev),
      fertUrgency,
    );
  }

  const allUrgencies = [
    ...(waterUrgency ? [waterUrgency] : []),
    fertUrgency,
    ...(fert2Urgency ? [fert2Urgency] : []),
  ];

  return allUrgencies.reduce(
    (prev, curr) => (rankUrgency(curr) < rankUrgency(prev) ? curr : prev),
    fertUrgency,
  );
}

function App() {
  const { user, userEmail, initialCheckLoading, handleSignOut } = useAuth();
  const {
    homes,
    pendingInvites,
    isAdmin,
    activeHome,
    activeHomeId,
    setActiveHomeId,
    userProfile,
    updateUserProfile,
    loading: homeLoading,
    createHome,
    inviteMember,
    cancelInvite,
    acceptInvite,
    declineInvite,
    deleteHome,
    leaveHome,
    completeHomeOnboarding,
    updateHomeFertilizers,
  } = useHomeProfile();
  const { latestLogs, logCare, loading: logsLoading } = useCareApi(activeHomeId);
  const {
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
    refreshSettings,
  } = usePlantSettings(activeHomeId);
  const { catalog, catalogLoading, refreshCatalog } = useCatalogPlants();
  useTelemetry(Boolean(user));
  const loading = homeLoading || logsLoading || plantsLoading;

  const [showAdminView, setShowAdminView] = useState<boolean>(
    () => window.location.pathname.replace(/\/+$/, '') === '/admin',
  );

  useEffect(() => {
    const onPopState = () => {
      setShowAdminView(window.location.pathname.replace(/\/+$/, '') === '/admin');
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const openAdminView = useCallback(() => {
    setShowAdminView(true);
    try {
      if (window.location.pathname !== '/admin') {
        window.history.pushState({}, '', '/admin');
      }
    } catch {
      // ignore history errors
    }
  }, []);

  const closeAdminView = useCallback(() => {
    setShowAdminView(false);
    try {
      if (window.location.pathname === '/admin') {
        window.history.pushState({}, '', '/');
      }
    } catch {
      // ignore history errors
    }
  }, []);

  const [activeStatus, setActiveStatus] = useState<StatusFilter>('active');
  const [activeGroup, setActiveGroup] = useState<ExtendedGroup>('all');
  const [activeTaskFilter, setActiveTaskFilter] = useState<TaskFilter>('all');
  const [activeFertFilter, setActiveFertFilter] = useState<FertFilter>('all');
  const [showFertGuide, setShowFertGuide] = useState(false);
  const [showHomeModal, setShowHomeModal] = useState(false);
  const [showUserSettingsModal, setShowUserSettingsModal] = useState(false);
  const [showAddPlantModal, setShowAddPlantModal] = useState(false);
  const [showUserMenu, setShowUserMenu] = useState(false);
  const userMenuRef = useRef<HTMLDivElement | null>(null);
  const [firstHomeName, setFirstHomeName] = useState('');
  const [creatingFirstHome, setCreatingFirstHome] = useState(false);
  const [firstHomeError, setFirstHomeError] = useState<string | null>(null);
  const [inviteActionBusyId, setInviteActionBusyId] = useState<string | null>(null);
  const [inviteBannerFeedback, setInviteBannerFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);
  const [showCreateOwnWhileInvited, setShowCreateOwnWhileInvited] = useState(false);

  useEffect(() => {
    if (!showUserMenu) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (userMenuRef.current && !userMenuRef.current.contains(e.target as Node)) {
        setShowUserMenu(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [showUserMenu]);

  const displayFullName = useMemo(() => {
    if (userProfile.firstName?.trim()) return userProfile.firstName.trim();
    const full = `${userProfile.firstName || ''} ${userProfile.lastName || ''}`.trim();
    if (full) return full;
    return userEmail ? userEmail.split('@')[0] : 'Account';
  }, [userProfile.firstName, userProfile.lastName, userEmail]);

  const avatarInitial = useMemo(() => {
    const ch = userProfile.firstName?.trim()?.[0] || userEmail?.trim()?.[0] || 'U';
    return ch.toUpperCase();
  }, [userProfile.firstName, userEmail]);

  // Modal State
  const [modalOpen, setModalOpen] = useState(false);
  const [modalPlant, setModalPlant] = useState<PlantDef | null>(null);
  const [modalType, setModalType] = useState<'water' | 'fertilize' | 'fertilize-2'>('water');
  const [deleteModal, setDeleteModal] = useState<{
    plant: PlantDef;
    mode: 'soft' | 'permanent';
  } | null>(null);

  const nonPermanentlyDeletedPlants = useMemo(() => {
    return homePlants.filter(p => !settings.permanentlyDeletedIds.includes(p.id));
  }, [homePlants, settings.permanentlyDeletedIds]);

  const activeCount = useMemo(() => {
    return nonPermanentlyDeletedPlants.filter(p => !settings.deletedPlantIds.includes(p.id)).length;
  }, [nonPermanentlyDeletedPlants, settings.deletedPlantIds]);

  const deletedCount = useMemo(() => {
    return nonPermanentlyDeletedPlants.filter(p => settings.deletedPlantIds.includes(p.id)).length;
  }, [nonPermanentlyDeletedPlants, settings.deletedPlantIds]);

  const cabinetIds = useMemo(
    () => activeHome?.fertilizerCabinet || [],
    [activeHome?.fertilizerCabinet],
  );
  const customFertilizers = useMemo(
    () => activeHome?.customFertilizers || [],
    [activeHome?.customFertilizers],
  );
  const cabinetCount = cabinetIds.length + customFertilizers.length;

  const fertMatchByPlantId = useMemo(() => {
    const map: Record<string, PlantFertMatch> = {};
    for (const p of homePlants) {
      const effectiveGrp = getEffectiveGroup(p, settings);
      const resolved = resolvePlantVariant(p, effectiveGrp);
      map[p.id] = resolvePlantFertilizerMatch(
        resolved,
        cabinetIds,
        customFertilizers,
        settings.preferredFertilizerOverrides[p.id],
        settings.preferredFertilizer2Overrides[p.id],
        settings.trackFertilizer2Overrides[p.id],
      );
    }
    return map;
  }, [homePlants, settings, cabinetIds, customFertilizers]);

  const activeCoverageInputs = useMemo<CoveragePlantInput[]>(() => {
    return nonPermanentlyDeletedPlants
      .filter(p => !settings.deletedPlantIds.includes(p.id))
      .map(p => {
        const effectiveGrp = getEffectiveGroup(p, settings);
        return {
          plant: resolvePlantVariant(p, effectiveGrp),
          preferredFertilizer: settings.preferredFertilizerOverrides[p.id],
          preferredFertilizer2: settings.preferredFertilizer2Overrides[p.id],
          trackFertilizer2: settings.trackFertilizer2Overrides[p.id],
        };
      });
  }, [nonPermanentlyDeletedPlants, settings]);

  const visiblePlants = useMemo(() => {
    // 0. Base: exclude permanently deleted
    let list = homePlants.filter(p => !settings.permanentlyDeletedIds.includes(p.id));

    // 1. Status Filter: active vs deleted
    if (activeStatus === 'active') {
      list = list.filter(p => !settings.deletedPlantIds.includes(p.id));
    } else {
      list = list.filter(p => settings.deletedPlantIds.includes(p.id));
    }

    // 2. Group Filtering
    if (activeGroup !== 'all') {
      list = list.filter(p => getEffectiveGroup(p, settings) === activeGroup);
    }

    // 3. Task / Urgency Filtering
    if (activeTaskFilter === 'water-due') {
      list = list.filter(p => {
        const effectiveGrp = getEffectiveGroup(p, settings);
        const isWaterActive =
          effectiveGrp === 'indoor' ? true : Boolean(settings.trackWateringOverrides[p.id]);
        if (!isWaterActive) return false;

        const isSw = settings.potTypeOverrides[p.id] === 'self-watering';
        const canSw =
          effectiveGrp !== 'outdoor-garden' &&
          (p.selfWatering === 'ideal' || p.selfWatering === 'caution');
        const freq = canSw && isSw && p.selfWaterFreqDays ? p.selfWaterFreqDays : p.waterFreqDays;
        if (!freq) return false;
        const last = latestLogs[`${p.id}__water`]?.timestamp;
        const urgency = computeUrgency(last || null, freq);
        return (
          urgency.status === 'overdue' ||
          urgency.status === 'due-today' ||
          urgency.status === 'due-soon' ||
          urgency.status === 'never'
        );
      });
    } else if (activeTaskFilter === 'fert-due') {
      list = list.filter(p => {
        const last = latestLogs[`${p.id}__fertilize`]?.timestamp;
        const urgency = computeUrgency(last || null, p.fertFreqDays);
        return (
          urgency.status === 'overdue' ||
          urgency.status === 'due-today' ||
          urgency.status === 'due-soon' ||
          urgency.status === 'never'
        );
      });
    }

    // 4. Fertilizer Filtering
    if (activeFertFilter !== 'all') {
      if (activeFertFilter === 'in-cabinet') {
        list = list.filter(p => fertMatchByPlantId[p.id]?.isFullyCovered);
      } else if (activeFertFilter === 'needs-fert') {
        list = list.filter(p => {
          const m = fertMatchByPlantId[p.id];
          return m?.configured ? !m.isFullyCovered : true;
        });
      } else if (activeFertFilter === 'schultz') {
        list = list.filter(
          p =>
            p.fertRecommendation.toLowerCase().includes('schultz') ||
            p.fertRecommendation2?.toLowerCase().includes('schultz') ||
            p.altFertilizers?.some(a => a.toLowerCase().includes('schultz')),
        );
      } else if (activeFertFilter === 'agrothrive') {
        list = list.filter(
          p =>
            p.fertRecommendation.toLowerCase().includes('agrothrive') ||
            p.fertRecommendation2?.toLowerCase().includes('agrothrive') ||
            p.altFertilizers?.some(a => a.toLowerCase().includes('agrothrive')),
        );
      } else if (activeFertFilter === 'espoma-garden-tone') {
        list = list.filter(
          p =>
            p.fertRecommendation.toLowerCase().includes('garden-tone') ||
            p.fertRecommendation2?.toLowerCase().includes('garden-tone') ||
            p.altFertilizers?.some(a => a.toLowerCase().includes('garden-tone')),
        );
      } else if (activeFertFilter === 'espoma-indoor') {
        list = list.filter(
          p =>
            p.fertRecommendation.toLowerCase().includes('indoor') ||
            p.fertRecommendation2?.toLowerCase().includes('indoor') ||
            p.altFertilizers?.some(a => a.toLowerCase().includes('indoor')),
        );
      } else if (activeFertFilter === 'bone-meal') {
        list = list.filter(
          p =>
            p.fertRecommendation.toLowerCase().includes('bone meal') ||
            p.fertRecommendation2?.toLowerCase().includes('bone meal') ||
            p.altFertilizers?.some(a => a.toLowerCase().includes('bone meal')),
        );
      } else if (activeFertFilter === 'blood-meal') {
        list = list.filter(
          p =>
            p.fertRecommendation.toLowerCase().includes('blood meal') ||
            p.fertRecommendation2?.toLowerCase().includes('blood meal') ||
            p.altFertilizers?.some(a => a.toLowerCase().includes('blood meal')),
        );
      } else if (activeFertFilter === 'epsom-salt') {
        list = list.filter(
          p =>
            p.fertRecommendation.toLowerCase().includes('epsom') ||
            p.fertRecommendation2?.toLowerCase().includes('epsom') ||
            p.altFertilizers?.some(a => a.toLowerCase().includes('epsom')) ||
            p.notes.some(n => n.toLowerCase().includes('epsom salt')),
        );
      }
    }

    // 5. 5-Tier Urgency Sorting: Overdue -> Due Today -> Due Soon -> No Record -> OK
    list.sort((a, b) => {
      const grpA = getEffectiveGroup(a, settings);
      const grpB = getEffectiveGroup(b, settings);
      const isWaterA =
        grpA === 'indoor' ? true : Boolean(settings.trackWateringOverrides[a.id]);
      const isWaterB =
        grpB === 'indoor' ? true : Boolean(settings.trackWateringOverrides[b.id]);
      const isSwA = settings.potTypeOverrides[a.id] === 'self-watering';
      const isSwB = settings.potTypeOverrides[b.id] === 'self-watering';
      const uA = getPlantUrgency(a, latestLogs, activeTaskFilter, isSwA, isWaterA, grpA);
      const uB = getPlantUrgency(b, latestLogs, activeTaskFilter, isSwB, isWaterB, grpB);
      const rankA = rankUrgency(uA);
      const rankB = rankUrgency(uB);

      if (rankA !== rankB) {
        return rankA - rankB;
      }
      if (uA.status === 'overdue') {
        return uA.daysUntil - uB.daysUntil;
      }
      if (uA.status === 'due-soon' || uA.status === 'ok') {
        return uA.daysUntil - uB.daysUntil;
      }
      return a.name.localeCompare(b.name);
    });

    return list;
  }, [
    homePlants,
    activeGroup,
    activeTaskFilter,
    activeFertFilter,
    activeStatus,
    settings,
    latestLogs,
    fertMatchByPlantId,
  ]);

  const handleOpenModal = useCallback(
    (plant: PlantDef, defaultType: 'water' | 'fertilize' | 'fertilize-2') => {
      setModalPlant(plant);
      setModalType(defaultType);
      setModalOpen(true);
    },
    [],
  );

  const handleConfirmLog = useCallback(
    async (
      plantId: string,
      type: 'water' | 'fertilize' | 'fertilize-2',
      fertilizer?: string,
      notes?: string,
      timestamp?: string,
    ) => {
      const effectiveTimestamp = timestamp || new Date().toISOString();
      await logCare(plantId, type, fertilizer, notes, effectiveTimestamp);

      // Auto-log watering if fertilizing with a liquid fertilizer
      if (type.includes('fertilize') && fertilizer) {
        const liquidKeywords = ['schultz', 'agrothrive', 'liquid'];
        const isLiquid = liquidKeywords.some(k => fertilizer.toLowerCase().includes(k));
        if (isLiquid) {
          await logCare(plantId, 'water', undefined, `Auto-logged from ${fertilizer}`, effectiveTimestamp);
        }
      }
      setModalOpen(false);
    },
    [logCare],
  );

  const handleDeletePlant = useCallback((plant: PlantDef) => {
    setDeleteModal({ plant, mode: 'soft' });
  }, []);

  const handleRestorePlant = useCallback(
    (plant: PlantDef) => {
      restorePlant(plant.id);
    },
    [restorePlant],
  );

  const handlePermanentDeletePlant = useCallback((plant: PlantDef) => {
    setDeleteModal({ plant, mode: 'permanent' });
  }, []);

  const handleConfirmDelete = useCallback(() => {
    if (!deleteModal) return;
    if (deleteModal.mode === 'soft') {
      softDeletePlant(deleteModal.plant.id);
    } else {
      permanentlyDeletePlant(deleteModal.plant.id);
    }
    setDeleteModal(null);
  }, [deleteModal, softDeletePlant, permanentlyDeletePlant]);

  const handleCreateFirstHome = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firstHomeName.trim()) return;
    setCreatingFirstHome(true);
    setFirstHomeError(null);
    try {
      await createHome(firstHomeName.trim());
      setFirstHomeName('');
    } catch (err: unknown) {
      setFirstHomeError(err instanceof Error ? err.message : 'Failed to create home');
    } finally {
      setCreatingFirstHome(false);
    }
  };

  const handleAcceptInvite = async (homeId: string, homeName: string) => {
    setInviteActionBusyId(homeId);
    setInviteBannerFeedback(null);
    try {
      await acceptInvite(homeId);
      setInviteBannerFeedback({
        type: 'success',
        text: `Welcome to "${homeName}"! Switched to your new shared home.`,
      });
    } catch (err: unknown) {
      setInviteBannerFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to accept invitation',
      });
    } finally {
      setInviteActionBusyId(null);
    }
  };

  const handleDeclineInvite = async (homeId: string, homeName: string) => {
    setInviteActionBusyId(homeId);
    setInviteBannerFeedback(null);
    try {
      await declineInvite(homeId);
      setInviteBannerFeedback({
        type: 'success',
        text: `Declined invitation to "${homeName}".`,
      });
    } catch (err: unknown) {
      setInviteBannerFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to decline invitation',
      });
    } finally {
      setInviteActionBusyId(null);
    }
  };

  if (initialCheckLoading || !user) {
    return <AuthContainer />;
  }

  if (isAdmin && showAdminView) {
    return (
      <AdminDashboard
        onBack={closeAdminView}
        onCatalogUpdated={() => {
          void refreshCatalog();
          void refreshSettings();
        }}
      />
    );
  }

  return (
    <div className="app-container">
      <header className="header">
        <div className="header-top-row">
          <div className="header-brand-group">
            <h1 className="title">
              Plants Tracker <span style={{ fontSize: '2rem' }}>🌱</span>
            </h1>
            <button
              type="button"
              className="home-header-pill hide-on-mobile"
              onClick={() => setShowHomeModal(true)}
              title="Switch home, invite family members, or manage home settings"
            >
              <span>🏡 {activeHome ? activeHome.name : 'Set Up Home'}</span>
            </button>
          </div>

          <div className="header-actions-group">
            {activeHome && (
              <button
                type="button"
                className="add-plant-header-btn hide-on-mobile"
                onClick={() => setShowAddPlantModal(true)}
              >
                ➕ Add Plant
              </button>
            )}

            <button
              className={`fert-guide-toggle-btn hide-on-mobile ${showFertGuide ? 'active' : ''}`}
              onClick={() => setShowFertGuide(!showFertGuide)}
              title="Toggle Fertilizer Application & Dosage Guide"
            >
              <span>🧪 Fertilizer Application Guide</span>
              <span className="toggle-chevron">{showFertGuide ? '▲' : '▼'}</span>
            </button>

            <div className="user-menu-wrapper" ref={userMenuRef}>
              <button
                type="button"
                className="user-pill-trigger"
                onClick={() => setShowUserMenu(v => !v)}
                aria-expanded={showUserMenu}
                title={`Signed in as ${userEmail}`}
              >
                <span className="user-pill-name">{displayFullName}</span>
                <span className="user-avatar-circle">{avatarInitial}</span>
              </button>

              {showUserMenu && (
                <div className="user-dropdown-menu" role="menu">
                  <button
                    type="button"
                    className="user-dropdown-item"
                    onClick={() => {
                      setShowUserMenu(false);
                      setShowUserSettingsModal(true);
                    }}
                  >
                    <span className="user-dropdown-icon">👤</span>
                    <span>Account settings</span>
                  </button>

                  <button
                    type="button"
                    className="user-dropdown-item"
                    onClick={() => {
                      setShowUserMenu(false);
                      setShowHomeModal(true);
                    }}
                  >
                    <span className="user-dropdown-icon">🏡</span>
                    <span>Home &amp; Family</span>
                  </button>

                  {isAdmin && (
                    <button
                      type="button"
                      className="user-dropdown-item"
                      onClick={() => {
                        setShowUserMenu(false);
                        openAdminView();
                      }}
                    >
                      <span className="user-dropdown-icon">🛡️</span>
                      <span>Admin Dashboard</span>
                    </button>
                  )}

                  <div className="user-dropdown-divider" />

                  <button
                    type="button"
                    className="user-dropdown-signout"
                    onClick={() => {
                      setShowUserMenu(false);
                      handleSignOut();
                    }}
                  >
                    Sign out
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>

        <div className="header-mobile-subrow">
          <div className="header-mobile-actions-row">
            <button
              type="button"
              className="home-header-pill"
              onClick={() => setShowHomeModal(true)}
              title="Switch home, invite family members, or manage home settings"
            >
              <span>🏡 {activeHome ? activeHome.name : 'Set Up Home'}</span>
            </button>

            {activeHome && (
              <button
                type="button"
                className="add-plant-header-btn"
                onClick={() => setShowAddPlantModal(true)}
              >
                ➕ Add Plant
              </button>
            )}
          </div>

          <button
            className={`fert-guide-toggle-btn ${showFertGuide ? 'active' : ''}`}
            onClick={() => setShowFertGuide(!showFertGuide)}
            title="Manage your Fertilizer Cabinet & view Application Guide"
          >
            <span>
              🧪 {cabinetCount > 0 ? `Fertilizer Cabinet (${cabinetCount})` : 'Fertilizer Guide & Cabinet'}
            </span>
            <span className="toggle-chevron">{showFertGuide ? '▲' : '▼'}</span>
          </button>
        </div>
      </header>

      {/* Invitation Feedback Toast */}
      {inviteBannerFeedback && (
        <div
          className={`auth-alert ${
            inviteBannerFeedback.type === 'error' ? 'auth-alert-error' : 'auth-alert-success'
          }`}
          style={{ marginBottom: '1rem' }}
          role={inviteBannerFeedback.type === 'error' ? 'alert' : 'status'}
        >
          <span>{inviteBannerFeedback.text}</span>
          <button
            type="button"
            className="auth-alert-close"
            onClick={() => setInviteBannerFeedback(null)}
            aria-label="Dismiss notification"
          >
            ✕
          </button>
        </div>
      )}

      {/* Scenario B: Existing user with >= 1 home sees top invitation banner */}
      {!homeLoading && homes.length > 0 && pendingInvites.length > 0 && (
        <div className="home-invite-banners-stack" role="region" aria-label="Pending home invitations">
          {pendingInvites.map(inv => {
            const isBusy = inviteActionBusyId === inv.homeId;
            return (
              <div key={inv.homeId} className="home-invite-banner">
                <div className="home-invite-banner-text">
                  <span className="home-invite-banner-icon">🏡</span>
                  <div>
                    <strong>{inv.invitedByName}</strong> invited you to join{' '}
                    <strong>&ldquo;{inv.homeName}&rdquo;</strong>
                  </div>
                </div>
                <div className="home-invite-banner-actions">
                  <button
                    type="button"
                    className="btn-primary home-invite-btn"
                    disabled={isBusy}
                    onClick={() => handleAcceptInvite(inv.homeId, inv.homeName)}
                  >
                    {isBusy ? 'Working...' : '✓ Accept'}
                  </button>
                  <button
                    type="button"
                    className="btn-secondary home-invite-btn"
                    disabled={isBusy}
                    onClick={() => handleDeclineInvite(inv.homeId, inv.homeName)}
                  >
                    ✕ Decline
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {!homeLoading &&
        !plantsLoading &&
        activeHome &&
        (activeHome.onboardingComplete === false ||
          (!activeHome.onboardingComplete && homePlants.length === 0)) && (
        <OnboardingWizard
          homeName={activeHome.name}
          catalog={catalog}
          catalogLoading={catalogLoading}
          onAddPlants={addPlantsToHome}
          onRequestUnknownPlant={requestUnknownPlant}
          onCompleteOnboarding={() => completeHomeOnboarding(activeHome.homeId)}
        />
      )}

      {/* Scenario A: New user with 0 homes sees pending home invitation(s) first */}
      {!homeLoading && homes.length === 0 && pendingInvites.length > 0 && (
        <section className="home-invite-onboarding-card" role="region" aria-label="Home invitation">
          <h3>🏡 You&rsquo;ve Been Invited to a Shared Home!</h3>
          <p className="home-invite-onboarding-sub">
            Accept an invitation below to join immediately, or decline to set up your own separate home.
          </p>
          <div className="home-invite-onboarding-list">
            {pendingInvites.map(inv => {
              const isBusy = inviteActionBusyId === inv.homeId;
              return (
                <div key={inv.homeId} className="home-invite-onboarding-item">
                  <div>
                    <div className="home-invite-onboarding-home">🌱 {inv.homeName}</div>
                    <div className="home-invite-onboarding-meta">
                      Invited by <strong>{inv.invitedByName}</strong>
                      {inv.invitedBy && inv.invitedBy !== inv.invitedByName ? ` (${inv.invitedBy})` : ''}
                    </div>
                  </div>
                  <div className="home-invite-banner-actions">
                    <button
                      type="button"
                      className="btn-primary"
                      disabled={isBusy}
                      onClick={() => handleAcceptInvite(inv.homeId, inv.homeName)}
                    >
                      {isBusy ? 'Joining...' : '✓ Accept & Join Home'}
                    </button>
                    <button
                      type="button"
                      className="btn-secondary"
                      disabled={isBusy}
                      onClick={() => handleDeclineInvite(inv.homeId, inv.homeName)}
                    >
                      ✕ Decline
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
          {!showCreateOwnWhileInvited && (
            <button
              type="button"
              className="home-invite-create-own-link"
              onClick={() => setShowCreateOwnWhileInvited(true)}
            >
              Or create your own separate home too →
            </button>
          )}
        </section>
      )}

      {!homeLoading && homes.length === 0 && (pendingInvites.length === 0 || showCreateOwnWhileInvited) && (
        <section className="first-home-setup-card">
          <h3>🏡 Welcome! Name Your Home &amp; Garden</h3>
          <p>
            Create your home profile to start tracking your plants or invite up to 3 family members to care for them together.
          </p>
          {firstHomeError && (
            <div className="auth-alert auth-alert-error" role="alert">
              <span>{firstHomeError}</span>
            </div>
          )}
          <form onSubmit={handleCreateFirstHome} className="home-inline-form">
            <input
              type="text"
              className="auth-input"
              placeholder="e.g. Kharkar Home"
              value={firstHomeName}
              onChange={e => setFirstHomeName(e.target.value)}
              maxLength={60}
              required
            />
            <button
              type="submit"
              className="btn-primary"
              disabled={creatingFirstHome || !firstHomeName.trim()}
            >
              {creatingFirstHome ? 'Creating...' : '🌱 Create Home'}
            </button>
          </form>
        </section>
      )}

      {/* Collapsible Fertilizer Cabinet & Dosage Guide */}
      {showFertGuide && (
        <FertilizerCabinetPanel
          homeId={activeHomeId}
          homeName={activeHome?.name || 'Your Home'}
          cabinetIds={cabinetIds}
          customFertilizers={customFertilizers}
          activePlants={activeCoverageInputs}
          onSaveCabinet={updateHomeFertilizers}
          onClose={() => setShowFertGuide(false)}
        />
      )}

      {/* Filter Control Bar */}
      <div className="tracker-filters">
        <div className="filter-grid">
          {/* Status Dropdown */}
          <div className="filter-control">
            <label htmlFor="filter-status" className="filter-control-label">Status</label>
            <select
              id="filter-status"
              className="filter-select"
              value={activeStatus}
              onChange={e => setActiveStatus(e.target.value as StatusFilter)}
            >
              <option value="active">🌱 Active Plants ({activeCount})</option>
              <option value="deleted">🗑️ Deleted ({deletedCount})</option>
            </select>
          </div>

          {/* Group Dropdown */}
          <div className="filter-control">
            <label htmlFor="filter-group" className="filter-control-label">Group</label>
            <select
              id="filter-group"
              className="filter-select"
              value={activeGroup}
              onChange={e => setActiveGroup(e.target.value as ExtendedGroup)}
            >
              <option value="all">🌎 All Groups</option>
              {PLANT_GROUPS.map(g => (
                <option key={g.key} value={g.key}>
                  {g.emoji} {g.label}
                </option>
              ))}
            </select>
          </div>

          {/* Task / Urgency Dropdown */}
          <div className="filter-control">
            <label htmlFor="filter-task" className="filter-control-label">Task / Urgency</label>
            <select
              id="filter-task"
              className="filter-select"
              value={activeTaskFilter}
              onChange={e => setActiveTaskFilter(e.target.value as TaskFilter)}
            >
              <option value="all">⚡ All Tasks</option>
              <option value="water-due">💧 Water Due</option>
              <option value="fert-due">🧪 Fertilizer Due</option>
            </select>
          </div>

          {/* Fertilizer Dropdown */}
          <div className="filter-control">
            <label htmlFor="filter-fert" className="filter-control-label">Fertilizer</label>
            <select
              id="filter-fert"
              className="filter-select"
              value={activeFertFilter}
              onChange={e => setActiveFertFilter(e.target.value as FertFilter)}
            >
              <option value="all">🧪 All Fertilizers</option>
              {cabinetCount > 0 && (
                <>
                  <option value="in-cabinet">✅ Covered by My Cabinet</option>
                  <option value="needs-fert">🛒 Needs Fertilizer (Not in Cabinet)</option>
                </>
              )}
              <option value="schultz">🧪 Schultz (10-15-10)</option>
              <option value="agrothrive">🌿 AgroThrive Liquid</option>
              <option value="espoma-garden-tone">🌱 Espoma Garden-tone (3-4-4)</option>
              <option value="espoma-indoor">🌱 Espoma Indoor! Liquid (2-2-2)</option>
              <option value="bone-meal">🦴 Bone Meal</option>
              <option value="blood-meal">🩸 Blood Meal</option>
              <option value="epsom-salt">🧂 Epsom Salt</option>
            </select>
          </div>
        </div>
      </div>

      {loading ? (
        <div style={{ textAlign: 'center', padding: '3rem', color: 'var(--text-muted)' }}>
          Loading your tracker... 🌿
        </div>
      ) : (
        <div className="plant-list">
          <div className="results-count">
            {activeStatus === 'deleted' ? 'Deleted Plants' : 'Active Plants'}: Showing {visiblePlants.length} plant{visiblePlants.length !== 1 ? 's' : ''} (sorted by due status)
          </div>
          {visiblePlants.map(plant => {
            const effectiveGrp = getEffectiveGroup(plant, settings);
            return (
              <PlantCard
                key={plant.id}
                plant={plant}
                lastWater={latestLogs[`${plant.id}__water`] || null}
                lastFert={latestLogs[`${plant.id}__fertilize`] || null}
                lastFert2={latestLogs[`${plant.id}__fertilize-2`] || null}
                onLog={handleOpenModal}
                effectiveGroup={effectiveGrp}
                onToggleGroup={setPlantGroup}
                onUpdateNickname={setPlantNickname}
                fertMatch={fertMatchByPlantId[plant.id]}
                onSelectPreferredFert={setPreferredFertilizer}
                onSelectPreferredFert2={setPreferredFertilizer2}
                onToggleTrackFert2={setTrackFertilizer2}
                isSelfWatering={settings.potTypeOverrides[plant.id] === 'self-watering'}
                onTogglePotType={setPotType}
                isWaterTrackingActive={
                  effectiveGrp === 'indoor'
                    ? true
                    : Boolean(settings.trackWateringOverrides[plant.id])
                }
                onToggleWaterTracking={setTrackWatering}
                onDelete={handleDeletePlant}
                onRestore={handleRestorePlant}
                onPermanentDelete={handlePermanentDeletePlant}
                isDeleted={settings.deletedPlantIds.includes(plant.id)}
              />
            );
          })}
          {visiblePlants.length === 0 && (
            <div
              style={{
                textAlign: 'center',
                padding: '3rem',
                color: 'var(--text-muted)',
                gridColumn: '1 / -1',
              }}
            >
              {activeStatus === 'deleted'
                ? 'No deleted plants! All plants are active. 🌿'
                : 'No plants need attention under this filter! 🎉'}
            </div>
          )}
        </div>
      )}

      {modalOpen && modalPlant && (
        <LogCareModal
          plant={modalPlant}
          defaultType={modalType}
          fertMatch={fertMatchByPlantId[modalPlant.id]}
          isWaterTrackingActive={
            getEffectiveGroup(modalPlant, settings) === 'indoor'
              ? true
              : Boolean(settings.trackWateringOverrides[modalPlant.id])
          }
          onConfirm={handleConfirmLog}
          onClose={() => setModalOpen(false)}
        />
      )}

      {deleteModal && (
        <DeleteConfirmModal
          plant={deleteModal.plant}
          mode={deleteModal.mode}
          onConfirm={handleConfirmDelete}
          onClose={() => setDeleteModal(null)}
        />
      )}

      {showHomeModal && (
        <HomeManagerModal
          userEmail={userEmail}
          homes={homes}
          activeHome={activeHome}
          onSelectHome={setActiveHomeId}
          onCreateHome={createHome}
          onInviteMember={inviteMember}
          onCancelInvite={cancelInvite}
          onDeleteHome={deleteHome}
          onLeaveHome={leaveHome}
          onClose={() => setShowHomeModal(false)}
        />
      )}

      {showUserSettingsModal && (
        <UserSettingsModal
          userEmail={userEmail}
          userProfile={userProfile}
          onSaveProfile={updateUserProfile}
          onClose={() => setShowUserSettingsModal(false)}
        />
      )}

      {showAddPlantModal && activeHome && (
        <AddPlantModal
          homeName={activeHome.name}
          catalog={catalog}
          catalogLoading={catalogLoading}
          onAddPlants={addPlantsToHome}
          onRequestUnknownPlant={requestUnknownPlant}
          onClose={() => setShowAddPlantModal(false)}
        />
      )}
    </div>
  );
}

export default App;
