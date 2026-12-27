import { useState } from 'react';
import { resolvePlantVariant, type PlantDef, type PlantGroup } from '../data/plants';
import type { CareLog } from '../hooks/useCareApi';
import { computeUrgency } from '../hooks/useCareApi';
import type { PlantFertMatch } from '../utils/fertilizerMatcher';

interface Props {
  plant: PlantDef;
  lastWater: CareLog | null;
  lastFert: CareLog | null;
  lastFert2?: CareLog | null;
  onLog: (plant: PlantDef, type: 'water' | 'fertilize' | 'fertilize-2') => void;
  isSelfWatering?: boolean;
  onTogglePotType?: (plantId: string, type: 'self-watering' | 'standard') => void;
  isWaterTrackingActive?: boolean;
  onToggleWaterTracking?: (plantId: string, track: boolean) => void;
  effectiveGroup?: PlantGroup;
  onToggleGroup?: (plantId: string, group: PlantGroup) => void;
  onUpdateNickname?: (plantId: string, nickname: string) => void;
  fertMatch?: PlantFertMatch;
  onSelectPreferredFert?: (plantId: string, fertName: string) => void;
  onSelectPreferredFert2?: (plantId: string, fertName: string) => void;
  onToggleTrackFert2?: (plantId: string, track: boolean) => void;
  onDelete?: (plant: PlantDef) => void;
  onRestore?: (plant: PlantDef) => void;
  onPermanentDelete?: (plant: PlantDef) => void;
  isDeleted?: boolean;
}



function getStatusColorClass(status: string): string {
  switch (status) {
    case 'overdue': return 'text-overdue';
    case 'due-today': return 'text-today';
    case 'due-soon': return 'text-soon';
    case 'ok': return 'text-ok';
    default: return 'text-never';
  }
}

function getStatusText(daysUntil: number, status: string): string {
  switch (status) {
    case 'overdue': return `${Math.abs(daysUntil)}d overdue`;
    case 'due-today': return `Due today`;
    case 'due-soon': return `${daysUntil}d left`;
    case 'ok': return `${daysUntil}d left`;
    default: return `No record`;
  }
}

