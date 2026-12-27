import { useState, useEffect, useCallback } from 'react';
import { useAuth } from '../context/AuthContext';
import type { CustomFertilizer } from '../data/fertilizers';

export interface HomeProfile {
  homeId: string;
  name: string;
  createdBy: string;
  members: string[];
  pendingInvites?: string[];
  fertilizerCabinet?: string[];
  customFertilizers?: CustomFertilizer[];
  role: 'owner' | 'member';
  isDefault: boolean;
  onboardingComplete?: boolean;
  createdAt: string;
  joinedAt?: string;
}

export interface PendingHomeInvite {
  homeId: string;
  homeName: string;
  invitedBy: string;
  invitedByName: string;
  inviteToken: string;
  invitedAt?: string | null;
}

export interface UserAccountProfile {
  firstName: string;
  lastName: string;
  phoneNumber: string;
  notifications: {
    careReminders: boolean;
    email: boolean;
    sms: boolean;
  };
  updatedAt?: string | null;
}

const DEFAULT_USER_PROFILE: UserAccountProfile = {
  firstName: '',
  lastName: '',
  phoneNumber: '',
  notifications: {
    careReminders: true,
    email: true,
    sms: false,
  },
};

const PLANTS_API_BASE =
  import.meta.env.VITE_PLANTS_API_URL || 'https://plantsapi.abhijeetkharkar.com';
const ACTIVE_HOME_LS_KEY = 'plants-active-home-id';

