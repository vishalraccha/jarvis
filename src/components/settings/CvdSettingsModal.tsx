/**
 * Institutional Cumulative Volume Delta (CVD) Settings Modal
 * Covers Visualization, Split Buyers/Sellers, 9 Session & Reset Modes,
 * Volume/Method/Resolution Filters, Divergence Detection, and Alerts.
 */

import React, { useState } from 'react';
import { X, RotateCcw, Activity, Sliders, Clock, GitCompare, Bell, AlertTriangle } from 'lucide-react';
import {
  CvdCapabilityInfo,
  CvdClassificationMethod,
  CvdLowerTimeframeResolution,
  CvdResetMode,
  CvdSettings,
  CvdSplitDisplayMode,
  CvdUnknownHandling,
  CvdVisualizationMode,
  DEFAULT_CVD_SETTINGS,
} from '../../types/cvd';

interface CvdSettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  settings: CvdSettings;
  capability: CvdCapabilityInfo;
  onChange: (updated: CvdSettings) => void;
  onManualReset?: () => void;
}

type CvdTab = 'display' | 'session' | 'filters' | 'divergence' | 'alerts';

export const CvdSettingsModal: React.FC<CvdSettingsModalProps> = ({
  isOpen,
  onClose,
  settings,
  capability,
  onChange,
  onManualReset,
}) => {
  const [tab, setTab] = useState<CvdTab>('display');

  if (!isOpen) return null;

  const patch = (p: Partial<CvdSettings>) => onChange({ ...settings, ...p });

  const inputStyle: React.CSSProperties = {
    width: '100%',
    padding: '5px 8px',
    borderRadius: 4,
    border: '1px solid rgba(255,255,255,0.12)',
    background: 'rgba(15,23,42,0.85)',
    color: '#f1f5f9',
    fontSize: 11.5,
  };

  const tabBtn = (id: CvdTab, label: string, icon: React.ReactNode) => {
    const active = tab === id;
    return (
      <button
        key={id}
        onClick={() => setTab(id)}
        style={{
          flex: 1,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 5,
          padding: '7px 6px',
          fontSize: 11,
          fontWeight: active ? 700 : 500,
          border: 'none',
          borderBottom: active ? '2px solid #38bdf8' : '2px solid transparent',
          background: active ? 'rgba(56, 189, 248, 0.08)' : 'transparent',
          color: active ? '#38bdf8' : '#94a3b8',
          cursor: 'pointer',
          whiteSpace: 'nowrap',
        }}
      >
        {icon}
        {label}
      </button>
    );
  };

  const qualityColor =
    capability.dataQualityLabel === 'ACTUAL AGGRESSOR DATA'
      ? '#34d399'
      : capability.dataQualityLabel === 'UNAVAILABLE'
        ? '#f87171'
        : '#fbbf24';

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div
        className="modal-content"
        onClick={(e) => e.stopPropagation()}
        style={{ width: '100%', maxWidth: 540, maxHeight: '88vh', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '12px 16px', borderBottom: '1px solid rgba(255,255,255,0.08)' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Activity size={16} style={{ color: '#38bdf8' }} />
            <span style={{ fontSize: 13, fontWeight: 700, color: '#f1f5f9' }}>
              CUMULATIVE VOLUME DELTA (CVD) — {capability.canonicalSymbol}
            </span>
          </div>
          <button onClick={onClose} style={{ background: 'none', border: 'none', color: '#94a3b8', cursor: 'pointer' }}>
            <X size={16} />
          </button>
        </div>

        {/* Data Quality Honesty Strip */}
        <div style={{ padding: '9px 16px', borderBottom: '1px solid rgba(255,255,255,0.06)', background: 'rgba(255,255,255,0.02)' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 11 }}>
            <span style={{ fontWeight: 700, color: qualityColor }}>{capability.dataQualityLabel}</span>
            <span style={{ color: '#94a3b8' }}>Source: <strong style={{ color: '#e2e8f0' }}>{capability.providerLabel}</strong></span>
          </div>
          {capability.dataQualityLabel === 'UNAVAILABLE' && (
            <div style={{ display: 'flex', alignItems: 'flex-start', gap: 6, marginTop: 6, padding: '6px 8px', borderRadius: 4, background: 'rgba(248,113,113,0.1)', color: '#fca5a5', fontSize: 10.5 }}>
              <AlertTriangle size={13} style={{ flexShrink: 0, marginTop: 1 }} />
              <span>{capability.reason}</span>
            </div>
          )}
        </div>

        {/* Tabs */}
        <div style={{ display: 'flex', borderBottom: '1px solid rgba(255,255,255,0.08)', background: 'rgba(2,6,23,0.4)' }}>
          {tabBtn('display', 'Display', <Activity size={12} />)}
          {tabBtn('session', 'Reset', <Clock size={12} />)}
          {tabBtn('filters', 'Method & Filter', <Sliders size={12} />)}
          {tabBtn('divergence', 'Divergence', <GitCompare size={12} />)}
          {tabBtn('alerts', 'Alerts', <Bell size={12} />)}
        </div>

        <div style={{ padding: 16, overflowY: 'auto', flex: 1, display: 'flex', flexDirection: 'column', gap: 12 }}>
          {tab === 'display' && (
            <>
              <label style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '7px 10px', borderRadius: 5, background: 'rgba(56, 189, 248, 0.06)', border: '1px solid rgba(56, 189, 248, 0.2)', cursor: 'pointer' }}>
                <span style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, fontWeight: 700, color: '#38bdf8' }}>
                  <input type="checkbox" checked={settings.enabled} onChange={(e) => patch({ enabled: e.target.checked })} />
                  Enable Independent CVD Panel
                </span>
                <span style={{ fontSize: 10, fontWeight: 700, color: settings.enabled ? '#34d399' : '#64748b' }}>{settings.enabled ? 'ACTIVE' : 'OFF'}</span>
              </label>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                <div>
                  <label style={{ fontSize: 10.5, color: '#94a3b8' }}>Visualization Mode</label>
                  <select value={settings.visualizationMode} onChange={(e) => patch({ visualizationMode: e.target.value as CvdVisualizationMode })} style={inputStyle}>
                    <option value="line">CVD Line</option>
                    <option value="bars">CVD Bars / Histogram</option>
                    <option value="candles">CVD Candles (OHLC)</option>
                  </select>
                </div>
                <div>
                  <label style={{ fontSize: 10.5, color: '#94a3b8' }}>Buy / Sell Split Display</label>
                  <select value={settings.splitMode} onChange={(e) => patch({ splitMode: e.target.value as CvdSplitDisplayMode })} style={inputStyle}>
                    <option value="combined">Combined Net CVD</option>
                    <option value="split_lines">Separate Buyer / Seller Lines</option>
                    <option value="split_histogram">Split Buyer / Seller Histogram</option>
                  </select>
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 10 }}>
                <div>
                  <label style={{ fontSize: 10.5, color: '#94a3b8' }}>Positive / Rising</label>
                  <input type="color" value={settings.positiveColor} onChange={(e) => patch({ positiveColor: e.target.value })} style={{ width: '100%', height: 28, border: 'none', background: 'transparent' }} />
                </div>
                <div>
                  <label style={{ fontSize: 10.5, color: '#94a3b8' }}>Negative / Falling</label>
                  <input type="color" value={settings.negativeColor} onChange={(e) => patch({ negativeColor: e.target.value })} style={{ width: '100%', height: 28, border: 'none', background: 'transparent' }} />
                </div>
                <div>
                  <label style={{ fontSize: 10.5, color: '#94a3b8' }}>Neutral / Flat</label>
                  <input type="color" value={settings.neutralColor} onChange={(e) => patch({ neutralColor: e.target.value })} style={{ width: '100%', height: 28, border: 'none', background: 'transparent' }} />
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 10 }}>
                <div>
                  <label style={{ fontSize: 10.5, color: '#94a3b8' }}>Line Width: {settings.lineWidth}px</label>
                  <input type="range" min={1} max={4} step={0.5} value={settings.lineWidth} onChange={(e) => patch({ lineWidth: parseFloat(e.target.value) })} style={{ width: '100%' }} />
                </div>
                <div>
                  <label style={{ fontSize: 10.5, color: '#94a3b8' }}>Smooth Period ({settings.smoothingPeriod})</label>
                  <input type="number" min={2} max={50} value={settings.smoothingPeriod} onChange={(e) => patch({ smoothingPeriod: Math.max(2, parseInt(e.target.value, 10) || 5) })} style={inputStyle} />
                </div>
                <div>
                  <label style={{ fontSize: 10.5, color: '#94a3b8' }}>Custom Level</label>
                  <input type="number" placeholder="Optional" value={settings.customReferenceLevel ?? ''} onChange={(e) => patch({ customReferenceLevel: e.target.value === '' ? null : parseFloat(e.target.value) })} style={inputStyle} />
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11, color: '#cbd5e1' }}>
                  <input type="checkbox" checked={settings.smoothingEnabled} onChange={(e) => patch({ smoothingEnabled: e.target.checked })} />
                  Smoothing Overlay
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11, color: '#cbd5e1' }}>
                  <input type="checkbox" checked={settings.showZeroLine} onChange={(e) => patch({ showZeroLine: e.target.checked })} />
                  Show Zero Reference Line
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11, color: '#cbd5e1' }}>
                  <input type="checkbox" checked={settings.showReferenceLevels} onChange={(e) => patch({ showReferenceLevels: e.target.checked })} />
                  Session High / Low / Prev Close
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11, color: '#cbd5e1' }}>
                  <input type="checkbox" checked={settings.symmetricalScale} onChange={(e) => patch({ symmetricalScale: e.target.checked })} />
                  Symmetrical Scale
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11, color: '#cbd5e1' }}>
                  <input type="checkbox" checked={settings.includeZero} onChange={(e) => patch({ includeZero: e.target.checked })} />
                  Always Include Zero
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11, color: '#cbd5e1' }}>
                  <input type="checkbox" checked={settings.compactScale} onChange={(e) => patch({ compactScale: e.target.checked })} />
                  Compact Numbers (K / M)
                </label>
              </div>
            </>
          )}

          {tab === 'session' && (
            <>
              <div>
                <label style={{ fontSize: 10.5, color: '#94a3b8' }}>Anchor & Reset Frequency</label>
                <select value={settings.resetMode} onChange={(e) => patch({ resetMode: e.target.value as CvdResetMode })} style={inputStyle}>
                  <option value="session">Current Trading Session (Instrument Schedule)</option>
                  <option value="continuous">No Reset / Continuous</option>
                  <option value="daily">Daily</option>
                  <option value="weekly">Weekly</option>
                  <option value="monthly">Monthly</option>
                  <option value="custom_session">Custom Session Window</option>
                  <option value="custom_anchor">Custom Anchor Timestamp</option>
                  <option value="visible_range">Visible Chart Range</option>
                  <option value="manual">Manual Reset Point</option>
                </select>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 10 }}>
                <div>
                  <label style={{ fontSize: 10.5, color: '#94a3b8' }}>Timezone</label>
                  <select value={settings.timezone} onChange={(e) => patch({ timezone: e.target.value })} style={inputStyle}>
                    <option value="UTC">UTC</option>
                    <option value="America/New_York">America/New_York (ET)</option>
                    <option value="Europe/London">Europe/London</option>
                    <option value="Asia/Tokyo">Asia/Tokyo</option>
                    <option value="Asia/Kolkata">Asia/Kolkata (IST)</option>
                  </select>
                </div>
                <div>
                  <label style={{ fontSize: 10.5, color: '#94a3b8' }}>Session Start</label>
                  <input type="time" value={settings.sessionStartTime} onChange={(e) => patch({ sessionStartTime: e.target.value })} style={inputStyle} />
                </div>
                <div>
                  <label style={{ fontSize: 10.5, color: '#94a3b8' }}>Session End</label>
                  <input type="time" value={settings.sessionEndTime} onChange={(e) => patch({ sessionEndTime: e.target.value })} style={inputStyle} />
                </div>
              </div>

              {settings.resetMode === 'custom_anchor' && (
                <div>
                  <label style={{ fontSize: 10.5, color: '#94a3b8' }}>Custom Anchor Timestamp (ms or ISO date)</label>
                  <input
                    type="datetime-local"
                    value={settings.customAnchorTimestampMs ? new Date(settings.customAnchorTimestampMs).toISOString().slice(0, 16) : ''}
                    onChange={(e) => patch({ customAnchorTimestampMs: e.target.value ? new Date(e.target.value).getTime() : null })}
                    style={inputStyle}
                  />
                </div>
              )}

              <button
                onClick={() => onManualReset ? onManualReset() : patch({ resetMode: 'manual', manualResetTimestampMs: Date.now() })}
                style={{ padding: '7px 12px', borderRadius: 4, border: '1px solid #38bdf8', background: 'rgba(56,189,248,0.14)', color: '#38bdf8', fontSize: 11.5, fontWeight: 700, cursor: 'pointer', alignSelf: 'flex-start' }}
              >
                Reset CVD to Zero Now
              </button>
            </>
          )}

          {tab === 'filters' && (
            <>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                <div>
                  <label style={{ fontSize: 10.5, color: '#94a3b8' }}>Classification Method</label>
                  <select value={settings.preferredMethod} onChange={(e) => patch({ preferredMethod: e.target.value as 'auto' | CvdClassificationMethod })} style={inputStyle}>
                    <option value="auto">Auto (Exchange -&gt; Quote -&gt; Tick)</option>
                    <option value="exchange_flag">Exchange Aggressor Flag Only</option>
                    <option value="bid_ask_quote">Bid/Ask Quote Rule</option>
                    <option value="tick_rule">Tick-Rule Estimation</option>
                    <option value="intrabar_approximation">Intrabar OHLCV Approximation (Est.)</option>
                  </select>
                </div>
                <div>
                  <label style={{ fontSize: 10.5, color: '#94a3b8' }}>Intrabar Resolution</label>
                  <select value={settings.lowerTimeframeResolution} onChange={(e) => patch({ lowerTimeframeResolution: e.target.value as CvdLowerTimeframeResolution })} style={inputStyle}>
                    <option value="tick">Tick Stream (Highest Granularity)</option>
                    <option value="1s">1s</option>
                    <option value="15s">15s</option>
                    <option value="1m">1m (Balanced)</option>
                    <option value="5m">5m</option>
                  </select>
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                <div>
                  <label style={{ fontSize: 10.5, color: '#94a3b8' }}>Unknown Side Handling</label>
                  <select value={settings.unknownHandling} onChange={(e) => patch({ unknownHandling: e.target.value as CvdUnknownHandling })} style={inputStyle}>
                    <option value="exclude">Exclude Unclassified Events</option>
                    <option value="tick_rule_fallback">Fallback to Tick-Rule Estimate</option>
                    <option value="split_neutral">Split 50/50 Neutral (Zero Delta Impact)</option>
                  </select>
                </div>
                <div>
                  <label style={{ fontSize: 10.5, color: '#94a3b8' }}>Historical Lookback Bars</label>
                  <input type="number" min={50} max={5000} value={settings.historicalLookbackBars} onChange={(e) => patch({ historicalLookbackBars: Math.max(50, parseInt(e.target.value, 10) || 500) })} style={inputStyle} />
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 10 }}>
                <div>
                  <label style={{ fontSize: 10.5, color: '#94a3b8' }}>Min Exec Size (0 = All)</label>
                  <input type="number" min={0} step="any" value={settings.minExecutionSize} onChange={(e) => patch({ minExecutionSize: Math.max(0, parseFloat(e.target.value) || 0) })} style={inputStyle} />
                </div>
                <div>
                  <label style={{ fontSize: 10.5, color: '#94a3b8' }}>Max Exec Size (0 = ∞)</label>
                  <input type="number" min={0} step="any" value={settings.maxExecutionSize} onChange={(e) => patch({ maxExecutionSize: Math.max(0, parseFloat(e.target.value) || 0) })} style={inputStyle} />
                </div>
                <div>
                  <label style={{ fontSize: 10.5, color: '#94a3b8' }}>Min Bar Aggregate</label>
                  <input type="number" min={0} step="any" value={settings.minAggregateVolume} onChange={(e) => patch({ minAggregateVolume: Math.max(0, parseFloat(e.target.value) || 0) })} style={inputStyle} />
                </div>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                <div>
                  <label style={{ fontSize: 10.5, color: '#10b981' }}>Min Buy Exec Size</label>
                  <input type="number" min={0} step="any" value={settings.minBuyExecutionSize} onChange={(e) => patch({ minBuyExecutionSize: Math.max(0, parseFloat(e.target.value) || 0) })} style={inputStyle} />
                </div>
                <div>
                  <label style={{ fontSize: 10.5, color: '#f43f5e' }}>Min Sell Exec Size</label>
                  <input type="number" min={0} step="any" value={settings.minSellExecutionSize} onChange={(e) => patch({ minSellExecutionSize: Math.max(0, parseFloat(e.target.value) || 0) })} style={inputStyle} />
                </div>
              </div>
            </>
          )}

          {tab === 'divergence' && (
            <>
              <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap' }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11.5, color: '#e2e8f0', fontWeight: 600 }}>
                  <input type="checkbox" checked={settings.divergenceEnabled} onChange={(e) => patch({ divergenceEnabled: e.target.checked })} />
                  Enable Divergence Engine
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11.5, color: '#cbd5e1' }}>
                  <input type="checkbox" checked={settings.detectHiddenDivergence} onChange={(e) => patch({ detectHiddenDivergence: e.target.checked })} />
                  Hidden Divergences
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11.5, color: '#cbd5e1' }}>
                  <input type="checkbox" checked={settings.requireConfirmation} onChange={(e) => patch({ requireConfirmation: e.target.checked })} />
                  Require Confirmed Swing
                </label>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 10 }}>
                <div>
                  <label style={{ fontSize: 10.5, color: '#94a3b8' }}>Swing Lookback</label>
                  <input type="number" min={2} max={12} value={settings.swingLookback} onChange={(e) => patch({ swingLookback: Math.max(2, parseInt(e.target.value, 10) || 3) })} style={inputStyle} />
                </div>
                <div>
                  <label style={{ fontSize: 10.5, color: '#94a3b8' }}>Min Price Diff %</label>
                  <input type="number" min={0} step={0.01} value={settings.minPriceDiffPct} onChange={(e) => patch({ minPriceDiffPct: Math.max(0, parseFloat(e.target.value) || 0) })} style={inputStyle} />
                </div>
                <div>
                  <label style={{ fontSize: 10.5, color: '#94a3b8' }}>Min CVD Diff</label>
                  <input type="number" min={0} step="any" value={settings.minCvdDiff} onChange={(e) => patch({ minCvdDiff: Math.max(0, parseFloat(e.target.value) || 0) })} style={inputStyle} />
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 10 }}>
                <div>
                  <label style={{ fontSize: 10.5, color: '#94a3b8' }}>Min Duration (bars)</label>
                  <input type="number" min={2} max={50} value={settings.minDivergenceDurationBars} onChange={(e) => patch({ minDivergenceDurationBars: Math.max(2, parseInt(e.target.value, 10) || 3) })} style={inputStyle} />
                </div>
                <div>
                  <label style={{ fontSize: 10.5, color: '#94a3b8' }}>Max Duration (bars)</label>
                  <input type="number" min={5} max={200} value={settings.maxDivergenceDurationBars} onChange={(e) => patch({ maxDivergenceDurationBars: Math.max(5, parseInt(e.target.value, 10) || 45) })} style={inputStyle} />
                </div>
                <div>
                  <label style={{ fontSize: 10.5, color: '#94a3b8' }}>Signal Expiry (bars)</label>
                  <input type="number" min={5} max={100} value={settings.signalExpiryBars} onChange={(e) => patch({ signalExpiryBars: Math.max(5, parseInt(e.target.value, 10) || 25) })} style={inputStyle} />
                </div>
              </div>
            </>
          )}

          {tab === 'alerts' && (
            <>
              <label style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: 12, color: '#fbbf24', fontWeight: 700 }}>
                <input type="checkbox" checked={settings.alertsEnabled} onChange={(e) => patch({ alertsEnabled: e.target.checked })} />
                Enable Real-Time CVD Alerts
              </label>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11, color: '#cbd5e1' }}>
                  <input type="checkbox" checked={settings.alertCrossAboveZero} onChange={(e) => patch({ alertCrossAboveZero: e.target.checked })} />
                  Crosses Above Zero
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11, color: '#cbd5e1' }}>
                  <input type="checkbox" checked={settings.alertCrossBelowZero} onChange={(e) => patch({ alertCrossBelowZero: e.target.checked })} />
                  Crosses Below Zero
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11, color: '#cbd5e1' }}>
                  <input type="checkbox" checked={settings.alertNewBullishDiv} onChange={(e) => patch({ alertNewBullishDiv: e.target.checked })} />
                  New Bullish Divergence
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11, color: '#cbd5e1' }}>
                  <input type="checkbox" checked={settings.alertNewBearishDiv} onChange={(e) => patch({ alertNewBearishDiv: e.target.checked })} />
                  New Bearish Divergence
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11, color: '#cbd5e1' }}>
                  <input type="checkbox" checked={settings.alertNewSessionHigh} onChange={(e) => patch({ alertNewSessionHigh: e.target.checked })} />
                  New Session CVD High
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11, color: '#cbd5e1' }}>
                  <input type="checkbox" checked={settings.alertNewSessionLow} onChange={(e) => patch({ alertNewSessionLow: e.target.checked })} />
                  New Session CVD Low
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11, color: '#cbd5e1' }}>
                  <input type="checkbox" checked={settings.alertPriceCvdDisagreement} onChange={(e) => patch({ alertPriceCvdDisagreement: e.target.checked })} />
                  Price / CVD Disagreement
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11, color: '#cbd5e1' }}>
                  <input type="checkbox" checked={settings.alertSuddenDeltaAcceleration} onChange={(e) => patch({ alertSuddenDeltaAcceleration: e.target.checked })} />
                  Sudden Delta Acceleration
                </label>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                <div>
                  <label style={{ fontSize: 10.5, color: '#94a3b8' }}>Session CVD Threshold (0 = Off)</label>
                  <input type="number" min={0} step="any" value={settings.alertSessionThreshold} onChange={(e) => patch({ alertSessionThreshold: Math.max(0, parseFloat(e.target.value) || 0) })} style={inputStyle} />
                </div>
                <div>
                  <label style={{ fontSize: 10.5, color: '#94a3b8' }}>Cooldown (ms)</label>
                  <input type="number" min={1000} step={1000} value={settings.alertCooldownMs} onChange={(e) => patch({ alertCooldownMs: Math.max(1000, parseInt(e.target.value, 10) || 5000) })} style={inputStyle} />
                </div>
              </div>
            </>
          )}
        </div>

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '10px 16px', borderTop: '1px solid rgba(255,255,255,0.08)', background: 'rgba(2,6,23,0.4)' }}>
          <button
            onClick={() => onChange({ ...DEFAULT_CVD_SETTINGS, enabled: settings.enabled })}
            style={{ display: 'flex', alignItems: 'center', gap: 5, padding: '6px 10px', fontSize: 11, background: 'rgba(255,255,255,0.05)', color: '#94a3b8', border: '1px solid rgba(255,255,255,0.1)', borderRadius: 4, cursor: 'pointer' }}
          >
            <RotateCcw size={12} />
            Reset Defaults
          </button>
          <button
            onClick={onClose}
            style={{ padding: '6px 18px', fontSize: 11.5, fontWeight: 700, background: '#38bdf8', color: '#020617', border: 'none', borderRadius: 4, cursor: 'pointer' }}
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
