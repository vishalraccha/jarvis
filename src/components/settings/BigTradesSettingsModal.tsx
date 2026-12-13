/**
 * Simple Institutional Big Trades Settings Modal
 * Clean single-panel layout: Enable, Auto/Manual Filter, Mode, Colors, Size & Opacity.
 */

import React from 'react';
import { X, RotateCcw, CircleDot, AlertTriangle } from 'lucide-react';
import {
  BigTradeInstrumentSettings,
  BigTradeIntensity,
  BigTradesSettings,
  DataSourceCapabilityInfo,
  DEFAULT_BIG_TRADE_INSTRUMENT_SETTINGS,
  resolveInstrumentBigTradeSettings,
  ThresholdDiagnostics,
} from '../../types/bigTrades';
import { normalizeBigTradeInstrumentKey } from '../../services/bigTrades/DataSourceCapabilities';

interface BigTradesSettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  instrumentSymbol: string;
  settings: BigTradesSettings;
  capability: DataSourceCapabilityInfo;
  diagnostics: ThresholdDiagnostics;
  onChange: (updated: BigTradesSettings) => void;
  onLoadHistoricalRange?: (days: number) => void;
}

export const BigTradesSettingsModal: React.FC<BigTradesSettingsModalProps> = ({
  isOpen,
  onClose,
  instrumentSymbol,
  settings,
  capability,
  diagnostics,
  onChange,
}) => {
  if (!isOpen) return null;

  const instKey = normalizeBigTradeInstrumentKey(instrumentSymbol);
  const current: BigTradeInstrumentSettings = resolveInstrumentBigTradeSettings(settings, instKey);
  const isAuto = current.filterMode === 'auto';

  const updateInstrumentPatch = (patch: Partial<BigTradeInstrumentSettings>) => {
    const nextInstConfig = { ...current, ...patch };
    onChange({
      ...settings,
      ...nextInstConfig,
      perInstrument: {
        ...(settings.perInstrument || {}),
        [instKey]: nextInstConfig,
      },
    });
  };

  const resetInstrument = () => {
    const resetInst: BigTradeInstrumentSettings = {
      ...DEFAULT_BIG_TRADE_INSTRUMENT_SETTINGS,
      enabled: current.enabled,
    };
    onChange({
      ...settings,
      ...resetInst,
      perInstrument: {
        ...(settings.perInstrument || {}),
        [instKey]: resetInst,
      },
    });
  };

  const statusColor =
    capability.status === 'VERIFIED TRADE DATA'
      ? '#34d399'
      : capability.status === 'UNAVAILABLE'
        ? '#f87171'
        : '#fbbf24';

  const inputStyle: React.CSSProperties = {
    width: '100%',
    padding: '5px 8px',
    borderRadius: 4,
    border: '1px solid rgba(255,255,255,0.12)',
    background: 'rgba(15,23,42,0.85)',
    color: '#f1f5f9',
    fontSize: 11.5,
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div
        className="modal-content"
        onClick={(e) => e.stopPropagation()}
        style={{ width: '100%', maxWidth: 420, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}
      >
        {/* Header */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '11px 15px',
            borderBottom: '1px solid rgba(255, 255, 255, 0.08)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
            <CircleDot size={15} style={{ color: '#00e5c8' }} />
            <span style={{ fontSize: 12.5, fontWeight: 700, color: '#f1f5f9' }}>
              BIG TRADES • {capability.canonicalSymbol}
            </span>
          </div>
          <button onClick={onClose} style={{ background: 'none', border: 'none', color: '#94a3b8', cursor: 'pointer' }}>
            <X size={16} />
          </button>
        </div>

        {/* Body */}
        <div style={{ padding: 15, display: 'flex', flexDirection: 'column', gap: 12 }}>
          {/* Compact Data Source & Threshold Status */}
          {capability.status === 'UNAVAILABLE' ? (
            <div style={{ display: 'flex', alignItems: 'flex-start', gap: 7, padding: '7px 9px', borderRadius: 5, background: 'rgba(248, 113, 113, 0.1)', border: '1px solid rgba(248, 113, 113, 0.25)', fontSize: 10.5, color: '#fca5a5', lineHeight: 1.4 }}>
              <AlertTriangle size={14} style={{ flexShrink: 0, marginTop: 1 }} />
              <span>{capability.reason}</span>
            </div>
          ) : (
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '6px 10px', borderRadius: 5, background: 'rgba(15,23,42,0.7)', border: '1px solid rgba(56,189,248,0.18)', fontSize: 11 }}>
              <span style={{ color: statusColor, fontWeight: 700 }}>{capability.providerLabel}</span>
              <span style={{ color: '#cbd5e1' }}>
                Min: <strong style={{ color: '#00e5c8' }}>{diagnostics.calculatedMinimum} {diagnostics.unitLabel}</strong>
              </span>
            </div>
          )}

          {/* Master Toggle */}
          <label style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '7px 10px', borderRadius: 5, background: 'rgba(0, 229, 200, 0.06)', border: '1px solid rgba(0, 229, 200, 0.2)', cursor: 'pointer' }}>
            <span style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, fontWeight: 700, color: '#00e5c8' }}>
              <input
                type="checkbox"
                checked={current.enabled}
                onChange={(e) => updateInstrumentPatch({ enabled: e.target.checked })}
                style={{ accentColor: '#00e5c8', width: 14, height: 14 }}
              />
              Show Live Big Trades
            </span>
            <span style={{ fontSize: 10, fontWeight: 700, color: current.enabled ? '#34d399' : '#64748b' }}>
              {current.enabled ? 'ON' : 'OFF'}
            </span>
          </label>

          {/* Filter Mode & Sensitivity */}
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1.3fr', gap: 10 }}>
            <div>
              <label style={{ fontSize: 10.5, color: '#94a3b8', display: 'block', marginBottom: 4 }}>Filter</label>
              <select
                value={current.filterMode}
                onChange={(e) => updateInstrumentPatch({ filterMode: e.target.value as 'auto' | 'manual' })}
                style={inputStyle}
              >
                <option value="auto">Auto Filter</option>
                <option value="manual">Manual</option>
              </select>
            </div>
            <div>
              <label style={{ fontSize: 10.5, color: '#94a3b8', display: 'block', marginBottom: 4 }}>
                {isAuto ? 'Sensitivity' : `Min Volume (${capability.unitLabel})`}
              </label>
              {isAuto ? (
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 4 }}>
                  {(['low', 'medium', 'strong'] as BigTradeIntensity[]).map((lvl) => (
                    <button
                      key={lvl}
                      onClick={() => updateInstrumentPatch({ intensity: lvl })}
                      style={{
                        padding: '5px 4px',
                        borderRadius: 4,
                        fontSize: 10.5,
                        fontWeight: 700,
                        border: current.intensity === lvl ? '1px solid #00e5c8' : '1px solid rgba(255,255,255,0.1)',
                        background: current.intensity === lvl ? 'rgba(0, 229, 200, 0.16)' : 'rgba(255,255,255,0.03)',
                        color: current.intensity === lvl ? '#00e5c8' : '#cbd5e1',
                        cursor: 'pointer',
                        textTransform: 'uppercase',
                      }}
                    >
                      {lvl}
                    </button>
                  ))}
                </div>
              ) : (
                <input
                  type="number"
                  min={0}
                  step="any"
                  value={current.manualMinVolume}
                  onChange={(e) => updateInstrumentPatch({ manualMinVolume: Math.max(0, parseFloat(e.target.value) || 0) })}
                  style={inputStyle}
                />
              )}
            </div>
          </div>

          {/* Calculation Mode + Max Volume when Manual */}
          <div style={{ display: 'grid', gridTemplateColumns: isAuto ? '1fr' : '1fr 1fr', gap: 10 }}>
            <div>
              <label style={{ fontSize: 10.5, color: '#94a3b8', display: 'block', marginBottom: 4 }}>Trade Grouping</label>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
                {(['cumulative', 'separate'] as const).map((mode) => (
                  <button
                    key={mode}
                    onClick={() => updateInstrumentPatch({ calculationMode: mode })}
                    style={{
                      padding: '5px 8px',
                      borderRadius: 4,
                      fontSize: 11,
                      fontWeight: 600,
                      border: current.calculationMode === mode ? '1px solid #38bdf8' : '1px solid rgba(255,255,255,0.1)',
                      background: current.calculationMode === mode ? 'rgba(56, 189, 248, 0.14)' : 'rgba(255,255,255,0.03)',
                      color: current.calculationMode === mode ? '#38bdf8' : '#cbd5e1',
                      cursor: 'pointer',
                    }}
                  >
                    {mode === 'cumulative' ? 'Cumulative' : 'Separate Fills'}
                  </button>
                ))}
              </div>
            </div>
            {!isAuto && (
              <div>
                <label style={{ fontSize: 10.5, color: '#94a3b8', display: 'block', marginBottom: 4 }}>Max Volume (0 = ∞)</label>
                <input
                  type="number"
                  min={0}
                  step="any"
                  value={current.manualMaxVolume}
                  onChange={(e) => updateInstrumentPatch({ manualMaxVolume: Math.max(0, parseFloat(e.target.value) || 0) })}
                  style={inputStyle}
                />
              </div>
            )}
          </div>

          {/* Visual Appearance */}
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <div>
              <label style={{ fontSize: 10.5, color: '#94a3b8' }}>Bubble Size: {current.bubbleScale.toFixed(1)}×</label>
              <input type="range" min={0.5} max={2.0} step={0.1} value={current.bubbleScale} onChange={(e) => updateInstrumentPatch({ bubbleScale: parseFloat(e.target.value) })} style={{ width: '100%' }} />
            </div>
            <div>
              <label style={{ fontSize: 10.5, color: '#94a3b8' }}>Opacity: {Math.round(current.opacity * 100)}%</label>
              <input type="range" min={0.2} max={1.0} step={0.05} value={current.opacity} onChange={(e) => updateInstrumentPatch({ opacity: parseFloat(e.target.value) })} style={{ width: '100%' }} />
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <input type="color" value={current.askColor} onChange={(e) => updateInstrumentPatch({ askColor: e.target.value })} style={{ width: 28, height: 24, border: 'none', background: 'transparent', cursor: 'pointer' }} />
              <span style={{ fontSize: 11, color: '#cbd5e1' }}>Buy Color</span>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <input type="color" value={current.bidColor} onChange={(e) => updateInstrumentPatch({ bidColor: e.target.value })} style={{ width: 28, height: 24, border: 'none', background: 'transparent', cursor: 'pointer' }} />
              <span style={{ fontSize: 11, color: '#cbd5e1' }}>Sell Color</span>
            </div>
          </div>

          <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap' }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 11, color: '#e2e8f0', cursor: 'pointer' }}>
              <input type="checkbox" checked={current.showNumericalValues} onChange={(e) => updateInstrumentPatch({ showNumericalValues: e.target.checked })} />
              Volume Labels
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 11, color: '#e2e8f0', cursor: 'pointer' }}>
              <input type="checkbox" checked={current.hollowMarkers} onChange={(e) => updateInstrumentPatch({ hollowMarkers: e.target.checked })} />
              Hollow Rings
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 11, color: '#e2e8f0', cursor: 'pointer' }}>
              <input type="checkbox" checked={current.volumeDotsEnabled} onChange={(e) => updateInstrumentPatch({ volumeDotsEnabled: e.target.checked })} />
              Volume Dots
            </label>
          </div>
        </div>

        {/* Footer */}
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            padding: '10px 15px',
            borderTop: '1px solid rgba(255,255,255,0.08)',
            background: 'rgba(2,6,23,0.4)',
          }}
        >
          <button
            onClick={resetInstrument}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 5,
              padding: '5px 10px',
              fontSize: 11,
              background: 'rgba(255, 255, 255, 0.05)',
              color: '#94a3b8',
              border: '1px solid rgba(255, 255, 255, 0.1)',
              borderRadius: 4,
              cursor: 'pointer',
            }}
          >
            <RotateCcw size={12} />
            Reset
          </button>
          <button
            onClick={onClose}
            style={{
              padding: '5px 16px',
              fontSize: 11.5,
              fontWeight: 700,
              background: '#00b4d8',
              color: '#020617',
              border: 'none',
              borderRadius: 4,
              cursor: 'pointer',
            }}
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
