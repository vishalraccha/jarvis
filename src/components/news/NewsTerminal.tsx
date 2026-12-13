/**
 * JARVIS Dedicated Full-Page News & Economic Calendar Intelligence Terminal
 * Forex Factory-inspired Institutional Calendar, Verified Central Bank Headlines,
 * Versioned Statistical Prediction Audit Ledger, and Live SSE Telemetry.
 */

import React, { useEffect, useMemo, useState } from 'react';
import {
  Newspaper,
  Bell,
  BellOff,
  Info,
  BarChart2,
  Bot,
  RefreshCw,
  Settings,
  ArrowLeft,
  Filter,
  RotateCcw,
  ShieldAlert,
  ExternalLink,
  CheckCircle2,
  AlertTriangle,
  Wifi,
  Clock,
} from 'lucide-react';
import {
  CalendarGroupBy,
  CalendarRangePreset,
  EconomicEvent,
  EconomicEventCategory,
  EconomicImpactLevel,
  NewsRiskSummary,
  PredictionHistoryRecord,
} from '../../types/news';
import {
  SUPPORTED_DISPLAY_TIMEZONES,
  deriveNewsPairSignals,
  formatEconomicValue,
  formatTimestampInTimezone,
} from '../../services/news/EconomicKnowledgeBase';
import { newsClientService } from '../../services/news/NewsClientService';
import { EventDetailDrawer } from './EventDetailDrawer';
import { NewsSettingsModal } from './NewsSettingsModal';

interface NewsTerminalProps {
  currentSymbol: string;
  onBackToChart: () => void;
}

type NewsSubTab = 'calendar' | 'headlines' | 'predictions';

const CURRENCY_OPTIONS = ['USD', 'EUR', 'GBP', 'JPY', 'AUD', 'NZD', 'CAD', 'CHF', 'CNY', 'OTHER'];
const IMPACT_OPTIONS: Array<{ id: EconomicImpactLevel; label: string; color: string }> = [
  { id: 'high', label: 'High', color: '#ef4444' },
  { id: 'medium', label: 'Medium', color: '#f59e0b' },
  { id: 'low', label: 'Low', color: '#9ca3af' },
  { id: 'holiday', label: 'Holidays', color: '#a1a1aa' },
];

const CATEGORY_OPTIONS: Array<{ id: EconomicEventCategory; label: string }> = [
  { id: 'central_bank', label: 'Central Bank' },
  { id: 'interest_rates', label: 'Interest Rates' },
  { id: 'inflation', label: 'Inflation' },
  { id: 'employment', label: 'Employment' },
  { id: 'gdp', label: 'GDP' },
  { id: 'pmi', label: 'PMI' },
  { id: 'retail_sales', label: 'Retail Sales' },
  { id: 'manufacturing', label: 'Manufacturing' },
  { id: 'consumer_confidence', label: 'Consumer Conf.' },
  { id: 'speeches', label: 'Speeches' },
  { id: 'auctions', label: 'Auctions' },
  { id: 'trade', label: 'Trade' },
  { id: 'housing', label: 'Housing' },
  { id: 'holidays', label: 'Holidays' },
  { id: 'other', label: 'Other' },
];

