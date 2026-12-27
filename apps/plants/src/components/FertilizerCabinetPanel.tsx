import { useState, useMemo } from 'react';
import {
  FERTILIZERS,
  FERT_REGIONS,
  GLOBAL_FERTILIZER_PRESETS,
  ROLE_BY_ID,
  type CanonicalFertRoleId,
  type CustomFertilizer,
  type FertRegion,
} from '../data/fertilizers';
import {
  buildOwnedCabinetProducts,
  computeHomeCoverage,
  computeShoppingSuggestions,
  type CoveragePlantInput,
} from '../utils/fertilizerMatcher';

interface Props {
  homeId: string | null;
  homeName: string;
  cabinetIds: string[];
  customFertilizers: CustomFertilizer[];
  activePlants: CoveragePlantInput[];
  onSaveCabinet: (
    homeId: string,
    nextCabinetIds: string[],
    nextCustomFertilizers: CustomFertilizer[],
  ) => Promise<void>;
  onClose: () => void;
}

export function FertilizerCabinetPanel({
  homeId,
  homeName,
  cabinetIds,
  customFertilizers,
  activePlants,
  onSaveCabinet,
  onClose,
}: Props) {
  const [activeTab, setActiveTab] = useState<'cabinet' | 'guide'>('cabinet');
  const [regionFilter, setRegionFilter] = useState<FertRegion | 'all'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [showCustomForm, setShowCustomForm] = useState(false);
  const [customName, setCustomName] = useState('');
  const [customNpk, setCustomNpk] = useState('');
  const [customRole, setCustomRole] = useState<CanonicalFertRoleId>('schultz');
  const [saveError, setSaveError] = useState<string | null>(null);

  const ownedProducts = useMemo(
    () => buildOwnedCabinetProducts(cabinetIds, customFertilizers),
    [cabinetIds, customFertilizers],
  );
  const ownedRoleSet = useMemo(
    () => new Set<CanonicalFertRoleId>(ownedProducts.map(p => p.roleId)),
    [ownedProducts],
  );
  const ownedIdSet = useMemo(() => new Set(cabinetIds), [cabinetIds]);

  const coverage = useMemo(
    () => computeHomeCoverage(activePlants, cabinetIds, customFertilizers),
    [activePlants, cabinetIds, customFertilizers],
  );

  const suggestions = useMemo(
    () => computeShoppingSuggestions(activePlants, cabinetIds, customFertilizers),
    [activePlants, cabinetIds, customFertilizers],
  );

  const filteredPresets = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return GLOBAL_FERTILIZER_PRESETS.filter(p => {
      if (regionFilter !== 'all' && p.region !== regionFilter) return false;
      if (!q) return true;
      const role = ROLE_BY_ID[p.roleId];
      return (
        p.name.toLowerCase().includes(q) ||
        p.npk.toLowerCase().includes(q) ||
        p.shortNote.toLowerCase().includes(q) ||
        role.roleLabel.toLowerCase().includes(q)
      );
    });
  }, [regionFilter, searchQuery]);

  const handleTogglePreset = async (presetId: string) => {
    if (!homeId) return;
    setSaveError(null);
    const nextIds = ownedIdSet.has(presetId)
      ? cabinetIds.filter(id => id !== presetId)
      : [...cabinetIds, presetId];
    try {
      await onSaveCabinet(homeId, nextIds, customFertilizers);
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Failed to save fertilizer cabinet');
    }
  };

  const handleAddCustom = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!homeId) return;
    const trimmed = customName.trim();
    if (!trimmed) return;
    setSaveError(null);
    const slugBase = trimmed
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 32);
    const id = `custom-${slugBase || 'fert'}-${Date.now().toString(36).slice(-4)}`;
    const nextCustom: CustomFertilizer[] = [
      ...customFertilizers,
      {
        id,
        name: trimmed.slice(0, 60),
        ...(customNpk.trim() ? { npk: customNpk.trim().slice(0, 30) } : {}),
        mappedToId: customRole,
      },
    ];
    try {
      await onSaveCabinet(homeId, cabinetIds, nextCustom);
      setCustomName('');
      setCustomNpk('');
      setShowCustomForm(false);
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Failed to add custom fertilizer');
    }
  };

  const handleRemoveCustom = async (customId: string) => {
    if (!homeId) return;
    setSaveError(null);
    const nextCustom = customFertilizers.filter(c => c.id !== customId);
    try {
      await onSaveCabinet(homeId, cabinetIds, nextCustom);
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Failed to remove custom fertilizer');
    }
  };

  return (
    <section className="fert-guide-panel fert-cabinet-panel">
      <div className="fert-guide-header">
        <div>
          <h3 className="fert-guide-title">🧪 Fertilizer Cabinet &amp; Guide</h3>
          <p className="fert-cabinet-subtitle">
            {homeName} • {ownedProducts.length} fertilizer{ownedProducts.length !== 1 ? 's' : ''} in cabinet
          </p>
        </div>
        <button className="fert-guide-close" onClick={onClose} aria-label="Close fertilizer panel">
          ✕
        </button>
      </div>

      <div className="fert-cabinet-tabs" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'cabinet'}
          className={`fert-cabinet-tab ${activeTab === 'cabinet' ? 'active' : ''}`}
          onClick={() => setActiveTab('cabinet')}
        >
          🧰 My Cabinet ({ownedProducts.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'guide'}
          className={`fert-cabinet-tab ${activeTab === 'guide' ? 'active' : ''}`}
          onClick={() => setActiveTab('guide')}
        >
          📖 Dosage Guide (7 Roles)
        </button>
      </div>

      {saveError && <div className="fert-cabinet-error">⚠️ {saveError}</div>}

      {activeTab === 'cabinet' ? (
        <div className="fert-cabinet-body">
          {/* Coverage & Smart Shopping Advisor */}
          <div className="fert-coverage-box">
            <div className="fert-coverage-top">
              <span className="fert-coverage-label">
                {ownedProducts.length === 0
                  ? 'Select what you already own to personalize plant cards'
                  : `Cabinet Coverage: ${coverage.coveredCount} / ${coverage.totalCount} active plants`}
              </span>
              {ownedProducts.length > 0 && (
                <span className="fert-coverage-pct">{coverage.coveragePct}%</span>
              )}
            </div>
            {ownedProducts.length > 0 && (
              <div className="fert-coverage-bar-track">
                <div
                  className="fert-coverage-bar-fill"
                  style={{ width: `${coverage.coveragePct}%` }}
                />
              </div>
            )}

            {ownedProducts.length > 0 && suggestions.length === 0 && activePlants.length > 0 && (
              <div className="fert-coverage-complete">
                🎉 Your cabinet covers 100% of your active plants!
              </div>
            )}

            {ownedProducts.length > 0 && suggestions.length > 0 && (
              <div className="fert-shopping-advisor">
                <div className="fert-shopping-title">
                  🛒 Smart Shopping Advisor (Fewest bottles to reach 100%)
                </div>
                <div className="fert-shopping-list">
                  {suggestions.slice(0, 3).map((s, idx) => (
                    <div key={s.roleId} className="fert-shopping-item">
                      <div className="fert-shopping-item-main">
                        <span className="fert-shopping-rank">#{idx + 1}</span>
                        <div className="fert-shopping-info">
                          <div className="fert-shopping-name">
                            {s.canonicalName}{' '}
                            <span className="fert-shopping-role">({s.roleLabel})</span>
                          </div>
                          <div className="fert-shopping-plants">
                            Unlocks {s.newlyCoveredSlots} slot{s.newlyCoveredSlots !== 1 ? 's' : ''} →{' '}
                            <strong>{s.cumulativeCoveragePct}%</strong> coverage (
                            {s.samplePlantNames.slice(0, 3).join(', ')}
                            {s.samplePlantNames.length > 3
                              ? ` +${s.samplePlantNames.length - 3} more`
                              : ''}
                            )
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        className="fert-shopping-add-btn"
                        onClick={() => handleTogglePreset(s.roleId)}
                      >
                        + Own It
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Owned Chips */}
          {ownedProducts.length > 0 && (
            <div className="fert-owned-section">
              <div className="fert-section-label">In Your Cabinet</div>
              <div className="fert-owned-chips">
                {ownedProducts.map(prod => (
                  <span key={prod.id} className="fert-owned-chip">
                    <span>
                      ✅ {prod.name}
                      {prod.isCustom ? ' (Custom)' : ''}
                    </span>
                    <button
                      type="button"
                      className="fert-owned-chip-remove"
                      title={`Remove ${prod.name}`}
                      onClick={() =>
                        prod.isCustom
                          ? handleRemoveCustom(prod.id)
                          : handleTogglePreset(prod.id)
                      }
                    >
                      ✕
                    </button>
                  </span>
                ))}
              </div>
            </div>
          )}

          {/* Global Preset Directory */}
          <div className="fert-directory-controls">
            <div className="fert-region-pills">
              {FERT_REGIONS.map(r => (
                <button
                  key={r.key}
                  type="button"
                  className={`fert-region-pill ${regionFilter === r.key ? 'active' : ''}`}
                  onClick={() => setRegionFilter(r.key)}
                >
                  {r.label}
                </button>
              ))}
            </div>
            <div className="fert-search-row">
              <input
                type="search"
                className="fert-search-input"
                placeholder="Search Miracle-Gro, Vermicompost, Seasol, NPK 19-19-19..."
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
              />
              <button
                type="button"
                className="fert-custom-toggle-btn"
                onClick={() => setShowCustomForm(prev => !prev)}
              >
                {showCustomForm ? 'Cancel Custom' : '+ Custom Brand'}
              </button>
            </div>
          </div>

          {/* Optional Add Custom Fertilizer Form */}
          {showCustomForm && (
            <form className="fert-custom-form" onSubmit={handleAddCustom}>
              <div className="fert-custom-form-grid">
                <input
                  type="text"
                  className="fert-search-input"
                  placeholder="Brand name (e.g. Organic Fish Emulsion)"
                  value={customName}
                  maxLength={60}
                  onChange={e => setCustomName(e.target.value)}
                  required
                />
                <input
                  type="text"
                  className="fert-search-input"
                  placeholder="NPK (optional, e.g. 5-1-1)"
                  value={customNpk}
                  maxLength={30}
                  onChange={e => setCustomNpk(e.target.value)}
                />
                <select
                  className="fert-search-input"
                  value={customRole}
                  onChange={e => setCustomRole(e.target.value as CanonicalFertRoleId)}
                >
                  {FERTILIZERS.map(role => (
                    <option key={role.id} value={role.id}>
                      Matches: {role.roleLabel} ({role.canonicalName})
                    </option>
                  ))}
                </select>
              </div>
              <div className="fert-custom-form-actions">
                <button type="submit" className="btn-primary fert-custom-save-btn">
                  ✓ Add to Cabinet
                </button>
              </div>
            </form>
          )}

          {/* Preset Grid */}
          <div className="fert-preset-grid">
            {filteredPresets.map(preset => {
              const owned = ownedIdSet.has(preset.id);
              const role = ROLE_BY_ID[preset.roleId];
              return (
                <label
                  key={preset.id}
                  className={`fert-preset-card ${owned ? 'owned' : ''}`}
                >
                  <input
                    type="checkbox"
                    checked={owned}
                    onChange={() => handleTogglePreset(preset.id)}
                  />
                  <div className="fert-preset-content">
                    <div className="fert-preset-top">
                      <span className="fert-preset-name">{preset.name}</span>
                      <span className="fert-npk-badge">{preset.npk}</span>
                    </div>
                    <div className="fert-preset-meta">
                      Role: <strong>{role.roleLabel}</strong> • {preset.shortNote}
                    </div>
                  </div>
                </label>
              );
            })}
            {filteredPresets.length === 0 && (
              <div className="fert-preset-empty">
                No matching presets found. Use <strong>+ Custom Brand</strong> above to add yours!
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className="fert-guide-grid">
          {FERTILIZERS.map(f => {
            const roleCovered = ownedRoleSet.has(f.id);
            return (
              <div key={f.id} className="fert-card">
                <div className="fert-card-top">
                  <h4 className="fert-card-name">
                    {f.name}
                    {roleCovered && (
                      <span className="fert-role-owned-pill"> ✅ In Cabinet</span>
                    )}
                  </h4>
                  <div className="fert-badges">
                    <span className="fert-npk-badge">NPK {f.npk}</span>
                    <span className={`fert-type-badge fert-type-${f.type}`}>{f.type}</span>
                  </div>
                </div>
                <div className="fert-card-row">
                  <span className="fert-card-label">🎯 Role:</span>
                  <span className="fert-card-val">{f.roleLabel}</span>
                </div>
                <div className="fert-card-row">
                  <span className="fert-card-label">🥣 Dosage:</span>
                  <span className="fert-card-val">{f.dosage}</span>
                </div>
                <div className="fert-card-row">
                  <span className="fert-card-label">💧 Method:</span>
                  <span className="fert-card-val">{f.applicationMethod}</span>
                </div>
                <p className="fert-card-desc">{f.description}</p>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