export function useHomeProfile() {
  const { user, getIdToken, clearInviteLinkContext } = useAuth();
  const [homes, setHomes] = useState<HomeProfile[]>([]);
  const [pendingInvites, setPendingInvites] = useState<PendingHomeInvite[]>([]);
  const [isAdmin, setIsAdmin] = useState(false);
  const [userProfile, setUserProfile] = useState<UserAccountProfile>(DEFAULT_USER_PROFILE);
  const [activeHomeId, setActiveHomeIdState] = useState<string | null>(() => {
    try {
      return localStorage.getItem(ACTIVE_HOME_LS_KEY);
    } catch {
      return null;
    }
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const setActiveHomeId = useCallback((id: string | null) => {
    setActiveHomeIdState(id);
    try {
      if (id) localStorage.setItem(ACTIVE_HOME_LS_KEY, id);
      else localStorage.removeItem(ACTIVE_HOME_LS_KEY);
    } catch {
      // ignore storage errors
    }
  }, []);

  const refreshProfile = useCallback(async () => {
    const token = await getIdToken();
    if (!token) {
      setHomes([]);
      setPendingInvites([]);
      setIsAdmin(false);
      setUserProfile(DEFAULT_USER_PROFILE);
      setLoading(false);
      return;
    }

    try {
      const res = await fetch(`${PLANTS_API_BASE}/plants/profile`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || 'Failed to load home profile');
      }
      const data: {
        email: string;
        isAdmin?: boolean;
        userProfile?: UserAccountProfile;
        homes: HomeProfile[];
        pendingInvites?: PendingHomeInvite[];
        defaultHomeId: string | null;
      } = await res.json();
      setHomes(data.homes || []);
      setPendingInvites(data.pendingInvites || []);
      setIsAdmin(Boolean(data.isAdmin));
      if (data.userProfile) {
        setUserProfile(data.userProfile);
      }
      setError(null);

      // Keep saved activeHomeId if still valid; otherwise fall back to defaultHomeId
      const saved = localStorage.getItem(ACTIVE_HOME_LS_KEY);
      const validSaved = data.homes.some(h => h.homeId === saved);
      const resolved = validSaved
        ? saved
        : data.defaultHomeId || data.homes[0]?.homeId || null;
      setActiveHomeId(resolved);
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Failed to load profile';
      setError(msg);
    } finally {
      setLoading(false);
    }
  }, [getIdToken, setActiveHomeId]);

  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    (async () => {
      const token = await getIdToken();
      if (!token || cancelled) return;
      try {
        const res = await fetch(`${PLANTS_API_BASE}/plants/profile`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!res.ok || cancelled) return;
        const data: {
          email: string;
          isAdmin?: boolean;
          userProfile?: UserAccountProfile;
          homes: HomeProfile[];
          pendingInvites?: PendingHomeInvite[];
          defaultHomeId: string | null;
        } = await res.json();
        if (cancelled) return;
        setHomes(data.homes || []);
        setPendingInvites(data.pendingInvites || []);
        setIsAdmin(Boolean(data.isAdmin));
        if (data.userProfile) {
          setUserProfile(data.userProfile);
        }
        clearInviteLinkContext();
        const saved = localStorage.getItem(ACTIVE_HOME_LS_KEY);
        const validSaved = data.homes.some(h => h.homeId === saved);
        const resolved = validSaved
          ? saved
          : data.defaultHomeId || data.homes[0]?.homeId || null;
        setActiveHomeId(resolved);
      } catch {
        // handled silently on initial load
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [user, getIdToken, setActiveHomeId, clearInviteLinkContext]);

  const updateUserProfile = useCallback(
    async (next: Omit<UserAccountProfile, 'updatedAt'>): Promise<UserAccountProfile> => {
      const token = await getIdToken();
      if (!token) throw new Error('Not authenticated');
      const res = await fetch(`${PLANTS_API_BASE}/plants/profile`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(next),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to update account settings');
      }
      if (data.userProfile) {
        setUserProfile(data.userProfile);
      }
      return data.userProfile;
    },
    [getIdToken],
  );

  const createHome = useCallback(
    async (name: string): Promise<HomeProfile> => {
      const token = await getIdToken();
      if (!token) throw new Error('Not authenticated');
      const res = await fetch(`${PLANTS_API_BASE}/plants/homes`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ name }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to create home');
      }
      await refreshProfile();
      setActiveHomeId(data.home.homeId);
      return data.home;
    },
    [getIdToken, refreshProfile, setActiveHomeId],
  );

  const inviteMember = useCallback(
    async (
      homeId: string,
      inviteEmail: string,
    ): Promise<{
      success: boolean;
      status?: 'pending';
      userInSystem: boolean;
      members: string[];
      pendingInvites?: string[];
    }> => {
      const token = await getIdToken();
      if (!token) throw new Error('Not authenticated');
      const res = await fetch(`${PLANTS_API_BASE}/plants/homes/${encodeURIComponent(homeId)}/invite`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ inviteEmail }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to invite family member');
      }
      await refreshProfile();
      return data;
    },
    [getIdToken, refreshProfile],
  );

  const cancelInvite = useCallback(
    async (homeId: string, inviteEmail: string): Promise<void> => {
      const token = await getIdToken();
      if (!token) throw new Error('Not authenticated');
      const res = await fetch(
        `${PLANTS_API_BASE}/plants/homes/${encodeURIComponent(homeId)}/invite/cancel`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ inviteEmail }),
        },
      );
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to cancel invitation');
      }
      await refreshProfile();
    },
    [getIdToken, refreshProfile],
  );

  const acceptInvite = useCallback(
    async (homeId: string): Promise<HomeProfile> => {
      const token = await getIdToken();
      if (!token) throw new Error('Not authenticated');
      const res = await fetch(
        `${PLANTS_API_BASE}/plants/invites/${encodeURIComponent(homeId)}/accept`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
          },
        },
      );
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to accept invitation');
      }
      clearInviteLinkContext();
      await refreshProfile();
      setActiveHomeId(homeId);
      return data.home as HomeProfile;
    },
    [getIdToken, refreshProfile, setActiveHomeId, clearInviteLinkContext],
  );

  const declineInvite = useCallback(
    async (homeId: string): Promise<void> => {
      const token = await getIdToken();
      if (!token) throw new Error('Not authenticated');
      const res = await fetch(
        `${PLANTS_API_BASE}/plants/invites/${encodeURIComponent(homeId)}/decline`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
          },
        },
      );
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to decline invitation');
      }
      clearInviteLinkContext();
      await refreshProfile();
    },
    [getIdToken, refreshProfile, clearInviteLinkContext],
  );

  const deleteHome = useCallback(
    async (homeId: string): Promise<void> => {
      const token = await getIdToken();
      if (!token) throw new Error('Not authenticated');
      const res = await fetch(`${PLANTS_API_BASE}/plants/homes/${encodeURIComponent(homeId)}`, {
        method: 'DELETE',
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to delete home');
      }
      await refreshProfile();
    },
    [getIdToken, refreshProfile],
  );

  const leaveHome = useCallback(
    async (homeId: string): Promise<void> => {
      const token = await getIdToken();
      if (!token) throw new Error('Not authenticated');
      const res = await fetch(`${PLANTS_API_BASE}/plants/homes/${encodeURIComponent(homeId)}/leave`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to leave home');
      }
      await refreshProfile();
    },
    [getIdToken, refreshProfile],
  );

  const completeHomeOnboarding = useCallback(
    async (homeId: string): Promise<void> => {
      const token = await getIdToken();
      if (!token) throw new Error('Not authenticated');
      const res = await fetch(`${PLANTS_API_BASE}/plants/homes/${encodeURIComponent(homeId)}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ onboardingComplete: true }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || 'Failed to complete onboarding');
      }
      await refreshProfile();
    },
    [getIdToken, refreshProfile],
  );

  const updateHomeFertilizers = useCallback(
    async (
      homeId: string,
      fertilizerCabinet: string[],
      customFertilizers: CustomFertilizer[],
    ): Promise<void> => {
      const token = await getIdToken();
      if (!token) throw new Error('Not authenticated');

      let snapshot: HomeProfile[] = [];
      setHomes(prev => {
        snapshot = prev;
        return prev.map(h =>
          h.homeId === homeId ? { ...h, fertilizerCabinet, customFertilizers } : h,
        );
      });

      try {
        const res = await fetch(`${PLANTS_API_BASE}/plants/homes/${encodeURIComponent(homeId)}`, {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ fertilizerCabinet, customFertilizers }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(data.error || 'Failed to update fertilizer cabinet');
        }
        if (data.home) {
          setHomes(prev =>
            prev.map(h => (h.homeId === homeId ? { ...h, ...data.home } : h)),
          );
        }
      } catch (err) {
        setHomes(snapshot);
        throw err;
      }
    },
    [getIdToken],
  );

  const activeHome = homes.find(h => h.homeId === activeHomeId) || homes[0] || null;

  return {
    homes,
    pendingInvites,
    isAdmin,
    activeHome,
    activeHomeId: activeHome?.homeId || null,
    setActiveHomeId,
    userProfile,
    updateUserProfile,
    loading,
    error,
    createHome,
    inviteMember,
    cancelInvite,
    acceptInvite,
    declineInvite,
    deleteHome,
    leaveHome,
    completeHomeOnboarding,
    updateHomeFertilizers,
    refreshProfile,
  };
}
