/**
 * JARVIS News & Economic Calendar Settings Modal
 * Configures Backend Data Providers (API keys stored strictly server-side),
 * Calendar Defaults, Statistical Prediction thresholds, Notifications, Risk Rules, and Chart Markers.
 */

import React, { useEffect, useState } from 'react';
import { X, Database, Calendar, Cpu, Bell, ShieldAlert, Check, KeyRound, Trash2 } from 'lucide-react';
import {
  CalendarProviderId,
  CalendarRangePreset,
  NewsProviderStatus,
  NewsTerminalSettings,
  PredictionHorizon,
} from '../../types/news';
import { SUPPORTED_DISPLAY_TIMEZONES } from '../../services/news/EconomicKnowledgeBase';

interface NewsSettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  settings: NewsTerminalSettings;
  providerStatus: NewsProviderStatus | null;
  onUpdateSettings: (patch: Partial<NewsTerminalSettings>) => void;
  onProviderUpdated: () => void;
}

type SettingsTab = 'data' | 'calendar' | 'prediction' | 'notifications';

export const NewsSettingsModal: React.FC<NewsSettingsModalProps> = ({
  isOpen,
  onClose,
  settings,
  providerStatus,
  onUpdateSettings,
  onProviderUpdated,
}) => {
  const [tab, setTab] = useState<SettingsTab>('data');
  const [activeProvider, setActiveProvider] = useState<CalendarProviderId>(
    providerStatus?.activeProvider || 'biquote'
  );
  const [pollIntervalSec, setPollIntervalSec] = useState<number>(
    providerStatus?.pollIntervalSec || 60
  );
  const [keyInputProvider, setKeyInputProvider] = useState<'finnhub' | 'trading_economics' | 'fred'>('finnhub');
  const [apiKeyDraft, setApiKeyDraft] = useState('');
  const [maskedKeys, setMaskedKeys] = useState<Record<string, string>>({});
  const [saveFeedback, setSaveFeedback] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    fetch('/api/news/config')
      .then((r) => r.json())
      .then((json) => {
        if (json?.config) {
          setActiveProvider(json.config.activeProvider || 'biquote');
          setPollIntervalSec(json.config.pollIntervalSec || 60);
          setMaskedKeys(json.config.maskedKeys || {});
        }
      })
      .catch(() => {});
  }, [isOpen]);

  if (!isOpen) return null;

  const saveBackendConfig = async () => {
    setSaveFeedback('Saving backend configuration & syncing...');
    try {
      const res = await fetch('/api/news/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          activeProvider,
          pollIntervalSec,
          ...(apiKeyDraft.trim() ? { providerKeyId: keyInputProvider, apiKey: apiKeyDraft.trim() } : {}),
        }),
      });
      const json = await res.json();
      if (json?.config) {
        setMaskedKeys(json.config.maskedKeys || {});
        setApiKeyDraft('');
      }
      onProviderUpdated();
      setSaveFeedback('Saved securely on backend and synced.');
    } catch {
      setSaveFeedback('Failed to reach backend configuration endpoint.');
    }
  };

  const deleteBackendKey = async (prov: 'finnhub' | 'trading_economics' | 'fred') => {
    await fetch(`/api/news/config/key/${prov}`, { method: 'DELETE' });
    setMaskedKeys((m) => ({ ...m, [prov]: '' }));
    onProviderUpdated();
    setSaveFeedback(`Removed ${prov} key from backend.`);
  };

  const requestBrowserPermission = async () => {
    if (typeof Notification === 'undefined') return;
    const perm = await Notification.requestPermission();
    if (perm === 'granted') {
      onUpdateSettings({ notifications: { ...settings.notifications, browserNotifications: true } });
    }
  };

  return (
    <div
      className="modal-overlay"
      style={{
        position: 'fixed',
        inset: 0,
        background: 'rgba(0, 0, 0, 0.82)',
        backdropFilter: 'blur(4px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 100000,
        padding: 16,
      }}
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          width: '100%',
          maxWidth: 680,
          maxHeight: '88vh',
          background: '#0e1014',
          border: '1px solid rgba(255, 255, 255, 0.16)',
          borderRadius: 10,
          boxShadow: '0 24px 60px rgba(0,0,0,0.85)',
          display: 'flex',
          flexDirection: 'column',
          color: '#d4d4d8',
          overflow: 'hidden',
        }}
      >
        {/* Header */}
        <div
          style={{
            padding: '13px 16px',
            borderBottom: '1px solid rgba(255,255,255,0.08)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            background: '#14161b',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Database size={16} style={{ color: '#f3f4f6' }} />
            <strong style={{ fontSize: 14 }}>JARVIS News & Calendar Settings</strong>
          </div>
          <button
            onClick={onClose}
            style={{ background: 'none', border: 'none', color: '#9ca3af', cursor: 'pointer' }}
          >
            <X size={16} />
          </button>
        </div>

        {/* Sub-Tabs */}
        <div
          style={{
            display: 'flex',
            gap: 4,
            padding: '8px 16px',
            background: '#080c16',
            borderBottom: '1px solid rgba(255,255,255,0.06)',
            flexWrap: 'wrap',
          }}
        >
          {[
            { id: 'data' as SettingsTab, label: 'Data & Providers', icon: <Database size={12} /> },
            { id: 'calendar' as SettingsTab, label: 'Calendar & Chart Overlay', icon: <Calendar size={12} /> },
            { id: 'prediction' as SettingsTab, label: 'Statistical Model', icon: <Cpu size={12} /> },
            { id: 'notifications' as SettingsTab, label: 'Alerts & Risk Rules', icon: <Bell size={12} /> },
          ].map((t) => (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                padding: '6px 11px',
                borderRadius: 5,
                fontSize: 11.5,
                fontWeight: 600,
                cursor: 'pointer',
                border: tab === t.id ? '1px solid #f3f4f6' : '1px solid rgba(255,255,255,0.08)',
                background: tab === t.id ? '#1d2027' : 'rgba(255,255,255,0.03)',
                color: tab === t.id ? '#f3f4f6' : '#9ca3af',
              }}
            >
              {t.icon}
              {t.label}
            </button>
          ))}
        </div>

        {/* Body */}
        <div style={{ padding: 16, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 14, fontSize: 12 }}>
          {tab === 'data' && (
            <>
              <div style={{ padding: 10, borderRadius: 6, background: 'rgba(16, 185, 129, 0.08)', border: '1px solid rgba(16, 185, 129, 0.25)', fontSize: 11.5 }}>
                <strong>Backend Credential Isolation:</strong> Provider credentials are stored encrypted on the Node.js server (`data/news-keys.json`), never in browser storage or client bundles.
              </div>

              <div>
                <label style={{ display: 'block', color: '#9ca3af', marginBottom: 4, fontWeight: 600 }}>
                  Economic Calendar Primary Provider
                </label>
                <select
                  value={activeProvider}
                  onChange={(e) => setActiveProvider(e.target.value as CalendarProviderId)}
                  style={{ width: '100%', background: '#181a20', border: '1px solid #2a2d36', color: '#f4f4f5', padding: '7px 10px', borderRadius: 5 }}
                >
                  <option value="biquote">Biquote Macro Feed (Recommended • Keyless • 54 Countries • Rolling ±90d)</option>
                  <option value="faireconomy">Faireconomy Weekly Calendar JSON (Keyless • This Week Only)</option>
                  <option value="finnhub">Finnhub Economic Calendar API (Paid Tier Backend Key Required)</option>
                  <option value="trading_economics">Trading Economics Global API (Paid Backend Key Required)</option>
                </select>
              </div>

              <div>
                <label style={{ display: 'block', color: '#9ca3af', marginBottom: 4, fontWeight: 600 }}>
                  Backend Sync Poll Interval (Seconds • Re-broadcasts changes live via SSE)
                </label>
                <input
                  type="number"
                  min={30}
                  max={900}
                  value={pollIntervalSec}
                  onChange={(e) => setPollIntervalSec(Math.max(30, Number(e.target.value) || 60))}
                  style={{ width: 140, background: '#181a20', border: '1px solid #2a2d36', color: '#f4f4f5', padding: '6px 10px', borderRadius: 5 }}
                />
              </div>

              <div style={{ borderTop: '1px solid rgba(255,255,255,0.08)', paddingTop: 12 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 700, marginBottom: 8 }}>
                  <KeyRound size={13} style={{ color: '#fbbf24' }} />
                  Optional Pro Provider API Keys (Server-Side Only)
                </div>

                <div style={{ display: 'flex', gap: 8, marginBottom: 8, flexWrap: 'wrap' }}>
                  {(['finnhub', 'trading_economics', 'fred'] as const).map((kId) => (
                    <div
                      key={kId}
                      style={{
                        padding: '4px 9px',
                        borderRadius: 4,
                        background: 'rgba(255,255,255,0.04)',
                        border: '1px solid rgba(255,255,255,0.08)',
                        display: 'flex',
                        alignItems: 'center',
                        gap: 6,
                        fontSize: 11,
                      }}
                    >
                      <span style={{ textTransform: 'uppercase', fontWeight: 700 }}>{kId.replace('_', ' ')}:</span>
                      <span style={{ color: maskedKeys[kId] ? '#34d399' : '#71717a' }}>
                        {maskedKeys[kId] || 'Not set'}
                      </span>
                      {maskedKeys[kId] && (
                        <button
                          onClick={() => deleteBackendKey(kId)}
                          title="Delete backend key"
                          style={{ background: 'none', border: 'none', color: '#f87171', cursor: 'pointer', padding: 0 }}
                        >
                          <Trash2 size={11} />
                        </button>
                      )}
                    </div>
                  ))}
                </div>

                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <select
                    value={keyInputProvider}
                    onChange={(e) => setKeyInputProvider(e.target.value as any)}
                    style={{ background: '#181a20', border: '1px solid #2a2d36', color: '#f4f4f5', padding: '6px 8px', borderRadius: 5 }}
                  >
                    <option value="finnhub">Finnhub Key</option>
                    <option value="trading_economics">Trading Economics (client:secret)</option>
                    <option value="fred">FRED API Key</option>
                  </select>
                  <input
                    type="password"
                    placeholder="Paste backend API key..."
                    value={apiKeyDraft}
                    onChange={(e) => setApiKeyDraft(e.target.value)}
                    style={{ flex: 1, background: '#181a20', border: '1px solid #2a2d36', color: '#f4f4f5', padding: '6px 10px', borderRadius: 5 }}
                  />
                </div>
              </div>

              {providerStatus && (
                <div style={{ padding: 10, borderRadius: 6, background: '#0a0b0d', border: '1px solid rgba(255,255,255,0.07)', fontSize: 11, color: '#9ca3af' }}>
                  <div><strong>Active:</strong> {providerStatus.providerLabel} ({providerStatus.supportedCountriesCount} countries)</div>
                  <div><strong>Rate Limit:</strong> {providerStatus.rateLimitNote}</div>
                  <div><strong>History:</strong> {providerStatus.historicalCoverageNote}</div>
                  {providerStatus.lastError && (
                    <div style={{ color: '#f87171', marginTop: 4 }}><strong>Last Error:</strong> {providerStatus.lastError}</div>
                  )}
                </div>
              )}

              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <button
                  onClick={saveBackendConfig}
                  style={{
                    background: '#e5e7eb',
                    color: '#020617',
                    fontWeight: 700,
                    border: 'none',
                    borderRadius: 5,
                    padding: '7px 14px',
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    gap: 6,
                  }}
                >
                  <Check size={14} />
                  Save Provider Settings & Sync
                </button>
                {saveFeedback && <span style={{ fontSize: 11, color: '#f3f4f6' }}>{saveFeedback}</span>}
              </div>
            </>
          )}

          {tab === 'calendar' && (
            <>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                <div>
                  <label style={{ display: 'block', color: '#9ca3af', marginBottom: 4, fontWeight: 600 }}>Display Timezone</label>
                  <select
                    value={settings.timezone}
                    onChange={(e) => onUpdateSettings({ timezone: e.target.value })}
                    style={{ width: '100%', background: '#181a20', border: '1px solid #2a2d36', color: '#f4f4f5', padding: '6px 8px', borderRadius: 5 }}
                  >
                    {SUPPORTED_DISPLAY_TIMEZONES.map((tz) => (
                      <option key={tz.id} value={tz.id}>{tz.label}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label style={{ display: 'block', color: '#9ca3af', marginBottom: 4, fontWeight: 600 }}>Default Date Window</label>
                  <select
                    value={settings.datePreset}
                    onChange={(e) => onUpdateSettings({ datePreset: e.target.value as CalendarRangePreset })}
                    style={{ width: '100%', background: '#181a20', border: '1px solid #2a2d36', color: '#f4f4f5', padding: '6px 8px', borderRadius: 5 }}
                  >
                    <option value="today">Today</option>
                    <option value="tomorrow">Tomorrow</option>
                    <option value="this_week">This Week</option>
                    <option value="next_week">Next Week</option>
                    <option value="this_month">This Month</option>
                    <option value="previous">Previous Events</option>
                  </select>
                </div>
              </div>

              <div style={{ borderTop: '1px solid rgba(255,255,255,0.08)', paddingTop: 12 }}>
                <div style={{ fontWeight: 700, marginBottom: 8, color: '#f3f4f6' }}>On-Chart News Timeline Markers</div>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={settings.chartOverlay.enabled}
                    onChange={(e) =>
                      onUpdateSettings({ chartOverlay: { ...settings.chartOverlay, enabled: e.target.checked } })
                    }
                  />
                  Show upcoming/recent news markers directly on price chart (never modifies OHLC data)
                </label>
                <div style={{ display: 'flex', gap: 16, marginBottom: 8 }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                    <input
                      type="checkbox"
                      checked={settings.chartOverlay.showHighImpact}
                      onChange={(e) =>
                        onUpdateSettings({ chartOverlay: { ...settings.chartOverlay, showHighImpact: e.target.checked } })
                      }
                    />
                    High Impact (Red)
                  </label>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                    <input
                      type="checkbox"
                      checked={settings.chartOverlay.showMediumImpact}
                      onChange={(e) =>
                        onUpdateSettings({ chartOverlay: { ...settings.chartOverlay, showMediumImpact: e.target.checked } })
                      }
                    />
                    Medium Impact (Orange)
                  </label>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                    <input
                      type="checkbox"
                      checked={settings.chartOverlay.showLowImpact}
                      onChange={(e) =>
                        onUpdateSettings({ chartOverlay: { ...settings.chartOverlay, showLowImpact: e.target.checked } })
                      }
                    />
                    Low Impact (Grey)
                  </label>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                  <div>
                    <label style={{ fontSize: 11, color: '#9ca3af' }}>Pre-Event Highlight Window (min)</label>
                    <input
                      type="number"
                      min={0}
                      max={120}
                      value={settings.chartOverlay.preEventHighlightMinutes}
                      onChange={(e) =>
                        onUpdateSettings({
                          chartOverlay: { ...settings.chartOverlay, preEventHighlightMinutes: Number(e.target.value) || 0 },
                        })
                      }
                      style={{ width: '100%', background: '#181a20', border: '1px solid #2a2d36', color: '#f4f4f5', padding: '5px 8px', borderRadius: 4, marginTop: 3 }}
                    />
                  </div>
                  <div>
                    <label style={{ fontSize: 11, color: '#9ca3af' }}>Post-Event Highlight Window (min)</label>
                    <input
                      type="number"
                      min={0}
                      max={120}
                      value={settings.chartOverlay.postEventHighlightMinutes}
                      onChange={(e) =>
                        onUpdateSettings({
                          chartOverlay: { ...settings.chartOverlay, postEventHighlightMinutes: Number(e.target.value) || 0 },
                        })
                      }
                      style={{ width: '100%', background: '#181a20', border: '1px solid #2a2d36', color: '#f4f4f5', padding: '5px 8px', borderRadius: 4, marginTop: 3 }}
                    />
                  </div>
                </div>
              </div>
            </>
          )}

          {tab === 'prediction' && (
            <>
              <div style={{ padding: 10, borderRadius: 6, background: '#14161b', border: '1px solid rgba(255, 255, 255, 0.12)', fontSize: 11.5 }}>
                <strong>Zero-Fabrication Guardrail:</strong> Numerical probabilities come solely from out-of-sample calibrated Logistic Regression (`JARVIS-MacroLogit-v1.0`). When sample size &lt; Minimum Samples, JARVIS displays <code>NOT ENOUGH VALIDATED DATA</code>.
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                <div>
                  <label style={{ display: 'block', color: '#9ca3af', marginBottom: 4 }}>Default Prediction Horizon</label>
                  <select
                    value={settings.prediction.preferredHorizon}
                    onChange={(e) =>
                      onUpdateSettings({ prediction: { ...settings.prediction, preferredHorizon: e.target.value as PredictionHorizon } })
                    }
                    style={{ width: '100%', background: '#181a20', border: '1px solid #2a2d36', color: '#f4f4f5', padding: '6px 8px', borderRadius: 5 }}
                  >
                    {(['1m', '5m', '15m', '30m', '1h', '4h', '1d'] as PredictionHorizon[]).map((h) => (
                      <option key={h} value={h}>{h}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label style={{ display: 'block', color: '#9ca3af', marginBottom: 4 }}>Min Historical Sample Size (N)</label>
                  <input
                    type="number"
                    min={10}
                    max={100}
                    value={settings.prediction.minHistoricalSampleSize}
                    onChange={(e) =>
                      onUpdateSettings({
                        prediction: { ...settings.prediction, minHistoricalSampleSize: Math.max(10, Number(e.target.value) || 15) },
                      })
                    }
                    style={{ width: '100%', background: '#181a20', border: '1px solid #2a2d36', color: '#f4f4f5', padding: '6px 8px', borderRadius: 5 }}
                  />
                </div>
              </div>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <input
                  type="checkbox"
                  checked={settings.prediction.requireCalibratedModel}
                  onChange={(e) =>
                    onUpdateSettings({ prediction: { ...settings.prediction, requireCalibratedModel: e.target.checked } })
                  }
                />
                Require out-of-sample walk-forward calibration badge before highlighting directional edge
              </label>
            </>
          )}

          {tab === 'notifications' && (
            <>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700 }}>
                <input
                  type="checkbox"
                  checked={settings.notifications.enabled}
                  onChange={(e) =>
                    onUpdateSettings({ notifications: { ...settings.notifications, enabled: e.target.checked } })
                  }
                />
                Enable News Release Notifications & Live Alerts
              </label>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8 }}>
                {[
                  { key: 'notify60mBefore', label: '60m Before' },
                  { key: 'notify30mBefore', label: '30m Before' },
                  { key: 'notify15mBefore', label: '15m Before' },
                  { key: 'notify5mBefore', label: '5m Before' },
                  { key: 'notifyAtRelease', label: 'At Release' },
                  { key: 'notifyOnActualPublished', label: 'Actual Published' },
                  { key: 'notifyOnTimeChange', label: 'Time Changed' },
                  { key: 'soundEnabled', label: 'Sound Chime' },
                  { key: 'inAppToasts', label: 'In-App Toasts' },
                ].map((item) => (
                  <label key={item.key} style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11.5 }}>
                    <input
                      type="checkbox"
                      checked={Boolean((settings.notifications as any)[item.key])}
                      onChange={(e) =>
                        onUpdateSettings({
                          notifications: { ...settings.notifications, [item.key]: e.target.checked },
                        })
                      }
                    />
                    {item.label}
                  </label>
                ))}
              </div>

              <div style={{ display: 'flex', gap: 14, alignItems: 'center', flexWrap: 'wrap' }}>
                <span style={{ color: '#9ca3af', fontWeight: 600 }}>Impact Filter:</span>
                {[
                  { key: 'includeHighImpact', label: 'High' },
                  { key: 'includeMediumImpact', label: 'Medium' },
                  { key: 'includeLowImpact', label: 'Low' },
                ].map((imp) => (
                  <label key={imp.key} style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                    <input
                      type="checkbox"
                      checked={Boolean((settings.notifications as any)[imp.key])}
                      onChange={(e) =>
                        onUpdateSettings({
                          notifications: { ...settings.notifications, [imp.key]: e.target.checked },
                        })
                      }
                    />
                    {imp.label}
                  </label>
                ))}
                <button
                  onClick={requestBrowserPermission}
                  style={{
                    marginLeft: 'auto',
                    background: '#1d2027',
                    border: '1px solid rgba(255, 255, 255, 0.22)',
                    color: '#f3f4f6',
                    padding: '4px 10px',
                    borderRadius: 4,
                    fontSize: 11,
                    cursor: 'pointer',
                  }}
                >
                  Enable Browser Notifications
                </button>
              </div>

              <div style={{ borderTop: '1px solid rgba(255,255,255,0.08)', paddingTop: 12 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 700, color: '#fbbf24', marginBottom: 8 }}>
                  <ShieldAlert size={14} />
                  News Risk Management Rules (Advisory Only — Never Auto-Executes Live Orders)
                </div>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
                  <input
                    type="checkbox"
                    checked={settings.riskRules.warnBeforeHighImpactNews}
                    onChange={(e) =>
                      onUpdateSettings({
                        riskRules: { ...settings.riskRules, warnBeforeHighImpactNews: e.target.checked },
                      })
                    }
                  />
                  Warn AI & Chart before High-Impact releases ({settings.riskRules.minutesBeforeHighImpact}m window)
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
                  <input
                    type="checkbox"
                    checked={settings.riskRules.blockPaperSignalsNearRelease}
                    onChange={(e) =>
                      onUpdateSettings({
                        riskRules: { ...settings.riskRules, blockPaperSignalsNearRelease: e.target.checked },
                      })
                    }
                  />
                  Block new paper-trading signals within High-Impact window (suggests WAIT)
                </label>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