export function PlantCard({
  plant,
  lastWater,
  lastFert,
  lastFert2,
  onLog,
  isSelfWatering = false,
  onTogglePotType,
  isWaterTrackingActive = false,
  onToggleWaterTracking,
  effectiveGroup,
  onToggleGroup,
  onUpdateNickname,
  fertMatch,
  onSelectPreferredFert,
  onSelectPreferredFert2,
  onToggleTrackFert2,
  onDelete,
  onRestore,
  onPermanentDelete,
  isDeleted = false,
}: Props) {
  const [flipped, setFlipped] = useState(false);
  const [nicknameDraft, setNicknameDraft] = useState(plant.nickname || '');
  const [nicknameSaved, setNicknameSaved] = useState(false);

  const currentGroup = effectiveGroup || plant.group;
  const activePlant = resolvePlantVariant(plant, currentGroup);

  const effectiveWaterTracking =
    currentGroup === 'indoor' ? true : Boolean(isWaterTrackingActive);

  const canSelfWater =
    currentGroup !== 'outdoor-garden' &&
    (activePlant.selfWatering === 'ideal' || activePlant.selfWatering === 'caution');
  const isSelfWateringActive = canSelfWater && Boolean(isSelfWatering);

  const effectiveWaterFreq =
    isSelfWateringActive && activePlant.selfWaterFreqDays
      ? activePlant.selfWaterFreqDays
      : activePlant.waterFreqDays;

  const waterUrgency = effectiveWaterTracking && effectiveWaterFreq
    ? computeUrgency(lastWater?.timestamp || null, effectiveWaterFreq)
    : null;
  const fertUrgency = computeUrgency(lastFert?.timestamp || null, activePlant.fertFreqDays);

  const isFert2Enabled = fertMatch?.secondary ? fertMatch.secondary.enabled : true;
  const fert2Urgency =
    activePlant.fertFreqDays2 && isFert2Enabled
      ? computeUrgency(lastFert2?.timestamp || null, activePlant.fertFreqDays2)
      : null;

  const primaryFertDisplay = fertMatch?.primary.activeDisplayName || activePlant.fertRecommendation;
  const primaryFertIcon =
    !fertMatch?.configured
      ? '🧪'
      : fertMatch.primary.status === 'owned-primary'
      ? '✅'
      : fertMatch.primary.status === 'owned-alt'
      ? '🔄'
      : '🛒';
  const primaryFertTitle =
    fertMatch?.configured && fertMatch.primary.status === 'owned-alt'
      ? `Using ${primaryFertDisplay} from your cabinet (Ideal: ${activePlant.fertRecommendation})`
      : fertMatch?.configured && fertMatch.primary.status === 'missing'
      ? `${activePlant.fertRecommendation} — not in your fertilizer cabinet`
      : primaryFertDisplay;

  const secondaryFertDisplay =
    fertMatch?.secondary?.activeDisplayName || activePlant.fertRecommendation2 || '';
  const secondaryFertIcon =
    !fertMatch?.configured
      ? '🧪'
      : fertMatch.secondary?.status === 'owned-primary'
      ? '✅'
      : '🛒';

  const frontWarningText =
    activePlant.warning ||
    (activePlant.suitability === 'not-recommended'
      ? 'Not recommended for this growing environment'
      : undefined);

  let defaultTab: 'water' | 'fertilize' | 'fertilize-2' = effectiveWaterTracking ? 'water' : 'fertilize';
  if (waterUrgency?.status === 'overdue') defaultTab = 'water';
  else if (fertUrgency.status === 'overdue') defaultTab = 'fertilize';
  else if (fert2Urgency?.status === 'overdue') defaultTab = 'fertilize-2';
  else if (waterUrgency?.status === 'due-today') defaultTab = 'water';
  else if (fertUrgency.status === 'due-today') defaultTab = 'fertilize';
  else if (fert2Urgency?.status === 'due-today') defaultTab = 'fertilize-2';
  


  return (
    <div className={`flip-card-container ${flipped ? 'flipped' : ''}`}>
      <div className="flip-card-inner">
        
        {/* FRONT OF CARD */}
        <div 
          className="flip-card-front" 
          onClick={() => setFlipped(true)}
          style={{ backgroundImage: plant.imageUrl ? `url(${plant.imageUrl})` : 'none' }}
        >
          {!plant.imageUrl && (
            <div className="front-no-image-bg">
              <span className="front-emoji-large">{plant.emoji}</span>
              {plant.comingSoon && (
                <span className="front-coming-soon-caption">📸 Photo &amp; Care Guide Coming Soon</span>
              )}
            </div>
          )}
          
          {(activePlant.comingSoon || frontWarningText || (currentGroup !== 'outdoor-garden' && activePlant.selfWatering === 'never') || isSelfWateringActive) && (
            <div className="front-badges-container">
              {activePlant.comingSoon && (
                <div className="front-coming-soon-top">⏳ Curating Botanical Profile</div>
              )}
              {frontWarningText && (
                <div className="front-warning-top">⚠️ {frontWarningText.replace(/^⚠️\s*/, '')}</div>
              )}
              {currentGroup !== 'outdoor-garden' && activePlant.selfWatering === 'never' && (
                <div className="front-warning-top front-no-self-water-top">⚠️ No Self-Watering</div>
              )}
              {isSelfWateringActive && (
                <div className="front-self-water-active">💧 Self-Watering Pot Active</div>
              )}
            </div>
          )}
          
          <div className="front-info-panel">
            <div className="panel-header">
              <div className="panel-title-group">
                <h3 className="panel-title">{plant.nickname || plant.name}</h3>
                {plant.nickname ? (
                  <span className="panel-scientific-name">
                    {plant.name}
                    {plant.scientificName ? ` • ${plant.scientificName}` : ''}
                  </span>
                ) : (
                  plant.scientificName && (
                    <span className="panel-scientific-name">{plant.scientificName}</span>
                  )
                )}
              </div>
              {isDeleted ? (
                <span className="panel-badge-deleted">🗑️ Deleted</span>
              ) : (
                <button 
                  className="panel-btn-inline"
                  onClick={(e) => { 
                    e.stopPropagation(); 
                    onLog(activePlant, defaultTab); 
                  }}
                >
                  Log
                </button>
              )}
            </div>
            
            <div className="panel-rows">
              {effectiveWaterTracking && effectiveWaterFreq && (
                <div className="panel-row">
                  <div className="panel-row-header">
                    <div className="panel-row-left">
                      <span>{isSelfWateringActive ? '💧 Refill Reservoir' : '💧 Water'}</span>
                      <span className="panel-row-freq">{effectiveWaterFreq[0]}-{effectiveWaterFreq[1]}d</span>
                    </div>
                    <div className={`panel-row-status ${getStatusColorClass(waterUrgency!.status)}`}>
                      {getStatusText(waterUrgency!.daysUntil, waterUrgency!.status)}
                    </div>
                  </div>
                </div>
              )}

              <div className="panel-row">
                <div className="panel-row-header">
                  <div className="panel-row-left">
                    <span className="panel-fert-name" title={primaryFertTitle}>
                      {primaryFertIcon} {primaryFertDisplay}
                    </span>
                    <span className="panel-row-freq">{activePlant.fertFreqDays[0]}-{activePlant.fertFreqDays[1]}d</span>
                  </div>
                  <div className={`panel-row-status ${getStatusColorClass(fertUrgency.status)}`}>
                    {getStatusText(fertUrgency.daysUntil, fertUrgency.status)}
                  </div>
                </div>
              </div>

              {activePlant.fertFreqDays2 && isFert2Enabled && fert2Urgency && (
                <div className="panel-row">
                  <div className="panel-row-header">
                    <div className="panel-row-left">
                      <span className="panel-fert-name" title={secondaryFertDisplay}>
                        {secondaryFertIcon} {secondaryFertDisplay}
                      </span>
                      <span className="panel-row-freq">{activePlant.fertFreqDays2[0]}-{activePlant.fertFreqDays2[1]}d</span>
                    </div>
                    <div className={`panel-row-status ${getStatusColorClass(fert2Urgency.status)}`}>
                      {getStatusText(fert2Urgency.daysUntil, fert2Urgency.status)}
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* BACK OF CARD */}
        <div className="flip-card-back" onClick={() => setFlipped(false)}>
          {/* Top-Right Action Icons on Backside */}
          <div className="back-top-actions" onClick={e => e.stopPropagation()}>
            {isDeleted ? (
              <>
                <button
                  type="button"
                  className="back-icon-btn btn-restore-icon"
                  title="Restore Plant"
                  onClick={() => onRestore?.(plant)}
                >
                  ♻️
                </button>
                <button
                  type="button"
                  className="back-icon-btn btn-perm-delete-icon"
                  title="Delete Permanently"
                  onClick={() => onPermanentDelete?.(plant)}
                >
                  ❌
                </button>
              </>
            ) : (
              onDelete && (
                <button
                  type="button"
                  className="back-icon-btn btn-delete-icon"
                  title="Delete Plant"
                  onClick={() => onDelete(plant)}
                >
                  🗑️
                </button>
              )
            )}
          </div>

          <div className="back-scroll-area">
            
            <div className="back-metadata-grid">
              {onUpdateNickname && (
                <div className="meta-item full-width" onClick={e => e.stopPropagation()}>
                  <span className="meta-label">🏷️ Nickname / Room Label</span>
                  <div className="card-nickname-row">
                    <input
                      type="text"
                      className="card-nickname-input"
                      placeholder={`Optional label for ${plant.name} (e.g. Living Room)`}
                      value={nicknameDraft}
                      maxLength={40}
                      onChange={e => {
                        setNicknameDraft(e.target.value);
                        setNicknameSaved(false);
                      }}
                      onKeyDown={e => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          onUpdateNickname(plant.id, nicknameDraft);
                          setNicknameSaved(true);
                        }
                      }}
                    />
                    <button
                      type="button"
                      className="card-nickname-btn"
                      onClick={() => {
                        onUpdateNickname(plant.id, nicknameDraft);
                        setNicknameSaved(true);
                      }}
                      disabled={nicknameDraft.trim() === (plant.nickname || '')}
                    >
                      {nicknameSaved && nicknameDraft.trim() === (plant.nickname || '') ? '✓' : 'Save'}
                    </button>
                    {plant.nickname && (
                      <button
                        type="button"
                        className="card-nickname-clear-btn"
                        title="Clear nickname"
                        onClick={() => {
                          setNicknameDraft('');
                          onUpdateNickname(plant.id, '');
                          setNicknameSaved(false);
                        }}
                      >
                        Clear
                      </button>
                    )}
                  </div>
                </div>
              )}

              {activePlant.lightRequirements && (
                <div className="meta-item full-width">
                  <span className="meta-label">☀️ Light</span>
                  <span className="meta-val">{activePlant.lightRequirements}</span>
                </div>
              )}
              
              {plant.bestTimeToPlantSeed && (
                <div className="meta-item">
                  <span className="meta-label">🌱 Seed</span>
                  <span className="meta-val">{plant.bestTimeToPlantSeed}</span>
                </div>
              )}
              {plant.bestTimeToTransplant && (
                <div className="meta-item">
                  <span className="meta-label">🪴 Transplant</span>
                  <span className="meta-val">{plant.bestTimeToTransplant}</span>
                </div>
              )}
              {plant.bloomingSeason && (
                <div className="meta-item">
                  <span className="meta-label">🌺 Blooms</span>
                  <span className="meta-val">{plant.bloomingSeason}</span>
                </div>
              )}
              {plant.fruitingSeason && (
                <div className="meta-item">
                  <span className="meta-label">🍅 Fruits</span>
                  <span className="meta-val">{plant.fruitingSeason}</span>
                </div>
              )}
              {plant.seedToFruitTime && (
                <div className="meta-item full-width">
                  <span className="meta-label">⏱️ Seed to Harvest</span>
                  <span className="meta-val">{plant.seedToFruitTime}</span>
                </div>
              )}

              {onToggleGroup && (
                <div className="meta-item full-width">
                  <span className="meta-label">📍 Environment &amp; Location</span>
                  <div className="meta-val-block">
                    <div className="pot-type-selector env-type-selector" onClick={e => e.stopPropagation()}>
                      <button
                        type="button"
                        className={`pot-selector-btn ${currentGroup === 'indoor' ? 'active' : ''}`}
                        onClick={() => onToggleGroup(plant.id, 'indoor')}
                      >
                        🏠 Indoor
                      </button>
                      <button
                        type="button"
                        className={`pot-selector-btn ${currentGroup === 'outdoor-potted' ? 'active' : ''}`}
                        onClick={() => onToggleGroup(plant.id, 'outdoor-potted')}
                      >
                        🪴 Potted
                      </button>
                      <button
                        type="button"
                        className={`pot-selector-btn ${currentGroup === 'outdoor-garden' ? 'active' : ''}`}
                        onClick={() => onToggleGroup(plant.id, 'outdoor-garden')}
                      >
                        🌾 Garden
                      </button>
                    </div>
                    {plant.variants && activePlant.suitability && (
                      <>
                        <span
                          className={`meta-pill ${
                            activePlant.suitability === 'ideal'
                              ? 'meta-pill-ideal'
                              : activePlant.suitability === 'possible'
                              ? 'meta-pill-caution'
                              : 'meta-pill-never'
                          }`}
                        >
                          {activePlant.suitability === 'ideal' && '✅ Ideal Environment'}
                          {activePlant.suitability === 'possible' && '⚠️ Possible with Extra Care'}
                          {activePlant.suitability === 'not-recommended' && '⛔ Not Recommended Here'}
                        </span>
                        {activePlant.warning && (
                          <span className="meta-subtext">{activePlant.warning}</span>
                        )}
                      </>
                    )}
                  </div>
                </div>
              )}

              {currentGroup !== 'outdoor-garden' && activePlant.selfWatering && (
                <div className="meta-item full-width">
                  <span className="meta-label">🪴 Pot Type &amp; Selection</span>
                  <div className="meta-val-block">
                    <span className={`meta-pill meta-pill-${activePlant.selfWatering}`}>
                      {activePlant.selfWatering === 'never' && '⛔ Standard Pot Only (No Self-Water)'}
                      {activePlant.selfWatering === 'caution' && '⚠️ Caution with Self-Watering'}
                      {activePlant.selfWatering === 'ideal' && '✅ Great for Self-Watering'}
                    </span>
                    {activePlant.selfWateringNote && (
                      <span className="meta-subtext">{activePlant.selfWateringNote}</span>
                    )}
                    {canSelfWater && onTogglePotType && (
                      <div className="pot-type-selector" onClick={e => e.stopPropagation()}>
                        <button
                          type="button"
                          className={`pot-selector-btn ${!isSelfWateringActive ? 'active' : ''}`}
                          onClick={() => onTogglePotType(plant.id, 'standard')}
                        >
                          🪴 Standard Pot
                        </button>
                        <button
                          type="button"
                          className={`pot-selector-btn ${isSelfWateringActive ? 'active' : ''}`}
                          onClick={() => onTogglePotType(plant.id, 'self-watering')}
                        >
                          💧 Self-Watering Pot
                        </button>
                      </div>
                    )}
                    {isSelfWateringActive && activePlant.selfWaterFreqDays && (
                      <span className="meta-subtext self-water-freq-note">
                        💧 Reservoir refill interval: every {activePlant.selfWaterFreqDays[0]}-{activePlant.selfWaterFreqDays[1]} days.
                      </span>
                    )}
                  </div>
                </div>
              )}

              {(currentGroup === 'outdoor-potted' || currentGroup === 'outdoor-garden') && activePlant.waterFreqDays && (
                <div className="meta-item full-width">
                  <span className="meta-label">
                    {currentGroup === 'outdoor-garden' ? '💧 Garden Water Tracking' : '💧 Outdoor Water Tracking'}
                  </span>
                  <div className="meta-val-block">
                    <span className="meta-subtext">
                      {effectiveWaterTracking
                        ? `Tracking schedule: water every ${activePlant.waterFreqDays[0]}-${activePlant.waterFreqDays[1]} days.`
                        : 'Water tracking is off (weather/rain/drip-fed).'}
                    </span>
                    {onToggleWaterTracking && (
                      <div className="pot-type-selector" onClick={e => e.stopPropagation()}>
                        <button
                          type="button"
                          className={`pot-selector-btn ${!effectiveWaterTracking ? 'active' : ''}`}
                          onClick={() => onToggleWaterTracking(plant.id, false)}
                        >
                          ⏸️ Off (Untracked)
                        </button>
                        <button
                          type="button"
                          className={`pot-selector-btn ${effectiveWaterTracking ? 'active' : ''}`}
                          onClick={() => onToggleWaterTracking(plant.id, true)}
                        >
                          💧 On (Track Schedule)
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {activePlant.soilType && (
                <div className="meta-item full-width">
                  <span className="meta-label">🌱 Soil Mix</span>
                  <span className="meta-val">{activePlant.soilType}</span>
                </div>
              )}

              {currentGroup !== 'outdoor-garden' && activePlant.pebbleRule && (
                <div className="meta-item full-width">
                  <span className="meta-label">🪨 Pebbles / Top Dressing</span>
                  <span className="meta-val">{activePlant.pebbleRule}</span>
                </div>
              )}

              <div className="meta-item full-width">
                <span className="meta-label">
                  🧪 Primary Fertilizer (Every {activePlant.fertFreqDays[0]}-{activePlant.fertFreqDays[1]}d)
                </span>
                <div className="meta-val-block">
                  <span className="meta-val">
                    Ideal: {activePlant.fertRecommendation}
                    {activePlant.altFertilizers && activePlant.altFertilizers.length > 0
                      ? ` • Also good: ${activePlant.altFertilizers.join(', ')}`
                      : ''}
                  </span>
                  {fertMatch?.configured && fertMatch.primary.applicableOwned.length > 0 && onSelectPreferredFert && (
                    <div className="fert-card-selector" onClick={e => e.stopPropagation()}>
                      <span className="meta-subtext">Choose from your cabinet (A or B):</span>
                      <div className="pot-type-selector fert-radio-group" role="radiogroup" aria-label="Primary fertilizer from cabinet">
                        {fertMatch.primary.applicableOwned.map(opt => {
                          const isSelected = fertMatch.primary.activeDisplayName === opt.name;
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              role="radio"
                              aria-checked={isSelected}
                              className={`pot-selector-btn fert-radio-pill ${isSelected ? 'active' : ''}`}
                              onClick={() => onSelectPreferredFert(plant.id, opt.name)}
                            >
                              {isSelected ? '●' : '○'} {opt.name}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                  {fertMatch?.configured && fertMatch.primary.status === 'missing' && (
                    <span className="meta-pill meta-pill-caution">
                      🛒 Not in your cabinet — recommended: {activePlant.fertRecommendation}
                    </span>
                  )}
                </div>
              </div>

              {activePlant.fertFreqDays2 && activePlant.fertRecommendation2 && (
                <div className="meta-item full-width">
                  <span className="meta-label">
                    🧪 Secondary Booster (A + B • Every {activePlant.fertFreqDays2[0]}-{activePlant.fertFreqDays2[1]}d)
                  </span>
                  <div className="meta-val-block">
                    <span className="meta-val">Ideal: {activePlant.fertRecommendation2}</span>
                    {onToggleTrackFert2 && (
                      <div className="pot-type-selector" onClick={e => e.stopPropagation()}>
                        <button
                          type="button"
                          className={`pot-selector-btn ${isFert2Enabled ? 'active' : ''}`}
                          onClick={() => onToggleTrackFert2(plant.id, true)}
                        >
                          ✅ Track Booster
                        </button>
                        <button
                          type="button"
                          className={`pot-selector-btn ${!isFert2Enabled ? 'active' : ''}`}
                          onClick={() => onToggleTrackFert2(plant.id, false)}
                        >
                          ⏸️ Skip Booster
                        </button>
                      </div>
                    )}
                    {isFert2Enabled &&
                      fertMatch?.configured &&
                      fertMatch.secondary &&
                      fertMatch.secondary.applicableOwned.length > 0 &&
                      onSelectPreferredFert2 && (
                        <div className="fert-card-selector" onClick={e => e.stopPropagation()}>
                          <span className="meta-subtext">Booster from your cabinet:</span>
                          <div className="pot-type-selector fert-radio-group" role="radiogroup" aria-label="Secondary booster from cabinet">
                            {fertMatch.secondary.applicableOwned.map(opt => {
                              const isSelected = fertMatch.secondary!.activeDisplayName === opt.name;
                              return (
                                <button
                                  key={opt.id}
                                  type="button"
                                  role="radio"
                                  aria-checked={isSelected}
                                  className={`pot-selector-btn fert-radio-pill ${isSelected ? 'active' : ''}`}
                                  onClick={() => onSelectPreferredFert2(plant.id, opt.name)}
                                >
                                  {isSelected ? '●' : '○'} {opt.name}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      )}
                    {isFert2Enabled && fertMatch?.configured && fertMatch.secondary?.status === 'missing' && (
                      <span className="meta-pill meta-pill-caution">
                        🛒 Not in your cabinet — recommended: {activePlant.fertRecommendation2}
                      </span>
                    )}
                  </div>
                </div>
              )}
            </div>

            <div className="back-notes-container">
              <span className="meta-label" style={{ marginBottom: '0.4rem', display: 'block' }}>📝 Care Notes</span>
              {activePlant.notes.length > 0 ? (
                <ul className="back-notes-clean">
                  {activePlant.notes.map((n, i) => <li key={i}>{n}</li>)}
                </ul>
              ) : (
                <span className="meta-val" style={{ color: 'var(--text-muted)' }}>No special notes.</span>
              )}
            </div>
          </div>
        </div>

      </div>
    </div>
  );
}
