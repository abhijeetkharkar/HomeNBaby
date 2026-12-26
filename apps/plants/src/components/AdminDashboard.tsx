import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { useAuth } from '../context/AuthContext';
import type { PlantDef, PlantGroup } from '../data/plants';

const PLANTS_API_BASE =
  import.meta.env.VITE_PLANTS_API_URL || 'https://plantsapi.abhijeetkharkar.com';

type RangeOption = '7d' | '15d' | '1m' | '6m';
type AdminTab = 'analytics' | 'staging';
type ChartMetric = 'activeUsers' | 'logins' | 'careLogs';
type StagingStatusFilter = 'all' | 'ready_for_review' | 'pending' | 'rejected' | 'promoted';

interface LiveSession {
  email: string;
  lastActiveAt: string;
}

interface DailyPoint {
  date: string;
  activeUsers: number;
  logins: number;
  activeSeconds: number;
  careLogs: number;
}

interface TopPlantRow {
  catalogId: string;
  name: string;
  scientificName: string;
  imageUrl: string;
  emoji: string;
  count: number;
  addedInRangeCount: number;
}

interface TopUserRow {
  email: string;
  displayName: string;
  logins: number;
  activeSeconds: number;
  lastActiveAt: string | null;
  careLogs: number;
}

interface AnalyticsResponse {
  range: RangeOption;
  days: number;
  rangeStartDate: string;
  generatedAt: string;
  summary: {
    liveActiveUsers: number;
    liveSessions: LiveSession[];
    activeUsersInRange: number;
    totalRegisteredUsers: number;
    totalHomes: number;
    totalActivePlants: number;
    totalLoginsInRange: number;
    totalTimeSecondsInRange: number;
    totalCareLogsInRange: number;
    catalogCount: number;
    stagingCounts: {
      ready_for_review: number;
      pending: number;
      rejected: number;
      promoted: number;
      total: number;
    };
  };
  dailySeries: DailyPoint[];
  topPlants: TopPlantRow[];
  topPlantsAddedInRange: TopPlantRow[];
  topUsersByLogins: TopUserRow[];
  topUsersByTime: TopUserRow[];
  topUsersByCareLogs: TopUserRow[];
}

interface ReviewHistoryEntry {
  action: 'draft_submitted' | 'accepted' | 'rejected';
  by: string;
  at: string;
  comment?: string;
  catalogId?: string;
}

interface StagingPlantItem {
  normalizedName: string;
  requestedName?: string;
  group?: PlantGroup;
  status: 'pending' | 'ready_for_review' | 'rejected' | 'promoted';
  requestedBy?: string[];
  requestedHomes?: string[];
  generatedData?: PlantDef;
  generatedImageUrl?: string;
  reviewNotes?: string;
  reviewHistory?: ReviewHistoryEntry[];
  promotedCatalogId?: string;
  validationErrors?: string[];
  createdAt?: string;
  updatedAt?: string;
}

interface Props {
  onBack: () => void;
  onCatalogUpdated?: () => void;
}

const RANGE_OPTIONS: Array<{ key: RangeOption; label: string }> = [
  { key: '7d', label: '7 Days' },
  { key: '15d', label: '15 Days' },
  { key: '1m', label: '1 Month' },
  { key: '6m', label: '6 Months' },
];

function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  if (s < 60) return `${s}s`;
  const mins = Math.floor(s / 60);
  if (mins < 60) return `${mins}m ${s % 60}s`;
  const hrs = Math.floor(mins / 60);
  const remMins = mins % 60;
  return `${hrs}h ${remMins}m`;
}

function buildAreaChart(series: DailyPoint[], metric: ChartMetric) {
  const viewWidth = 620;
  const viewHeight = 160;
  if (!series || series.length === 0) {
    return { points: [] as Array<{ x: number; y: number; value: number; date: string }>, linePath: '', areaPath: '', maxVal: 0 };
  }
  const padX = 16;
  const padTop = 18;
  const padBottom = 18;
  const baseY = viewHeight - padBottom;
  const usableW = viewWidth - padX * 2;
  const usableH = baseY - padTop;

  const vals = series.map(d => d[metric] || 0);
  const maxVal = Math.max(...vals, 1);
  const len = series.length;

  const points = series.map((d, i) => {
    const v = d[metric] || 0;
    const x = padX + (len > 1 ? (i / (len - 1)) * usableW : usableW / 2);
    const y = baseY - (v / maxVal) * usableH;
    return {
      x: Math.round(x * 10) / 10,
      y: Math.round(y * 10) / 10,
      value: v,
      date: d.date,
    };
  });

  let linePath = `M ${points[0].x} ${points[0].y}`;
  for (let i = 1; i < points.length; i++) {
    const prev = points[i - 1];
    const curr = points[i];
    const dx = (curr.x - prev.x) / 2.6;
    linePath += ` C ${(prev.x + dx).toFixed(1)} ${prev.y.toFixed(1)}, ${(curr.x - dx).toFixed(1)} ${curr.y.toFixed(1)}, ${curr.x.toFixed(1)} ${curr.y.toFixed(1)}`;
  }
  const areaPath = `${linePath} L ${points[points.length - 1].x.toFixed(1)} ${baseY} L ${points[0].x.toFixed(1)} ${baseY} Z`;

  return { points, linePath, areaPath, maxVal };
}