function formatCountdown(targetMs: number, nowMs: number): string {
  const diff = Math.max(0, targetMs - nowMs);
  const totalSec = Math.floor(diff / 1000);
  const d = Math.floor(totalSec / 86400);
  const h = Math.floor((totalSec % 86400) / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  if (d > 0) return `${d}d ${h}h ${String(m).padStart(2, '0')}m`;
  return `${String(h).padStart(2, '0')}h ${String(m).padStart(2, '0')}m ${String(s).padStart(2, '0')}s`;
}

export const NewsTerminal: React.FC<NewsTerminalProps> = ({
  currentSymbol,
  onBackToChart,
}) => {
  const [subTab, setSubTab] = useState<NewsSubTab>('calendar');
  const [state, setState] = useState(() => newsClientService.getState());
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [selectedEvent, setSelectedEvent] = useState<EconomicEvent | null>(null);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const [riskSummary, setRiskSummary] = useState<NewsRiskSummary | null>(null);
  const [predictionHistory, setPredictionHistory] = useState<PredictionHistoryRecord[]>([]);

  useEffect(() => {
    newsClientService.startLiveStream();
    newsClientService.fetchCalendarFromRest().catch(() => {});
    const unsub = newsClientService.subscribe(() => {
      setState({ ...newsClientService.getState() });
    });
    const secTimer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => {
      unsub();
      clearInterval(secTimer);
    };
  }, []);

  useEffect(() => {
    newsClientService
      .refreshRiskSummaryAsync(currentSymbol)
      .then((r) => r && setRiskSummary(r))
      .catch(() => {});
  }, [currentSymbol, state.events.length]);

  useEffect(() => {
    if (subTab === 'predictions') {
      newsClientService
        .fetchPredictionHistory()
        .then(setPredictionHistory)
        .catch(() => {});
    }
  }, [subTab]);

  const { events, headlines, providerStatus, sseConnectionState, settings } = state;

  const filteredEvents = useMemo(
    () => newsClientService.filterEvents(events, settings, nowMs),
    [events, settings, Math.floor(nowMs / 30_000)]
  );

  // Overview stats across filtered upcoming events
  const stats = useMemo(() => {
    const upcoming = filteredEvents.filter((e) => e.utcTimestampMs >= nowMs - 60_000 && e.eventStatus !== 'CANCELLED');
    const highCount = upcoming.filter((e) => e.impact === 'high').length;
    const medCount = upcoming.filter((e) => e.impact === 'medium').length;
    const lowCount = upcoming.filter((e) => e.impact === 'low' || e.impact === 'holiday').length;

    const allUpcomingHigh = events
      .filter((e) => e.impact === 'high' && e.utcTimestampMs >= nowMs && e.actual === null && e.eventStatus !== 'CANCELLED')
      .sort((a, b) => a.utcTimestampMs - b.utcTimestampMs);
    const nextHigh = allUpcomingHigh[0] || null;

    return {
      upcomingCount: upcoming.length,
      highCount,
      medCount,
      lowCount,
      nextHigh,
    };
  }, [filteredEvents, events, nowMs]);

  // Group filtered events cleanly
  const groupedSections = useMemo(() => {
    const groups = new Map<string, EconomicEvent[]>();
    for (const ev of filteredEvents) {
      let key = '';
      if (settings.groupBy === 'day') {
        key = formatTimestampInTimezone(ev.utcTimestampMs, settings.timezone).dateLabel;
      } else if (settings.groupBy === 'country') {
        key = `${ev.countryName} (${ev.currency})`;
      } else if (settings.groupBy === 'currency') {
        key = ev.currency;
      } else {
        key = `${ev.impact.toUpperCase()} IMPACT`;
      }
      const arr = groups.get(key) || [];
      arr.push(ev);
      groups.set(key, arr);
    }
    return Array.from(groups.entries());
  }, [filteredEvents, settings.groupBy, settings.timezone]);

  const handleManualSync = async () => {
    setIsSyncing(true);
    try {
      await newsClientService.forceSyncNow();
    } finally {
      setIsSyncing(false);
    }
  };

  const toggleCurrency = (ccy: string) => {
    const set = new Set(settings.selectedCurrencies);
    if (set.has(ccy)) set.delete(ccy);
    else set.add(ccy);
    newsClientService.updateSettings({ selectedCurrencies: Array.from(set) });
  };

  const toggleImpact = (imp: EconomicImpactLevel) => {
    const set = new Set(settings.selectedImpacts);
    if (set.has(imp)) set.delete(imp);
    else set.add(imp);
    newsClientService.updateSettings({ selectedImpacts: Array.from(set) });
  };

  const toggleCategory = (cat: EconomicEventCategory) => {
    const set = new Set(settings.selectedCategories);
    if (set.has(cat)) set.delete(cat);
    else set.add(cat);
    newsClientService.updateSettings({ selectedCategories: Array.from(set) });
  };

  // Prediction history aggregate stats
  const predStats = useMemo(() => {
    const evaluated = predictionHistory.filter((p) => p.status === 'EVALUATED' && p.correct !== null);
    const hits = evaluated.filter((p) => p.correct).length;
    const acc = evaluated.length > 0 ? Math.round((hits / evaluated.length) * 100) : null;
    return { total: predictionHistory.length, evaluatedCount: evaluated.length, hits, acc };
  }, [predictionHistory]);

  return (
    <div
      style={{
        flex: 1,
        display: 'flex',
        flexDirection: 'column',
        background: '#070809',
        color: '#d4d4d8',
        overflow: 'hidden',
      }}
    >
      {/* 1. OVERVIEW TELEMETRY & LIVE CONNECTION BAR */}
      <div
        style={{
          padding: '10px 14px',
          background: '#0e0f12',
          borderBottom: '1px solid rgba(255, 255, 255, 0.14)',
          display: 'flex',
          flexDirection: 'column',
          gap: 10,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <button
              onClick={onBackToChart}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 5,
                background: 'rgba(255,255,255,0.06)',
                border: '1px solid rgba(255,255,255,0.14)',
                color: '#f4f4f5',
                padding: '5px 10px',
                borderRadius: 5,
                fontSize: 11.5,
                fontWeight: 700,
                cursor: 'pointer',
              }}
            >
              <ArrowLeft size={13} /> Chart Terminal
            </button>
            <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
              <Newspaper size={17} style={{ color: '#f3f4f6' }} />
              <strong style={{ fontSize: 15, letterSpacing: '0.02em', color: '#f4f4f5' }}>
                JARVIS MACRO & ECONOMIC CALENDAR TERMINAL
              </strong>
            </div>

            {/* Sub-navigation Tabs */}
            <div style={{ display: 'flex', gap: 4, marginLeft: 8 }}>
              {[
                { id: 'calendar' as NewsSubTab, label: `Economic Calendar (${filteredEvents.length})` },
                { id: 'headlines' as NewsSubTab, label: `Macro Headlines (${headlines.length})` },
                { id: 'predictions' as NewsSubTab, label: `Prediction Accuracy & History` },
              ].map((t) => (
                <button
                  key={t.id}
                  onClick={() => setSubTab(t.id)}
                  style={{
                    padding: '5px 10px',
                    fontSize: 11.5,
                    fontWeight: 700,
                    borderRadius: 5,
                    cursor: 'pointer',
                    border: subTab === t.id ? '1px solid #f3f4f6' : '1px solid rgba(255,255,255,0.08)',
                    background: subTab === t.id ? '#22252c' : 'rgba(255,255,255,0.03)',
                    color: subTab === t.id ? '#f3f4f6' : '#9ca3af',
                  }}
                >
                  {t.label}
                </button>
              ))}
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            {/* Live SSE & Provider Status Pill */}
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                padding: '4px 9px',
                borderRadius: 5,
                fontSize: 11,
                background: sseConnectionState === 'CONNECTED' ? 'rgba(16, 185, 129, 0.12)' : 'rgba(245, 158, 11, 0.14)',
                border: `1px solid ${sseConnectionState === 'CONNECTED' ? 'rgba(16, 185, 129, 0.35)' : 'rgba(245, 158, 11, 0.4)'}`,
                color: sseConnectionState === 'CONNECTED' ? '#34d399' : '#fbbf24',
              }}
              title={providerStatus?.rateLimitNote || ''}
            >
              <Wifi size={12} />
              <strong>{sseConnectionState === 'CONNECTED' ? 'SSE LIVE' : sseConnectionState}</strong>
              <span style={{ color: '#9ca3af' }}>• {providerStatus?.activeProvider?.toUpperCase() || 'BIQUOTE'}</span>
              {providerStatus?.lastSuccessfulSyncMs && (
                <span style={{ color: '#71717a' }}>
                  • Synced {formatTimestampInTimezone(providerStatus.lastSuccessfulSyncMs, settings.timezone).timeLabel}
                </span>
              )}
            </div>

            <button
              onClick={handleManualSync}
              disabled={isSyncing}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 5,
                padding: '5px 10px',
                borderRadius: 5,
                fontSize: 11.5,
                fontWeight: 700,
                cursor: 'pointer',
                background: '#1d2027',
                border: '1px solid rgba(255, 255, 255, 0.22)',
                color: '#f3f4f6',
              }}
            >
              <RefreshCw size={12} className={isSyncing ? 'animate-spin' : ''} />
              {isSyncing ? 'Syncing...' : 'Sync Now'}
            </button>

            <button
              onClick={() => setIsSettingsOpen(true)}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 5,
                padding: '5px 10px',
                borderRadius: 5,
                fontSize: 11.5,
                fontWeight: 700,
                cursor: 'pointer',
                background: 'rgba(255,255,255,0.06)',
                border: '1px solid rgba(255,255,255,0.14)',
                color: '#d4d4d8',
              }}
            >
              <Settings size={13} /> Settings
            </button>
          </div>
        </div>

        {/* Provider Error Banner if upstream rate-limited or invalid key */}
        {providerStatus && !providerStatus.isHealthy && providerStatus.lastError && (
          <div
            style={{
              padding: '7px 12px',
              borderRadius: 6,
              background: 'rgba(239, 68, 68, 0.12)',
              border: '1px solid rgba(239, 68, 68, 0.4)',
              color: '#fca5a5',
              fontSize: 11.5,
              display: 'flex',
              alignItems: 'center',
              gap: 8,
            }}
          >
            <AlertTriangle size={14} />
            <span>
              <strong>DATA STATUS WARNING:</strong> {providerStatus.lastError}
            </span>
          </div>
        )}

        {/* Overview KPI Row */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))', gap: 8 }}>
          <div style={{ padding: '7px 11px', borderRadius: 6, background: '#121419', border: '1px solid rgba(255,255,255,0.07)' }}>
            <div style={{ fontSize: 10, color: '#9ca3af' }}>UPCOMING IN VIEW</div>
            <div style={{ fontSize: 16, fontWeight: 800, color: '#f4f4f5', marginTop: 2 }}>{stats.upcomingCount} Events</div>
          </div>

          <div style={{ padding: '7px 11px', borderRadius: 6, background: '#121419', border: '1px solid rgba(255,255,255,0.07)' }}>
            <div style={{ fontSize: 10, color: '#9ca3af' }}>IMPACT BREAKDOWN</div>
            <div style={{ display: 'flex', gap: 10, marginTop: 3, fontSize: 12, fontWeight: 800 }}>
              <span style={{ color: '#ef4444' }}>● {stats.highCount} High</span>
              <span style={{ color: '#f59e0b' }}>● {stats.medCount} Med</span>
              <span style={{ color: '#9ca3af' }}>● {stats.lowCount} Low</span>
            </div>
          </div>

          <div style={{ padding: '7px 11px', borderRadius: 6, background: '#121419', border: '1px solid rgba(239,68,68,0.28)' }}>
            <div style={{ fontSize: 10, color: '#fca5a5' }}>NEXT HIGH-IMPACT RELEASE</div>
            {stats.nextHigh ? (
              <div
                onClick={() => setSelectedEvent(stats.nextHigh)}
                style={{ cursor: 'pointer', marginTop: 2 }}
              >
                <div style={{ fontSize: 11.5, fontWeight: 800, color: '#f4f4f5', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {stats.nextHigh.currency} • {stats.nextHigh.title}
                </div>
                <div style={{ fontSize: 11, color: '#fbbf24', fontWeight: 700, fontFamily: 'monospace' }}>
                  ⏱ {formatCountdown(stats.nextHigh.utcTimestampMs, nowMs)}
                </div>
              </div>
            ) : (
              <div style={{ fontSize: 12, color: '#71717a', marginTop: 3 }}>None queued in current window</div>
            )}
          </div>

          <div
            style={{
              padding: '7px 11px',
              borderRadius: 6,
              background: '#121419',
              border: `1px solid ${riskSummary?.riskLevel === 'HIGH_IMMINENT' ? 'rgba(239,68,68,0.45)' : 'rgba(255,255,255,0.12)'}`,
            }}
          >
            <div style={{ fontSize: 10, color: '#9ca3af', display: 'flex', alignItems: 'center', gap: 4 }}>
              <ShieldAlert size={11} style={{ color: riskSummary?.riskLevel === 'HIGH_IMMINENT' ? '#ef4444' : '#f3f4f6' }} />
              {currentSymbol} EVENT RISK
            </div>
            <div
              style={{
                fontSize: 12,
                fontWeight: 800,
                marginTop: 2,
                color:
                  riskSummary?.riskLevel === 'HIGH_IMMINENT'
                    ? '#f87171'
                    : riskSummary?.riskLevel === 'ELEVATED'
                      ? '#fbbf24'
                      : '#34d399',
              }}
            >
              {riskSummary?.riskLevel || 'LOW'}
            </div>
            <div style={{ fontSize: 10, color: '#9ca3af', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {riskSummary?.riskReason || `Monitoring ${currentSymbol} macro risk`}
            </div>
          </div>
        </div>
      </div>

      {/* ============================================================ */}
      {/* TAB 1: FOREX FACTORY-STYLE ECONOMIC CALENDAR                   */}
      {/* ============================================================ */}
      {subTab === 'calendar' && (
        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
          {/* Calendar Navigation & Filter Ribbon */}
          <div
            style={{
              padding: '8px 14px',
              background: '#0c0d10',
              borderBottom: '1px solid rgba(255,255,255,0.06)',
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
            }}
          >
            {/* Date Range Presets + Group By + Timezone + Search */}
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
              <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', alignItems: 'center' }}>
                {(
                  [
                    { id: 'today', label: 'Today' },
                    { id: 'tomorrow', label: 'Tomorrow' },
                    { id: 'this_week', label: 'This Week' },
                    { id: 'next_week', label: 'Next Week' },
                    { id: 'this_month', label: 'This Month' },
                    { id: 'previous', label: 'Previous' },
                    { id: 'custom', label: 'Custom' },
                  ] as Array<{ id: CalendarRangePreset; label: string }>
                ).map((p) => (
                  <button
                    key={p.id}
                    onClick={() => newsClientService.updateSettings({ datePreset: p.id })}
                    style={{
                      padding: '4px 9px',
                      borderRadius: 4,
                      fontSize: 11,
                      fontWeight: 700,
                      cursor: 'pointer',
                      border: settings.datePreset === p.id ? '1px solid #f3f4f6' : '1px solid rgba(255,255,255,0.1)',
                      background: settings.datePreset === p.id ? '#22252c' : 'rgba(255,255,255,0.03)',
                      color: settings.datePreset === p.id ? '#f3f4f6' : '#d4d4d8',
                    }}
                  >
                    {p.label}
                  </button>
                ))}

                {settings.datePreset === 'custom' && (
                  <div style={{ display: 'flex', gap: 4, alignItems: 'center', marginLeft: 4 }}>
                    <input
                      type="date"
                      value={settings.customFromDate}
                      onChange={(e) => newsClientService.updateSettings({ customFromDate: e.target.value })}
                      style={{ background: '#17191f', border: '1px solid #2a2d36', color: '#d4d4d8', padding: '3px 6px', borderRadius: 4, fontSize: 11 }}
                    />
                    <span style={{ color: '#71717a' }}>to</span>
                    <input
                      type="date"
                      value={settings.customToDate}
                      onChange={(e) => newsClientService.updateSettings({ customToDate: e.target.value })}
                      style={{ background: '#17191f', border: '1px solid #2a2d36', color: '#d4d4d8', padding: '3px 6px', borderRadius: 4, fontSize: 11 }}
                    />
                  </div>
                )}
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 11 }}>
                  <span style={{ color: '#9ca3af' }}>Group:</span>
                  <select
                    value={settings.groupBy}
                    onChange={(e) => newsClientService.updateSettings({ groupBy: e.target.value as CalendarGroupBy })}
                    style={{ background: '#17191f', border: '1px solid #2a2d36', color: '#f4f4f5', padding: '4px 6px', borderRadius: 4, fontSize: 11 }}
                  >
                    <option value="day">By Day</option>
                    <option value="currency">By Currency</option>
                    <option value="country">By Country</option>
                    <option value="impact">By Impact</option>
                  </select>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 11 }}>
                  <Clock size={12} style={{ color: '#ff9933' }} />
                  <select
                    value={settings.timezone}
                    onChange={(e) => newsClientService.updateSettings({ timezone: e.target.value })}
                    style={{ background: '#17191f', border: '1px solid #2a2d36', color: '#ff9933', fontWeight: 700, padding: '4px 6px', borderRadius: 4, fontSize: 11 }}
                  >
                    {SUPPORTED_DISPLAY_TIMEZONES.map((tz) => (
                      <option key={tz.id} value={tz.id}>{tz.label}</option>
                    ))}
                  </select>
                </div>

                <input
                  type="text"
                  placeholder="Search events..."
                  value={settings.searchQuery}
                  onChange={(e) => newsClientService.updateSettings({ searchQuery: e.target.value })}
                  style={{ background: '#17191f', border: '1px solid #2a2d36', color: '#f4f4f5', padding: '4px 9px', borderRadius: 4, fontSize: 11.5, width: 150 }}
                />

                <button
                  onClick={() => newsClientService.resetFilters()}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 4,
                    padding: '4px 8px',
                    borderRadius: 4,
                    fontSize: 11,
                    cursor: 'pointer',
                    background: 'rgba(255,255,255,0.05)',
                    border: '1px solid rgba(255,255,255,0.1)',
                    color: '#d4d4d8',
                  }}
                >
                  <RotateCcw size={11} /> Reset Filters
                </button>
              </div>
            </div>

            {/* Currency, Impact & Category Multi-Filters */}
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', fontSize: 10.5 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 3, flexWrap: 'wrap' }}>
                <Filter size={11} style={{ color: '#f3f4f6', marginRight: 2 }} />
                <button
                  onClick={() =>
                    newsClientService.updateSettings({
                      selectedCurrencies: ['USD', 'EUR', 'GBP', 'JPY', 'CAD', 'AUD'],
                      selectedImpacts: ['high', 'medium'],
                    })
                  }
                  style={{
                    padding: '2px 7px',
                    borderRadius: 3,
                    fontSize: 10,
                    fontWeight: 700,
                    cursor: 'pointer',
                    border:
                      settings.selectedCurrencies.length === 6 && settings.selectedImpacts.length === 2
                        ? '1px solid #f3f4f6'
                        : '1px solid rgba(255,255,255,0.1)',
                    background:
                      settings.selectedCurrencies.length === 6 && settings.selectedImpacts.length === 2
                        ? '#22252c'
                        : 'transparent',
                    color: '#f3f4f6',
                  }}
                >
                  Major G10
                </button>
                <button
                  onClick={() =>
                    newsClientService.updateSettings({
                      selectedCurrencies: [],
                      selectedImpacts: ['high', 'medium', 'low', 'holiday'],
                    })
                  }
                  style={{
                    padding: '2px 7px',
                    borderRadius: 3,
                    fontSize: 10,
                    fontWeight: 700,
                    cursor: 'pointer',
                    border:
                      settings.selectedCurrencies.length === 0
                        ? '1px solid #f3f4f6'
                        : '1px solid rgba(255,255,255,0.1)',
                    background: settings.selectedCurrencies.length === 0 ? '#22252c' : 'transparent',
                    color: settings.selectedCurrencies.length === 0 ? '#f3f4f6' : '#9ca3af',
                  }}
                >
                  All 54
                </button>
                {CURRENCY_OPTIONS.map((ccy) => {
                  const active = settings.selectedCurrencies.includes(ccy);
                  return (
                    <button
                      key={ccy}
                      onClick={() => toggleCurrency(ccy)}
                      style={{
                        padding: '2px 6px',
                        borderRadius: 3,
                        fontSize: 10,
                        fontWeight: 700,
                        cursor: 'pointer',
                        border: active ? '1px solid #f3f4f6' : '1px solid rgba(255,255,255,0.08)',
                        background: active ? 'rgba(255, 255, 255, 0.14)' : 'transparent',
                        color: active ? '#f3f4f6' : '#9ca3af',
                      }}
                    >
                      {ccy}
                    </button>
                  );
                })}
              </div>

              <span style={{ color: '#27272a' }}>|</span>

              <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                {IMPACT_OPTIONS.map((imp) => {
                  const active = settings.selectedImpacts.includes(imp.id);
                  return (
                    <button
                      key={imp.id}
                      onClick={() => toggleImpact(imp.id)}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 4,
                        padding: '2px 7px',
                        borderRadius: 3,
                        fontSize: 10,
                        fontWeight: 700,
                        cursor: 'pointer',
                        border: active ? `1px solid ${imp.color}` : '1px solid rgba(255,255,255,0.08)',
                        background: active ? `${imp.color}22` : 'transparent',
                        color: active ? imp.color : '#71717a',
                      }}
                    >
                      <span style={{ width: 6, height: 6, borderRadius: 1, background: imp.color }} />
                      {imp.label}
                    </button>
                  );
                })}
              </div>

              <span style={{ color: '#27272a' }}>|</span>

              <select
                value={settings.selectedCategories[0] || ''}
                onChange={(e) => {
                  const v = e.target.value as EconomicEventCategory | '';
                  if (!v) newsClientService.updateSettings({ selectedCategories: [] });
                  else toggleCategory(v);
                }}
                style={{ background: '#17191f', border: '1px solid #2a2d36', color: '#d4d4d8', padding: '2px 7px', borderRadius: 4, fontSize: 10.5 }}
              >
                <option value="">All Categories ({settings.selectedCategories.length || 'Any'})</option>
                {CATEGORY_OPTIONS.map((c) => (
                  <option key={c.id} value={c.id}>{c.label}</option>
                ))}
              </select>
              {settings.selectedCategories.length > 0 && (
                <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                  {settings.selectedCategories.map((c) => (
                    <span
                      key={c}
                      onClick={() => toggleCategory(c)}
                      style={{ padding: '1px 6px', borderRadius: 3, background: '#22252c', color: '#f3f4f6', cursor: 'pointer', fontSize: 10 }}
                    >
                      {c} ×
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Live Top Pair Signals Radar Strip */}
          {(() => {
            const topSignalEvents = filteredEvents
              .filter((e) => e.impact === 'high' || (e.impact === 'medium' && e.forecast !== null))
              .slice(0, 4);
            if (topSignalEvents.length === 0) return null;
            return (
              <div
                style={{
                  padding: '8px 14px',
                  background: '#0a0b0d',
                  borderBottom: '1px solid rgba(255,255,255,0.06)',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  overflowX: 'auto',
                }}
              >
                <span style={{ fontSize: 10, fontWeight: 800, color: '#9ca3af', whiteSpace: 'nowrap', letterSpacing: '0.04em' }}>
                  PAIR SIGNALS:
                </span>
                {topSignalEvents.map((ev) => {
                  const sig = deriveNewsPairSignals(ev);
                  const topPairs = (sig.activeSignals.length > 0 ? sig.activeSignals : sig.ifHigherThanForecast).slice(0, 3);
                  const isLeanOrLive = sig.activeSignals.length > 0;
                  return (
                    <div
                      key={ev.id}
                      onClick={() => setSelectedEvent(ev)}
                      style={{
                        padding: '4px 10px',
                        borderRadius: 5,
                        background: '#121419',
                        border: `1px solid ${ev.impact === 'high' ? 'rgba(239,68,68,0.35)' : 'rgba(255,255,255,0.1)'}`,
                        display: 'flex',
                        alignItems: 'center',
                        gap: 8,
                        cursor: 'pointer',
                        whiteSpace: 'nowrap',
                        flexShrink: 0,
                      }}
                    >
                      <span style={{ fontSize: 10.5, fontWeight: 800, color: '#f4f4f5' }}>
                        {ev.currency} {ev.title}
                      </span>
                      <span style={{ fontSize: 9.5, color: '#71717a' }}>
                        {isLeanOrLive ? (sig.mode === 'ACTUAL_RELEASED' ? 'LIVE' : 'FC LEAN') : 'IF BEAT:'}
                      </span>
                      <div style={{ display: 'flex', gap: 5 }}>
                        {topPairs.map((p) => (
                          <span
                            key={p.symbol}
                            style={{
                              fontSize: 10,
                              fontWeight: 800,
                              color: p.direction === 'UP' ? '#34d399' : p.direction === 'DOWN' ? '#f87171' : '#fbbf24',
                            }}
                          >
                            {p.symbol.replace('USDT', '')} {p.direction === 'UP' ? '▲' : p.direction === 'DOWN' ? '▼' : '◆'}
                          </span>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            );
          })()}

          {/* 12-Column Forex Factory-Style Table */}
          <div style={{ flex: 1, overflow: 'auto', padding: '0 14px 18px 14px' }}>
            {groupedSections.length === 0 ? (
              <div style={{ textAlign: 'center', padding: 48, color: '#9ca3af' }}>
                <div style={{ fontSize: 14, fontWeight: 700, marginBottom: 6 }}>No Economic Events Match Current Filters</div>
                <div style={{ fontSize: 12 }}>Try expanding your date window ("Next Week" or "This Month") or resetting currency/category filters.</div>
              </div>
            ) : (
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12, minWidth: 980 }}>
                <thead style={{ position: 'sticky', top: 0, background: '#0c0d10', zIndex: 5 }}>
                  <tr style={{ color: '#9ca3af', fontSize: 10.5, textAlign: 'left', borderBottom: '1px solid rgba(255, 255, 255, 0.14)' }}>
                    <th style={{ padding: '8px 6px' }}>Date</th>
                    <th style={{ padding: '8px 6px' }}>Time</th>
                    <th style={{ padding: '8px 6px' }}>Currency</th>
                    <th style={{ padding: '8px 6px' }}>Impact</th>
                    <th style={{ padding: '8px 6px' }}>Event</th>
                    <th style={{ padding: '8px 6px', textAlign: 'center' }}>Alerts</th>
                    <th style={{ padding: '8px 6px', textAlign: 'center' }}>Detail</th>
                    <th style={{ padding: '8px 6px', textAlign: 'right' }}>Actual</th>
                    <th style={{ padding: '8px 6px', textAlign: 'right' }}>Forecast</th>
                    <th style={{ padding: '8px 6px', textAlign: 'right' }}>Previous</th>
                    <th style={{ padding: '8px 6px', textAlign: 'center' }}>Graph</th>
                    <th style={{ padding: '8px 6px', textAlign: 'right' }}>Pair Signals / Action</th>
                  </tr>
                </thead>
                <tbody>
                  {groupedSections.map(([groupLabel, groupRows]) => (
                    <React.Fragment key={groupLabel}>
                      <tr>
                        <td
                          colSpan={12}
                          style={{
                            background: '#13151a',
                            padding: '6px 10px',
                            fontSize: 11,
                            fontWeight: 800,
                            color: '#f3f4f6',
                            borderTop: '1px solid rgba(255,255,255,0.08)',
                            borderBottom: '1px solid rgba(255,255,255,0.06)',
                          }}
                        >
                          {groupLabel} ({groupRows.length})
                        </td>
                      </tr>
                      {groupRows.map((ev) => {
                        const tz = formatTimestampInTimezone(ev.utcTimestampMs, settings.timezone);
                        const isMuted = settings.mutedEventIds.includes(ev.id);
                        const impCol =
                          ev.impact === 'high'
                            ? '#ef4444'
                            : ev.impact === 'medium'
                              ? '#f59e0b'
                              : ev.impact === 'holiday'
                                ? '#f3f4f6'
                                : '#71717a';
                        const actStr =
                          ev.actual !== null
                            ? formatEconomicValue(ev.actual, ev.unit, ev.multiplier, ev.digits, ev.actualText)
                            : 'PENDING';
                        const fcStr = formatEconomicValue(ev.forecast, ev.unit, ev.multiplier, ev.digits, ev.forecastText);
                        const prevStr = formatEconomicValue(ev.previous, ev.unit, ev.multiplier, ev.digits, ev.previousText);
                        const revStr =
                          ev.revisedPrevious !== null
                            ? formatEconomicValue(ev.revisedPrevious, ev.unit, ev.multiplier, ev.digits)
                            : null;
                        const isBeat =
                          ev.actual !== null && ev.forecast !== null && ev.actual > ev.forecast;
                        const isMiss =
                          ev.actual !== null && ev.forecast !== null && ev.actual < ev.forecast;
                        const pairSig = deriveNewsPairSignals(ev);
                        const rowSignals =
                          pairSig.activeSignals.length > 0
                            ? pairSig.activeSignals.slice(0, 2)
                            : pairSig.ifHigherThanForecast.slice(0, 2);

                        return (
                          <tr
                            key={ev.id}
                            onClick={() => setSelectedEvent(ev)}
                            style={{
                              borderBottom: '1px solid rgba(255,255,255,0.04)',
                              cursor: 'pointer',
                              background:
                                ev.impact === 'high' && ev.utcTimestampMs >= nowMs && ev.utcTimestampMs - nowMs < 3600_000
                                  ? 'rgba(239, 68, 68, 0.06)'
                                  : 'transparent',
                            }}
                          >
                            <td style={{ padding: '7px 6px', color: '#9ca3af', whiteSpace: 'nowrap' }}>{tz.dateLabel}</td>
                            <td style={{ padding: '7px 6px', fontFamily: 'monospace', fontWeight: 700, whiteSpace: 'nowrap' }}>
                              {ev.timeMode === 'date' || ev.timeMode === 'tentative' ? 'Tentative' : tz.timeLabel}
                            </td>
                            <td style={{ padding: '7px 6px', fontWeight: 800, color: '#f4f4f5' }}>{ev.currency}</td>
                            <td style={{ padding: '7px 6px' }}>
                              <span
                                style={{
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: 5,
                                  fontSize: 10,
                                  fontWeight: 800,
                                  padding: '2px 6px',
                                  borderRadius: 3,
                                  background: `${impCol}22`,
                                  color: impCol,
                                  border: `1px solid ${impCol}44`,
                                  textTransform: 'uppercase',
                                }}
                              >
                                <span style={{ width: 6, height: 6, borderRadius: 1, background: impCol }} />
                                {ev.impact}
                              </span>
                            </td>
                            <td style={{ padding: '7px 6px' }}>
                              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                                <span style={{ fontWeight: 700, color: '#e4e4e7' }}>{ev.title}</span>
                                {ev.eventStatus !== 'UPCOMING' && ev.eventStatus !== 'RELEASED' && (
                                  <span style={{ fontSize: 9.5, fontWeight: 700, padding: '1px 5px', borderRadius: 3, background: 'rgba(251, 191, 36, 0.16)', color: '#fbbf24' }}>
                                    {ev.eventStatus}
                                  </span>
                                )}
                                <span style={{ fontSize: 9.5, color: '#71717a' }}>[{ev.category.replace('_', ' ')}]</span>
                              </div>
                            </td>
                            <td
                              style={{ padding: '7px 6px', textAlign: 'center' }}
                              onClick={(e) => {
                                e.stopPropagation();
                                newsClientService.toggleMuteEvent(ev.id);
                              }}
                            >
                              <button
                                title={isMuted ? 'Unmute Alert' : 'Mute Alert'}
                                style={{ background: 'none', border: 'none', color: isMuted ? '#52525b' : '#f3f4f6', cursor: 'pointer' }}
                              >
                                {isMuted ? <BellOff size={14} /> : <Bell size={14} />}
                              </button>
                            </td>
                            <td style={{ padding: '7px 6px', textAlign: 'center' }}>
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setSelectedEvent(ev);
                                }}
                                style={{ background: 'none', border: 'none', color: '#9ca3af', cursor: 'pointer' }}
                                title="Inspect Indicator Details"
                              >
                                <Info size={14} />
                              </button>
                            </td>
                            <td
                              style={{
                                padding: '7px 6px',
                                textAlign: 'right',
                                fontWeight: 800,
                                fontFamily: 'monospace',
                                color:
                                  ev.actual === null
                                    ? '#fbbf24'
                                    : isBeat
                                      ? '#34d399'
                                      : isMiss
                                        ? '#f87171'
                                        : '#f4f4f5',
                              }}
                            >
                              {ev.actual === null ? (
                                <span style={{ fontSize: 10, padding: '1px 5px', borderRadius: 3, background: 'rgba(251,191,36,0.12)', border: '1px solid rgba(251,191,36,0.3)' }}>
                                  PENDING
                                </span>
                              ) : (
                                actStr
                              )}
                            </td>
                            <td style={{ padding: '7px 6px', textAlign: 'right', fontFamily: 'monospace', color: '#d4d4d8' }}>
                              {fcStr}
                            </td>
                            <td style={{ padding: '7px 6px', textAlign: 'right', fontFamily: 'monospace', color: '#9ca3af' }}>
                              <div>{prevStr}</div>
                              {revStr && (
                                <div style={{ fontSize: 9.5, color: '#fbbf24' }} title={`Original previous: ${prevStr}`}>
                                  Rev: {revStr}
                                </div>
                              )}
                            </td>
                            <td style={{ padding: '7px 6px', textAlign: 'center' }}>
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setSelectedEvent(ev);
                                }}
                                title="Historical Release & Surprise Graph"
                                style={{ background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.08)', borderRadius: 4, padding: '3px 6px', color: '#f3f4f6', cursor: 'pointer' }}
                              >
                                <BarChart2 size={13} />
                              </button>
                            </td>
                            <td style={{ padding: '7px 6px', textAlign: 'right', whiteSpace: 'nowrap' }}>
                              <div style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                                {rowSignals.map((p) => {
                                  const isConditional = pairSig.activeSignals.length === 0;
                                  const col = p.direction === 'UP' ? '#34d399' : p.direction === 'DOWN' ? '#f87171' : '#fbbf24';
                                  return (
                                    <span
                                      key={p.symbol}
                                      title={isConditional ? `If Beat (> Forecast): ${p.reason}` : p.reason}
                                      style={{
                                        padding: '2px 5px',
                                        borderRadius: 3,
                                        background: `${col}15`,
                                        border: `1px solid ${col}40`,
                                        fontSize: 9.5,
                                        fontWeight: 800,
                                        color: col,
                                      }}
                                    >
                                      {isConditional ? '↑Fc ' : ''}
                                      {p.symbol.replace('USDT', '')}{' '}
                                      {p.direction === 'UP' ? '▲' : p.direction === 'DOWN' ? '▼' : '◆'}
                                    </span>
                                  );
                                })}
                                <button
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setSelectedEvent(ev);
                                  }}
                                  style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: 3,
                                    padding: '3px 7px',
                                    borderRadius: 4,
                                    fontSize: 10,
                                    fontWeight: 700,
                                    cursor: 'pointer',
                                    background: '#1c1f26',
                                    border: '1px solid rgba(255, 255, 255, 0.16)',
                                    color: '#f3f4f6',
                                  }}
                                >
                                  <Bot size={10} />
                                  View
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </React.Fragment>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}

      {/* ============================================================ */}
      {/* TAB 2: VERIFIED MACRO HEADLINES & SENTIMENT FEED               */}
      {/* ============================================================ */}
      {subTab === 'headlines' && (
        <div style={{ flex: 1, overflowY: 'auto', padding: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ fontSize: 12, color: '#9ca3af', marginBottom: 4 }}>
            Official Central Bank RSS Wires (Federal Reserve FOMC, European Central Bank, Bank of England) & Deduplicated Institutional Headlines.
          </div>
          {headlines.length === 0 ? (
            <div style={{ padding: 32, textAlign: 'center', color: '#71717a' }}>
              Fetching verified central-bank headlines... Click Sync Now if empty.
            </div>
          ) : (
            headlines.map((h) => {
              const tz = formatTimestampInTimezone(h.publishedAtMs, settings.timezone);
              const sentCol =
                h.sentiment === 'bullish' ? '#34d399' : h.sentiment === 'bearish' ? '#f87171' : '#9ca3af';
              return (
                <div
                  key={h.id}
                  style={{
                    padding: '12px 14px',
                    borderRadius: 8,
                    background: '#101216',
                    border: '1px solid rgba(255,255,255,0.08)',
                    display: 'flex',
                    justifyContent: 'space-between',
                    gap: 14,
                    opacity: h.isRepublish ? 0.65 : 1,
                  }}
                >
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4, flexWrap: 'wrap' }}>
                      <span style={{ fontSize: 10, fontWeight: 800, padding: '1px 6px', borderRadius: 3, background: '#1e2027', color: '#f3f4f6' }}>
                        {h.publisher}
                      </span>
                      <span style={{ fontSize: 10, fontWeight: 700, padding: '1px 6px', borderRadius: 3, background: `${sentCol}20`, color: sentCol, textTransform: 'uppercase' }}>
                        {h.sentiment}
                      </span>
                      {h.isRepublish && (
                        <span style={{ fontSize: 9.5, color: '#fbbf24' }}>[Duplicate / Republished]</span>
                      )}
                      <span style={{ fontSize: 10.5, color: '#71717a' }}>{tz.fullLabel}</span>
                    </div>
                    <div style={{ fontSize: 13.5, fontWeight: 700, color: '#f4f4f5', marginBottom: 4 }}>{h.title}</div>
                    <div style={{ fontSize: 11.5, color: '#9ca3af', lineHeight: 1.45 }}>{h.summary}</div>
                    <div style={{ marginTop: 6, fontSize: 10.5, color: '#71717a' }}>
                      Instruments: {h.relatedInstruments.join(', ')} • {h.eventRelevance}
                    </div>
                  </div>
                  {h.sourceUrl && (
                    <a
                      href={h.sourceUrl}
                      target="_blank"
                      rel="noreferrer"
                      style={{ color: '#f3f4f6', alignSelf: 'flex-start', flexShrink: 0 }}
                      title="Open official source"
                    >
                      <ExternalLink size={15} />
                    </a>
                  )}
                </div>
              );
            })
          )}
        </div>
      )}

      {/* ============================================================ */}
      {/* TAB 3: PREDICTION ACCURACY & AUDIT LEDGER                    */}
      {/* ============================================================ */}
      {subTab === 'predictions' && (
        <div style={{ flex: 1, overflowY: 'auto', padding: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ padding: 12, borderRadius: 8, background: '#101216', border: '1px solid rgba(255, 255, 255, 0.14)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
            <div>
              <div style={{ fontSize: 13, fontWeight: 800, color: '#f4f4f5' }}>
                Versioned Statistical Prediction Audit Ledger
              </div>
              <div style={{ fontSize: 11.5, color: '#9ca3af' }}>
                Every prediction is logged chronologically BEFORE outcome expiration and reconciled post-horizon with realized return, MFE, and MAE.
              </div>
            </div>
            <div style={{ display: 'flex', gap: 16 }}>
              <div>
                <div style={{ fontSize: 10, color: '#9ca3af' }}>LOGGED</div>
                <strong style={{ fontSize: 15 }}>{predStats.total}</strong>
              </div>
              <div>
                <div style={{ fontSize: 10, color: '#9ca3af' }}>EVALUATED</div>
                <strong style={{ fontSize: 15 }}>{predStats.evaluatedCount}</strong>
              </div>
              <div>
                <div style={{ fontSize: 10, color: '#9ca3af' }}>OUTCOME ACCURACY</div>
                <strong style={{ fontSize: 15, color: predStats.acc !== null ? '#34d399' : '#fbbf24' }}>
                  {predStats.evaluatedCount >= 10 && predStats.acc !== null
                    ? `${predStats.acc}% (${predStats.hits}/${predStats.evaluatedCount})`
                    : 'NOT ENOUGH VALIDATED DATA'}
                </strong>
              </div>
            </div>
          </div>

          {predictionHistory.length === 0 ? (
            <div style={{ padding: 36, textAlign: 'center', color: '#9ca3af' }}>
              No predictions logged yet. Click any Economic Event row with sufficient validated sample size to record and track live predictions.
            </div>
          ) : (
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 11.5 }}>
              <thead>
                <tr style={{ color: '#9ca3af', borderBottom: '1px solid rgba(255,255,255,0.08)', textAlign: 'left' }}>
                  <th style={{ padding: 7 }}>Model / Type</th>
                  <th style={{ padding: 7 }}>Instrument</th>
                  <th style={{ padding: 7 }}>Event</th>
                  <th style={{ padding: 7 }}>Horizon</th>
                  <th style={{ padding: 7 }}>Predicted (P)</th>
                  <th style={{ padding: 7 }}>Actual Outcome</th>
                  <th style={{ padding: 7 }}>Realized Return</th>
                  <th style={{ padding: 7 }}>MFE / MAE</th>
                  <th style={{ padding: 7 }}>Result</th>
                </tr>
              </thead>
              <tbody>
                {predictionHistory.map((p) => (
                  <tr key={p.id} style={{ borderBottom: '1px solid rgba(255,255,255,0.04)' }}>
                    <td style={{ padding: 7, fontSize: 10.5, color: '#9ca3af' }}>{p.modelType}</td>
                    <td style={{ padding: 7, fontWeight: 700, color: '#f3f4f6' }}>{p.instrument}</td>
                    <td style={{ padding: 7 }}>{p.eventTitle}</td>
                    <td style={{ padding: 7 }}>{p.horizon}</td>
                    <td style={{ padding: 7, fontWeight: 700 }}>
                      {p.predictedDirection} ({p.probUp !== null ? `${Math.round(p.probUp * 100)}%↑ / ${Math.round((p.probDown || 0) * 100)}%↓` : '—'})
                    </td>
                    <td style={{ padding: 7 }}>{p.actualClass || p.status}</td>
                    <td style={{ padding: 7, color: (p.realizedReturnPct || 0) >= 0 ? '#34d399' : '#f87171' }}>
                      {p.realizedReturnPct !== undefined ? `${p.realizedReturnPct}%` : 'Pending'}
                    </td>
                    <td style={{ padding: 7, color: '#9ca3af' }}>
                      {p.mfePct !== undefined ? `${p.mfePct}% / ${p.maePct}%` : '—'}
                    </td>
                    <td style={{ padding: 7 }}>
                      {p.correct === true ? (
                        <CheckCircle2 size={14} style={{ color: '#34d399' }} />
                      ) : p.correct === false ? (
                        <AlertTriangle size={14} style={{ color: '#f87171' }} />
                      ) : (
                        <span style={{ color: '#fbbf24', fontSize: 10 }}>PENDING</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {/* Drawers & Settings Modals */}
      <EventDetailDrawer
        event={selectedEvent}
        timezone={settings.timezone}
        defaultInstrument={currentSymbol}
        defaultHorizon={settings.prediction.preferredHorizon}
        onClose={() => setSelectedEvent(null)}
      />

      <NewsSettingsModal
        isOpen={isSettingsOpen}
        onClose={() => setIsSettingsOpen(false)}
        settings={settings}
        providerStatus={providerStatus}
        onUpdateSettings={(patch) => newsClientService.updateSettings(patch)}
        onProviderUpdated={() => newsClientService.fetchCalendarFromRest().catch(() => {})}
      />
    </div>
  );
};