export function AdminDashboard({ onBack, onCatalogUpdated }: Props) {
  const { getIdToken, userEmail } = useAuth();
  const [activeTab, setActiveTab] = useState<AdminTab>('analytics');
  const [range, setRange] = useState<RangeOption>('15d');
  const [chartMetric, setChartMetric] = useState<ChartMetric>('activeUsers');
  const [plantRankingMode, setPlantRankingMode] = useState<'all' | 'range'>('all');
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  const [analytics, setAnalytics] = useState<AnalyticsResponse | null>(null);
  const [analyticsLoading, setAnalyticsLoading] = useState(true);
  const [analyticsError, setAnalyticsError] = useState<string | null>(null);

  // Staging Review state
  const [stagingItems, setStagingItems] = useState<StagingPlantItem[]>([]);
  const [stagingLoading, setStagingLoading] = useState(false);
  const [stagingFilter, setStagingFilter] = useState<StagingStatusFilter>('all');
  const [selectedStagingKey, setSelectedStagingKey] = useState<string | null>(null);
  const [inspectorEnv, setInspectorEnv] = useState<PlantGroup>('indoor');
  const [rejectComment, setRejectComment] = useState('');
  const [showRejectBox, setShowRejectBox] = useState(false);
  const [showDraftEditor, setShowDraftEditor] = useState(false);
  const [draftJsonText, setDraftJsonText] = useState('');
  const [draftImageUrl, setDraftImageUrl] = useState('');
  const [draftImageBase64, setDraftImageBase64] = useState<string | null>(null);
  const [draftImageMime, setDraftImageMime] = useState<string>('image/jpeg');
  const [actionBusy, setActionBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const loadAnalytics = useCallback(async (selectedRange: RangeOption) => {
    setAnalyticsLoading(true);
    setAnalyticsError(null);
    try {
      const token = await getIdToken();
      if (!token) throw new Error('Not authenticated');
      const res = await fetch(
        `${PLANTS_API_BASE}/plants/admin/analytics?range=${encodeURIComponent(selectedRange)}`,
        { headers: { Authorization: `Bearer ${token}` } },
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to load analytics');
      setAnalytics(data as AnalyticsResponse);
    } catch (err: unknown) {
      setAnalyticsError(err instanceof Error ? err.message : 'Failed to load analytics');
    } finally {
      setAnalyticsLoading(false);
    }
  }, [getIdToken]);

  const loadStaging = useCallback(async () => {
    setStagingLoading(true);
    try {
      const token = await getIdToken();
      if (!token) return;
      const res = await fetch(`${PLANTS_API_BASE}/plants/admin/staging`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to load staging queue');
      const items = (data.items || []) as StagingPlantItem[];
      setStagingItems(items);
      setSelectedStagingKey(prev => {
        if (prev && items.some(i => i.normalizedName === prev)) return prev;
        return items[0]?.normalizedName || null;
      });
    } catch (err: unknown) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to load staging queue',
      });
    } finally {
      setStagingLoading(false);
    }
  }, [getIdToken]);

  useEffect(() => {
    void loadAnalytics(range);
  }, [range, loadAnalytics]);

  useEffect(() => {
    void loadStaging();
  }, [loadStaging]);

  const chartData = useMemo(
    () => buildAreaChart(analytics?.dailySeries || [], chartMetric),
    [analytics, chartMetric],
  );

  const filteredStaging = useMemo(() => {
    if (stagingFilter === 'all') return stagingItems;
    return stagingItems.filter(it => it.status === stagingFilter);
  }, [stagingItems, stagingFilter]);

  const selectedStaging = useMemo(
    () => stagingItems.find(it => it.normalizedName === selectedStagingKey) || null,
    [stagingItems, selectedStagingKey],
  );

  const stagingCounts = useMemo(() => {
    const counts = { all: stagingItems.length, ready_for_review: 0, pending: 0, rejected: 0, promoted: 0 };
    for (const it of stagingItems) {
      if (it.status in counts) counts[it.status]++;
    }
    return counts;
  }, [stagingItems]);

  const openDraftEditorFor = (item: StagingPlantItem) => {
    setDraftJsonText(
      item.generatedData
        ? JSON.stringify(item.generatedData, null, 2)
        : JSON.stringify(
            {
              id: item.normalizedName.replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''),
              name: item.requestedName || item.normalizedName,
              scientificName: '',
              emoji: '🌿',
              imageUrl: `/plants/${item.normalizedName.replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}.jpg`,
              group: item.group || 'indoor',
              variants: {
                indoor: {},
                'outdoor-potted': {},
                'outdoor-garden': {},
              },
            },
            null,
            2,
          ),
    );
    setDraftImageUrl(item.generatedImageUrl || '');
    setDraftImageBase64(null);
    setShowDraftEditor(true);
    setShowRejectBox(false);
    setFeedback(null);
  };

  const handleImageFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setDraftImageMime(file.type || 'image/jpeg');
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setDraftImageBase64(reader.result);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleSubmitDraft = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedStaging) return;
    setFeedback(null);
    let parsed: PlantDef;
    try {
      parsed = JSON.parse(draftJsonText) as PlantDef;
    } catch {
      setFeedback({ type: 'error', text: 'Invalid JSON in plant draft data.' });
      return;
    }

    setActionBusy(true);
    try {
      const token = await getIdToken();
      if (!token) throw new Error('Not authenticated');
      const res = await fetch(
        `${PLANTS_API_BASE}/plants/admin/staging/${encodeURIComponent(selectedStaging.normalizedName)}/submit-draft`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            generatedData: parsed,
            ...(draftImageUrl.trim() ? { generatedImageUrl: draftImageUrl.trim() } : {}),
            ...(draftImageBase64
              ? { imageBase64: draftImageBase64, imageContentType: draftImageMime }
              : {}),
          }),
        },
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to submit draft');
      setShowDraftEditor(false);
      setDraftImageBase64(null);
      setFeedback({
        type: 'success',
        text:
          data.validationErrors?.length > 0
            ? `Draft saved for review with ${data.validationErrors.length} schema warning(s).`
            : 'Draft submitted and ready for review!',
      });
      await loadStaging();
      void loadAnalytics(range);
    } catch (err: unknown) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to submit draft',
      });
    } finally {
      setActionBusy(false);
    }
  };

  const handleAcceptStaging = async () => {
    if (!selectedStaging) return;
    setActionBusy(true);
    setFeedback(null);
    try {
      const token = await getIdToken();
      if (!token) throw new Error('Not authenticated');
      const res = await fetch(
        `${PLANTS_API_BASE}/plants/admin/staging/${encodeURIComponent(selectedStaging.normalizedName)}/accept`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({}),
        },
      );
      const data = await res.json();
      if (!res.ok) {
        const detail = Array.isArray(data.validationErrors)
          ? `: ${data.validationErrors.slice(0, 3).join(' • ')}`
          : '';
        throw new Error(`${data.error || 'Failed to accept plant'}${detail}`);
      }
      setFeedback({
        type: 'success',
        text: `Published "${data.plantId}" to master catalog! Upgraded ${data.upgradedHomePlants || 0} Coming Soon card(s).`,
      });
      onCatalogUpdated?.();
      await loadStaging();
      void loadAnalytics(range);
    } catch (err: unknown) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to publish plant',
      });
    } finally {
      setActionBusy(false);
    }
  };

  const handleRejectStaging = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedStaging || !rejectComment.trim()) return;
    setActionBusy(true);
    setFeedback(null);
    try {
      const token = await getIdToken();
      if (!token) throw new Error('Not authenticated');
      const res = await fetch(
        `${PLANTS_API_BASE}/plants/admin/staging/${encodeURIComponent(selectedStaging.normalizedName)}/reject`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ comment: rejectComment.trim() }),
        },
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to reject plant');
      setRejectComment('');
      setShowRejectBox(false);
      setFeedback({
        type: 'success',
        text: `Marked "${selectedStaging.requestedName || selectedStaging.normalizedName}" as rejected with notes for regeneration.`,
      });
      await loadStaging();
      void loadAnalytics(range);
    } catch (err: unknown) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to reject plant',
      });
    } finally {
      setActionBusy(false);
    }
  };

  const activeTopPlants =
    plantRankingMode === 'range'
      ? analytics?.topPlantsAddedInRange || []
      : analytics?.topPlants || [];

  const inspectedVariant = selectedStaging?.generatedData?.variants?.[inspectorEnv];

  return (
    <div className="app-container admin-page">
      <header className="admin-topbar">
        <div className="admin-topbar-left">
          <div className="admin-brand-row">
            <span className="admin-shield-badge">🛡️ ADMIN</span>
            <h1 className="admin-page-title">Plants Tracker Observability &amp; Curation</h1>
          </div>
          <span className="admin-email-sub">Signed in as {userEmail}</span>
        </div>

        <div className="admin-topbar-actions">
          <button
            type="button"
            className="btn-secondary"
            onClick={() => {
              void loadAnalytics(range);
              void loadStaging();
            }}
            disabled={analyticsLoading || stagingLoading}
          >
            🔄 Refresh
          </button>
          <button type="button" className="btn-primary" onClick={onBack}>
            ← Back to Plants
          </button>
        </div>
      </header>

      {/* Main Admin Tabs */}
      <div className="admin-main-tabs">
        <button
          type="button"
          className={`admin-tab-btn ${activeTab === 'analytics' ? 'active' : ''}`}
          onClick={() => setActiveTab('analytics')}
        >
          📊 Analytics &amp; Usage
        </button>
        <button
          type="button"
          className={`admin-tab-btn ${activeTab === 'staging' ? 'active' : ''}`}
          onClick={() => setActiveTab('staging')}
        >
          🧪 Plant Staging Review
          {stagingCounts.ready_for_review > 0 && (
            <span className="admin-tab-badge">{stagingCounts.ready_for_review}</span>
          )}
        </button>
      </div>

      {feedback && (
        <div
          className={`auth-alert ${feedback.type === 'error' ? 'auth-alert-error' : 'auth-alert-success'}`}
          style={{ marginBottom: '1rem' }}
          role={feedback.type === 'error' ? 'alert' : 'status'}
        >
          <span>{feedback.text}</span>
          <button
            type="button"
            className="auth-alert-close"
            onClick={() => setFeedback(null)}
            aria-label="Dismiss"
          >
            ✕
          </button>
        </div>
      )}

      {/* ════════════════════ TAB 1: ANALYTICS ════════════════════ */}
      {activeTab === 'analytics' && (
        <div className="admin-analytics-section">
          <div className="admin-range-bar">
            <span className="admin-range-label">Time Window:</span>
            <div className="admin-range-pills">
              {RANGE_OPTIONS.map(opt => (
                <button
                  key={opt.key}
                  type="button"
                  className={`home-pill-btn ${range === opt.key ? 'active' : ''}`}
                  onClick={() => setRange(opt.key)}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {analyticsError && (
            <div className="auth-alert auth-alert-error" role="alert">
              <span>{analyticsError}</span>
            </div>
          )}

          {analyticsLoading && !analytics ? (
            <div className="admin-loading-box">Loading telemetry &amp; usage metrics... 🌿</div>
          ) : analytics ? (
            <>
              {/* KPI Grid */}
              <section className="admin-kpi-grid">
                <div className="admin-kpi-card admin-kpi-live">
                  <div className="admin-kpi-head">
                    <span className="admin-kpi-label">Live Active Users</span>
                    <span className="admin-live-dot" title="Active in last 15 minutes" />
                  </div>
                  <div className="admin-kpi-value">{analytics.summary.liveActiveUsers}</div>
                  <div className="admin-kpi-sub">
                    15-min live window
                    {analytics.summary.liveSessions.length > 0 && (
                      <div className="admin-live-chips">
                        {analytics.summary.liveSessions.slice(0, 4).map(s => (
                          <span key={s.email} className="admin-live-chip">
                            {s.email}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                <div className="admin-kpi-card">
                  <div className="admin-kpi-head">
                    <span className="admin-kpi-label">Active Users ({range})</span>
                    <span>👥</span>
                  </div>
                  <div className="admin-kpi-value">{analytics.summary.activeUsersInRange}</div>
                  <div className="admin-kpi-sub">
                    {analytics.summary.totalRegisteredUsers} registered • {analytics.summary.totalHomes} homes
                  </div>
                </div>

                <div className="admin-kpi-card">
                  <div className="admin-kpi-head">
                    <span className="admin-kpi-label">Logins ({range})</span>
                    <span>🔐</span>
                  </div>
                  <div className="admin-kpi-value">{analytics.summary.totalLoginsInRange}</div>
                  <div className="admin-kpi-sub">Authenticated sessions</div>
                </div>

                <div className="admin-kpi-card">
                  <div className="admin-kpi-head">
                    <span className="admin-kpi-label">Time Spent ({range})</span>
                    <span>⏱️</span>
                  </div>
                  <div className="admin-kpi-value">
                    {formatDuration(analytics.summary.totalTimeSecondsInRange)}
                  </div>
                  <div className="admin-kpi-sub">Active visible time</div>
                </div>

                <div className="admin-kpi-card">
                  <div className="admin-kpi-head">
                    <span className="admin-kpi-label">Care Logs ({range})</span>
                    <span>💧</span>
                  </div>
                  <div className="admin-kpi-value">{analytics.summary.totalCareLogsInRange}</div>
                  <div className="admin-kpi-sub">
                    Across {analytics.summary.totalActivePlants} tracked plants
                  </div>
                </div>

                <div className="admin-kpi-card">
                  <div className="admin-kpi-head">
                    <span className="admin-kpi-label">Master Catalog</span>
                    <span>🌱</span>
                  </div>
                  <div className="admin-kpi-value">{analytics.summary.catalogCount}</div>
                  <div className="admin-kpi-sub">
                    {analytics.summary.stagingCounts.ready_for_review} ready for review •{' '}
                    {analytics.summary.stagingCounts.pending} pending
                  </div>
                </div>
              </section>

              {/* Daily Activity Trend Chart */}
              <section className="admin-chart-card">
                <div className="admin-card-header">
                  <div>
                    <h3>📈 Daily Activity Trend ({RANGE_OPTIONS.find(r => r.key === range)?.label})</h3>
                    <p className="admin-card-sub">
                      {hoveredIdx !== null && chartData.points[hoveredIdx]
                        ? `${chartData.points[hoveredIdx].date}: ${chartData.points[hoveredIdx].value} ${
                            chartMetric === 'activeUsers'
                              ? 'active user(s)'
                              : chartMetric === 'logins'
                              ? 'login(s)'
                              : 'care log(s)'
                          }`
                        : `Peak: ${chartData.maxVal} • Hover points to inspect daily counts`}
                    </p>
                  </div>
                  <div className="admin-range-pills">
                    {(
                      [
                        { key: 'activeUsers', label: '👥 Active Users' },
                        { key: 'logins', label: '🔐 Logins' },
                        { key: 'careLogs', label: '💧 Care Logs' },
                      ] as const
                    ).map(m => (
                      <button
                        key={m.key}
                        type="button"
                        className={`home-pill-btn ${chartMetric === m.key ? 'active' : ''}`}
                        onClick={() => setChartMetric(m.key)}
                      >
                        {m.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="admin-svg-wrap">
                  <svg viewBox="0 0 620 160" className="admin-trend-svg" preserveAspectRatio="none">
                    <defs>
                      <linearGradient id="plantsAdminAreaGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#2ea76f" stopOpacity="0.32" />
                        <stop offset="100%" stopColor="#2ea76f" stopOpacity="0.02" />
                      </linearGradient>
                    </defs>
                    {chartData.areaPath && (
                      <path d={chartData.areaPath} fill="url(#plantsAdminAreaGrad)" />
                    )}
                    {chartData.linePath && (
                      <path
                        d={chartData.linePath}
                        fill="none"
                        stroke="#2ea76f"
                        strokeWidth="2.5"
                        strokeLinecap="round"
                      />
                    )}
                    {chartData.points.map((pt, idx) => (
                      <circle
                        key={pt.date}
                        cx={pt.x}
                        cy={pt.y}
                        r={hoveredIdx === idx ? 5 : seriesRadius(chartData.points.length)}
                        fill={hoveredIdx === idx ? '#1d3527' : '#2ea76f'}
                        stroke="#ffffff"
                        strokeWidth="1.5"
                        onMouseEnter={() => setHoveredIdx(idx)}
                        onMouseLeave={() => setHoveredIdx(null)}
                        style={{ cursor: 'pointer' }}
                      >
                        <title>{`${pt.date}: ${pt.value}`}</title>
                      </circle>
                    ))}
                  </svg>
                  {analytics.dailySeries.length > 0 && (
                    <div className="admin-chart-axis">
                      <span>{analytics.dailySeries[0].date}</span>
                      {analytics.dailySeries.length > 2 && (
                        <span>
                          {analytics.dailySeries[Math.floor(analytics.dailySeries.length / 2)].date}
                        </span>
                      )}
                      <span>Today</span>
                    </div>
                  )}
                </div>
              </section>

              {/* Top 10 Leaderboards Grid */}
              <section className="admin-leaderboards-grid">
                {/* 1. Top 10 Common Plants */}
                <div className="admin-board-card">
                  <div className="admin-card-header">
                    <h3>🌿 Top 10 Common Plants</h3>
                    <div className="admin-range-pills">
                      <button
                        type="button"
                        className={`home-pill-btn ${plantRankingMode === 'all' ? 'active' : ''}`}
                        onClick={() => setPlantRankingMode('all')}
                      >
                        All Active
                      </button>
                      <button
                        type="button"
                        className={`home-pill-btn ${plantRankingMode === 'range' ? 'active' : ''}`}
                        onClick={() => setPlantRankingMode('range')}
                      >
                        Added ({range})
                      </button>
                    </div>
                  </div>
                  {activeTopPlants.length === 0 ? (
                    <div className="admin-empty-board">No plant additions in this window yet.</div>
                  ) : (
                    <ol className="admin-board-list">
                      {activeTopPlants.map((p, idx) => {
                        const metricVal = plantRankingMode === 'range' ? p.addedInRangeCount : p.count;
                        const topVal =
                          plantRankingMode === 'range'
                            ? activeTopPlants[0].addedInRangeCount || 1
                            : activeTopPlants[0].count || 1;
                        return (
                          <li key={p.catalogId} className="admin-board-row">
                            <span className="admin-rank-num">#{idx + 1}</span>
                            {p.imageUrl ? (
                              <img src={p.imageUrl} alt={p.name} className="admin-board-thumb" />
                            ) : (
                              <span className="admin-board-emoji">{p.emoji}</span>
                            )}
                            <div className="admin-board-info">
                              <div className="admin-board-name">{p.name}</div>
                              <div className="admin-bar-track">
                                <div
                                  className="admin-bar-fill"
                                  style={{ width: `${Math.round((metricVal / topVal) * 100)}%` }}
                                />
                              </div>
                            </div>
                            <span className="admin-board-val">{metricVal}</span>
                          </li>
                        );
                      })}
                    </ol>
                  )}
                </div>

                {/* 2. Top 10 Active Users by Logins */}
                <div className="admin-board-card">
                  <div className="admin-card-header">
                    <h3>🔐 Top 10 Users by Logins ({range})</h3>
                  </div>
                  {analytics.topUsersByLogins.length === 0 ? (
                    <div className="admin-empty-board">
                      No login telemetry recorded yet in this window. Telemetry starts collecting automatically now.
                    </div>
                  ) : (
                    <ol className="admin-board-list">
                      {analytics.topUsersByLogins.map((u, idx) => {
                        const topVal = analytics.topUsersByLogins[0].logins || 1;
                        return (
                          <li key={u.email} className="admin-board-row">
                            <span className="admin-rank-num">#{idx + 1}</span>
                            <div className="admin-board-info">
                              <div className="admin-board-name">{u.displayName}</div>
                              <div className="admin-board-sub">{u.email}</div>
                              <div className="admin-bar-track">
                                <div
                                  className="admin-bar-fill"
                                  style={{ width: `${Math.round((u.logins / topVal) * 100)}%` }}
                                />
                              </div>
                            </div>
                            <span className="admin-board-val">{u.logins}</span>
                          </li>
                        );
                      })}
                    </ol>
                  )}
                </div>

                {/* 3. Top 10 Active Users by Time Spent */}
                <div className="admin-board-card">
                  <div className="admin-card-header">
                    <h3>⏱️ Top 10 Users by Time Spent ({range})</h3>
                  </div>
                  {analytics.topUsersByTime.length === 0 ? (
                    <div className="admin-empty-board">
                      No session duration telemetry yet in this window. Active time pulses every 60s.
                    </div>
                  ) : (
                    <ol className="admin-board-list">
                      {analytics.topUsersByTime.map((u, idx) => {
                        const topVal = analytics.topUsersByTime[0].activeSeconds || 1;
                        return (
                          <li key={u.email} className="admin-board-row">
                            <span className="admin-rank-num">#{idx + 1}</span>
                            <div className="admin-board-info">
                              <div className="admin-board-name">{u.displayName}</div>
                              <div className="admin-board-sub">{u.email}</div>
                              <div className="admin-bar-track">
                                <div
                                  className="admin-bar-fill admin-bar-fill-sky"
                                  style={{
                                    width: `${Math.round((u.activeSeconds / topVal) * 100)}%`,
                                  }}
                                />
                              </div>
                            </div>
                            <span className="admin-board-val">{formatDuration(u.activeSeconds)}</span>
                          </li>
                        );
                      })}
                    </ol>
                  )}
                </div>

                {/* 4. Top 10 Active Users by Care Actions Logged */}
                <div className="admin-board-card">
                  <div className="admin-card-header">
                    <h3>💧 Top 10 Users by Care Logs ({range})</h3>
                  </div>
                  {analytics.topUsersByCareLogs.length === 0 ? (
                    <div className="admin-empty-board">No care logs recorded in this window.</div>
                  ) : (
                    <ol className="admin-board-list">
                      {analytics.topUsersByCareLogs.map((u, idx) => {
                        const topVal = analytics.topUsersByCareLogs[0].careLogs || 1;
                        return (
                          <li key={u.email} className="admin-board-row">
                            <span className="admin-rank-num">#{idx + 1}</span>
                            <div className="admin-board-info">
                              <div className="admin-board-name">{u.displayName}</div>
                              <div className="admin-board-sub">{u.email}</div>
                              <div className="admin-bar-track">
                                <div
                                  className="admin-bar-fill admin-bar-fill-amber"
                                  style={{ width: `${Math.round((u.careLogs / topVal) * 100)}%` }}
                                />
                              </div>
                            </div>
                            <span className="admin-board-val">{u.careLogs}</span>
                          </li>
                        );
                      })}
                    </ol>
                  )}
                </div>
              </section>
            </>
          ) : null}
        </div>
      )}

      {/* ════════════════════ TAB 2: STAGING REVIEW QUEUE ════════════════════ */}
      {activeTab === 'staging' && (
        <div className="admin-staging-section">
          <div className="admin-range-bar">
            <span className="admin-range-label">Queue Status:</span>
            <div className="admin-range-pills">
              {(
                [
                  { key: 'all', label: `All (${stagingCounts.all})` },
                  { key: 'ready_for_review', label: `👀 Ready for Review (${stagingCounts.ready_for_review})` },
                  { key: 'pending', label: `⏳ Pending AI (${stagingCounts.pending})` },
                  { key: 'rejected', label: `❌ Rejected (${stagingCounts.rejected})` },
                  { key: 'promoted', label: `✅ Promoted (${stagingCounts.promoted})` },
                ] as const
              ).map(opt => (
                <button
                  key={opt.key}
                  type="button"
                  className={`home-pill-btn ${stagingFilter === opt.key ? 'active' : ''}`}
                  onClick={() => setStagingFilter(opt.key)}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="admin-staging-layout">
            {/* Left List */}
            <div className="admin-staging-list">
              {stagingLoading && stagingItems.length === 0 ? (
                <div className="admin-empty-board">Loading staging queue...</div>
              ) : filteredStaging.length === 0 ? (
                <div className="admin-empty-board">No staging plants match this filter.</div>
              ) : (
                filteredStaging.map(item => (
                  <button
                    key={item.normalizedName}
                    type="button"
                    className={`admin-staging-list-item ${
                      selectedStaging?.normalizedName === item.normalizedName ? 'active' : ''
                    }`}
                    onClick={() => {
                      setSelectedStagingKey(item.normalizedName);
                      setShowDraftEditor(false);
                      setShowRejectBox(false);
                      setInspectorEnv(item.generatedData?.group || item.group || 'indoor');
                    }}
                  >
                    <div className="admin-staging-item-top">
                      <strong>{item.requestedName || item.normalizedName}</strong>
                      <span className={`admin-status-pill admin-status-${item.status}`}>
                        {item.status.replace(/_/g, ' ')}
                      </span>
                    </div>
                    <div className="admin-staging-item-meta">
                      Requested by {item.requestedBy?.length || 1} user(s)
                      {item.promotedCatalogId ? ` • Catalog: ${item.promotedCatalogId}` : ''}
                    </div>
                  </button>
                ))
              )}
            </div>

            {/* Right Detail Inspector */}
            <div className="admin-staging-inspector">
              {!selectedStaging ? (
                <div className="admin-empty-board">Select a staging entry on the left to inspect or review.</div>
              ) : (
                <>
                  <div className="admin-inspector-header">
                    <div>
                      <div className="admin-inspector-title-row">
                        <h2>{selectedStaging.requestedName || selectedStaging.normalizedName}</h2>
                        <span className={`admin-status-pill admin-status-${selectedStaging.status}`}>
                          {selectedStaging.status.replace(/_/g, ' ')}
                        </span>
                      </div>
                      <div className="admin-card-sub">
                        Key: <code>{selectedStaging.normalizedName}</code> • Requested by:{' '}
                        {(selectedStaging.requestedBy || []).join(', ') || 'Unknown'}
                      </div>
                    </div>

                    <div className="admin-topbar-actions">
                      {selectedStaging.status !== 'promoted' && (
                        <button
                          type="button"
                          className="btn-secondary"
                          onClick={() => openDraftEditorFor(selectedStaging)}
                          disabled={actionBusy}
                        >
                          📤 {selectedStaging.generatedData ? 'Edit / Upload Draft' : 'Submit Draft'}
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Latest Rejection Notes Banner */}
                  {selectedStaging.reviewNotes && (
                    <div className="env-warning-callout env-warning-danger" style={{ marginBottom: '1rem' }}>
                      <strong>📝 Latest Rejection Notes (passed to AI regeneration):</strong>{' '}
                      {selectedStaging.reviewNotes}
                    </div>
                  )}

                  {/* Manual Draft / Image Upload Form */}
                  {showDraftEditor && (
                    <form onSubmit={handleSubmitDraft} className="admin-draft-form">
                      <h4>📤 Submit / Update Generated Plant Draft</h4>
                      <div className="auth-field">
                        <label className="auth-label">Image File Upload (Optional JPG/PNG)</label>
                        <input
                          type="file"
                          accept="image/jpeg,image/png,image/webp"
                          onChange={handleImageFileSelect}
                        />
                      </div>
                      <div className="auth-field" style={{ marginTop: '0.6rem' }}>
                        <label className="auth-label">Or Generated Image URL (Optional)</label>
                        <input
                          type="text"
                          className="auth-input"
                          placeholder="/plants/staging/my-plant.jpg or https://..."
                          value={draftImageUrl}
                          onChange={e => setDraftImageUrl(e.target.value)}
                        />
                      </div>
                      <div className="auth-field" style={{ marginTop: '0.6rem' }}>
                        <label className="auth-label">3-Variant PlantDef JSON</label>
                        <textarea
                          className="admin-json-textarea"
                          rows={12}
                          value={draftJsonText}
                          onChange={e => setDraftJsonText(e.target.value)}
                          required
                        />
                      </div>
                      <div className="modal-actions" style={{ marginTop: '0.75rem' }}>
                        <button
                          type="button"
                          className="btn-secondary"
                          onClick={() => setShowDraftEditor(false)}
                          disabled={actionBusy}
                        >
                          Cancel
                        </button>
                        <button type="submit" className="btn-primary" disabled={actionBusy}>
                          {actionBusy ? 'Saving...' : '✓ Save Draft & Mark Ready for Review'}
                        </button>
                      </div>
                    </form>
                  )}

                  {/* Side-by-side Image + 3-Variant Data Review */}
                  <div className="admin-review-grid">
                    <div className="admin-review-image-col">
                      {selectedStaging.generatedImageUrl ? (
                        <img
                          src={selectedStaging.generatedImageUrl}
                          alt={selectedStaging.requestedName || selectedStaging.normalizedName}
                          className="admin-review-photo"
                        />
                      ) : (
                        <div className="admin-review-photo-placeholder">
                          <span>📸</span>
                          <p>No generated image attached yet</p>
                        </div>
                      )}
                    </div>

                    <div className="admin-review-data-col">
                      {!selectedStaging.generatedData ? (
                        <div className="admin-empty-board">
                          Awaiting AI botanical profile &amp; image generation (status: <strong>{selectedStaging.status}</strong>).
                          You can also click <strong>Submit Draft</strong> above to attach data &amp; an image manually.
                        </div>
                      ) : (
                        <>
                          <div className="admin-review-meta-head">
                            <div>
                              <strong>{selectedStaging.generatedData.name}</strong>{' '}
                              <span>{selectedStaging.generatedData.emoji}</span>
                              <div className="admin-card-sub">
                                <em>{selectedStaging.generatedData.scientificName}</em> • ID:{' '}
                                <code>{selectedStaging.generatedData.id}</code> • Default:{' '}
                                <strong>{selectedStaging.generatedData.group}</strong>
                              </div>
                            </div>
                            {selectedStaging.validationErrors && selectedStaging.validationErrors.length > 0 ? (
                              <span className="meta-pill meta-pill-never">
                                ⚠️ {selectedStaging.validationErrors.length} Schema Issue(s)
                              </span>
                            ) : (
                              <span className="meta-pill meta-pill-ideal">✅ Schema Valid</span>
                            )}
                          </div>

                          {selectedStaging.validationErrors && selectedStaging.validationErrors.length > 0 && (
                            <div className="env-warning-callout env-warning-danger" style={{ marginBottom: '0.75rem' }}>
                              <strong>Schema Validation Issues:</strong>
                              <ul style={{ marginTop: '0.35rem', paddingLeft: '1.1rem' }}>
                                {selectedStaging.validationErrors.map((err, i) => (
                                  <li key={i}>{err}</li>
                                ))}
                              </ul>
                            </div>
                          )}

                          {/* 3-Variant Inspector Tabs */}
                          <div className="pot-type-selector env-type-selector" style={{ marginBottom: '0.75rem' }}>
                            {(
                              [
                                { key: 'indoor', label: '🏠 Indoor' },
                                { key: 'outdoor-potted', label: '🪴 Potted' },
                                { key: 'outdoor-garden', label: '🌾 Garden' },
                              ] as const
                            ).map(env => (
                              <button
                                key={env.key}
                                type="button"
                                className={`pot-selector-btn ${inspectorEnv === env.key ? 'active' : ''}`}
                                onClick={() => setInspectorEnv(env.key)}
                              >
                                {env.label}
                              </button>
                            ))}
                          </div>

                          {inspectedVariant ? (
                            <div className="admin-variant-details">
                              <div>
                                <strong>Suitability:</strong>{' '}
                                <span
                                  className={`meta-pill ${
                                    inspectedVariant.suitability === 'ideal'
                                      ? 'meta-pill-ideal'
                                      : inspectedVariant.suitability === 'possible'
                                      ? 'meta-pill-caution'
                                      : 'meta-pill-never'
                                  }`}
                                >
                                  {inspectedVariant.suitability}
                                </span>
                              </div>
                              {inspectedVariant.warning && (
                                <div className="env-warning-callout env-warning-caution">
                                  ⚠️ {inspectedVariant.warning}
                                </div>
                              )}
                              <div><strong>☀️ Light:</strong> {inspectedVariant.lightRequirements}</div>
                              <div>
                                <strong>💧 Water:</strong> {inspectedVariant.waterFreqDays?.join('–')} days
                                {inspectedVariant.selfWatering &&
                                  ` • Self-water: ${inspectedVariant.selfWatering}${
                                    inspectedVariant.selfWaterFreqDays
                                      ? ` (${inspectedVariant.selfWaterFreqDays.join('–')}d)`
                                      : ''
                                  }`}
                              </div>
                              <div>
                                <strong>🧪 Fertilizer:</strong> {inspectedVariant.fertRecommendation} (
                                {inspectedVariant.fertFreqDays?.join('–')}d)
                                {inspectedVariant.fertRecommendation2 &&
                                  ` + ${inspectedVariant.fertRecommendation2}`}
                              </div>
                              <div><strong>🌱 Soil:</strong> {inspectedVariant.soilType}</div>
                              {inspectedVariant.pebbleRule && (
                                <div><strong>🪨 Pebbles:</strong> {inspectedVariant.pebbleRule}</div>
                              )}
                              <div>
                                <strong>📝 Notes:</strong>
                                <ul style={{ marginTop: '0.25rem', paddingLeft: '1.1rem' }}>
                                  {(inspectedVariant.notes || []).map((n, i) => (
                                    <li key={i}>{n}</li>
                                  ))}
                                </ul>
                              </div>
                            </div>
                          ) : (
                            <div className="admin-empty-board">Variant &ldquo;{inspectorEnv}&rdquo; missing in draft.</div>
                          )}
                        </>
                      )}
                    </div>
                  </div>

                  {/* Accept / Reject Action Bar */}
                  {selectedStaging.status !== 'promoted' && (
                    <div className="admin-review-actions-bar">
                      {!showRejectBox ? (
                        <>
                          <button
                            type="button"
                            className="btn-primary"
                            disabled={
                              actionBusy ||
                              !selectedStaging.generatedData ||
                              (selectedStaging.validationErrors?.length || 0) > 0
                            }
                            onClick={handleAcceptStaging}
                            title={
                              !selectedStaging.generatedData
                                ? 'Submit or generate plant data first'
                                : (selectedStaging.validationErrors?.length || 0) > 0
                                ? 'Resolve schema issues before publishing'
                                : 'Publish to master plants-catalog'
                            }
                          >
                            {actionBusy ? 'Publishing...' : '✅ Accept & Publish to Master Catalog'}
                          </button>
                          <button
                            type="button"
                            className="btn-danger"
                            disabled={actionBusy}
                            onClick={() => {
                              setShowRejectBox(true);
                              setShowDraftEditor(false);
                            }}
                          >
                            ❌ Reject with Comments
                          </button>
                        </>
                      ) : (
                        <form onSubmit={handleRejectStaging} className="admin-reject-form">
                          <label className="auth-label">
                            Rejection Notes (fed back as extra context for AI re-generation):
                          </label>
                          <textarea
                            className="auth-input"
                            rows={3}
                            placeholder="e.g. Leaf variegation in image looks wrong; mark indoor suitability as not-recommended..."
                            value={rejectComment}
                            onChange={e => setRejectComment(e.target.value)}
                            required
                          />
                          <div className="admin-topbar-actions" style={{ marginTop: '0.5rem' }}>
                            <button
                              type="button"
                              className="btn-secondary"
                              onClick={() => setShowRejectBox(false)}
                              disabled={actionBusy}
                            >
                              Cancel
                            </button>
                            <button
                              type="submit"
                              className="btn-danger"
                              disabled={actionBusy || !rejectComment.trim()}
                            >
                              {actionBusy ? 'Saving...' : 'Confirm Rejection'}
                            </button>
                          </div>
                        </form>
                      )}
                    </div>
                  )}

                  {/* Review History */}
                  {selectedStaging.reviewHistory && selectedStaging.reviewHistory.length > 0 && (
                    <div className="admin-review-history">
                      <h4>📜 Review History</h4>
                      <ul>
                        {selectedStaging.reviewHistory.map((h, i) => (
                          <li key={i}>
                            <strong>{h.action.replace(/_/g, ' ')}</strong> by {h.by} on{' '}
                            {new Date(h.at).toLocaleString()}
                            {h.comment ? ` — "${h.comment}"` : ''}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function seriesRadius(count: number): number {
  if (count > 60) return 2;
  if (count > 20) return 3;
  return 4;
}
