/**
 * JARVIS Frontend Live News & Economic Calendar Client Orchestrator
 * Maintains a single shared SSE stream (/api/news/stream) with missed-event recovery,
 * non-duplicate timed notifications (60m/30m/15m/5m/release/actual/time-change),
 * Risk Summary caching for AI ANALYZE TRADE & chart overlays, and settings persistence.
 */

import {
  CalendarRangePreset,
  DEFAULT_NEWS_TERMINAL_SETTINGS,
  EconomicEvent,
  EconomicEventCategory,
  EconomicImpactLevel,
  MacroNewsHeadline,
  NewsLiveUpdateEvent,
  NewsProviderStatus,
  NewsRiskSummary,
  NewsTerminalSettings,
  PredictionHorizon,
  AIEventExplanationReport,
} from '../../types/news';
import { doesEventAffectInstrument, formatTimestampInTimezone } from './EconomicKnowledgeBase';

export interface ActiveNewsNotification {
  id: string;
  eventId: string;
  title: string;
  currency: string;
  impact: EconomicImpactLevel;
  kind: 'upcoming' | 'actual_released' | 'time_changed' | 'forecast_changed';
  message: string;
  timestampMs: number;
}

const STORAGE_KEY_SETTINGS = 'jarvis_news_terminal_settings_v2';

class NewsClientService {
  private events: EconomicEvent[] = [];
  private headlines: MacroNewsHeadline[] = [];
  private providerStatus: NewsProviderStatus | null = null;
  private sseConnectionState: 'CONNECTING' | 'CONNECTED' | 'RECONNECTING' | 'DISCONNECTED' = 'DISCONNECTED';
  private eventSource: EventSource | null = null;
  private lastReceivedMs = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private alertTimer: ReturnType<typeof setInterval> | null = null;

  private settings: NewsTerminalSettings = this.loadSettings();
  private listeners = new Set<() => void>();
  private alertListeners = new Set<(alert: ActiveNewsNotification) => void>();

  // Alert deduplication & cooldown tracking
  private firedAlertKeys = new Set<string>();
  private lastAlertByEventId = new Map<string, number>();

  // Risk summary cache keyed by symbol
  private riskCache = new Map<string, { fetchedAtMs: number; summary: NewsRiskSummary }>();

  private loadSettings(): NewsTerminalSettings {
    try {
      if (typeof window === 'undefined') return DEFAULT_NEWS_TERMINAL_SETTINGS;
      const raw = localStorage.getItem(STORAGE_KEY_SETTINGS);
      if (!raw) return DEFAULT_NEWS_TERMINAL_SETTINGS;
      const parsed = JSON.parse(raw) as Partial<NewsTerminalSettings>;
      return {
        ...DEFAULT_NEWS_TERMINAL_SETTINGS,
        ...parsed,
        notifications: {
          ...DEFAULT_NEWS_TERMINAL_SETTINGS.notifications,
          ...(parsed.notifications || {}),
        },
        prediction: {
          ...DEFAULT_NEWS_TERMINAL_SETTINGS.prediction,
          ...(parsed.prediction || {}),
        },
        chartOverlay: {
          ...DEFAULT_NEWS_TERMINAL_SETTINGS.chartOverlay,
          ...(parsed.chartOverlay || {}),
        },
        riskRules: {
          ...DEFAULT_NEWS_TERMINAL_SETTINGS.riskRules,
          ...(parsed.riskRules || {}),
        },
      };
    } catch {
      return DEFAULT_NEWS_TERMINAL_SETTINGS;
    }
  }

  public getSettings(): NewsTerminalSettings {
    return this.settings;
  }

  public updateSettings(patch: Partial<NewsTerminalSettings>): void {
    this.settings = {
      ...this.settings,
      ...patch,
      notifications: {
        ...this.settings.notifications,
        ...(patch.notifications || {}),
      },
      prediction: {
        ...this.settings.prediction,
        ...(patch.prediction || {}),
      },
      chartOverlay: {
        ...this.settings.chartOverlay,
        ...(patch.chartOverlay || {}),
      },
      riskRules: {
        ...this.settings.riskRules,
        ...(patch.riskRules || {}),
      },
    };
    try {
      if (typeof window !== 'undefined') {
        localStorage.setItem(STORAGE_KEY_SETTINGS, JSON.stringify(this.settings));
      }
    } catch {}
    this.notify();
  }

  public resetFilters(): void {
    this.updateSettings({
      datePreset: 'this_week',
      customFromDate: '',
      customToDate: '',
      selectedCurrencies: ['USD', 'EUR', 'GBP', 'JPY', 'CAD', 'AUD'],
      selectedImpacts: ['high', 'medium'],
      selectedCategories: [],
      searchQuery: '',
    });
  }

  public toggleMuteEvent(eventId: string): void {
    const muted = new Set(this.settings.mutedEventIds);
    if (muted.has(eventId)) muted.delete(eventId);
    else muted.add(eventId);
    this.updateSettings({ mutedEventIds: Array.from(muted) });
  }

  public subscribe(cb: () => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  public onAlert(cb: (a: ActiveNewsNotification) => void): () => void {
    this.alertListeners.add(cb);
    return () => this.alertListeners.delete(cb);
  }

  private notify(): void {
    this.listeners.forEach((cb) => {
      try { cb(); } catch {}
    });
  }

  public startLiveStream(): void {
    if (typeof window === 'undefined' || typeof EventSource === 'undefined') return;
    if (this.eventSource) return;

    this.connectSse();
    if (!this.alertTimer) {
      this.alertTimer = setInterval(() => this.evaluateUpcomingNotifications(), 15_000);
    }
  }

  public stopLiveStream(): void {
    if (this.eventSource) {
      this.eventSource.close();
      this.eventSource = null;
    }
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.alertTimer) {
      clearInterval(this.alertTimer);
      this.alertTimer = null;
    }
    this.sseConnectionState = 'DISCONNECTED';
    this.notify();
  }

  private connectSse(): void {
    if (this.eventSource) {
      this.eventSource.close();
      this.eventSource = null;
    }
    this.sseConnectionState = this.lastReceivedMs > 0 ? 'RECONNECTING' : 'CONNECTING';
    this.notify();

    const url = `/api/news/stream${this.lastReceivedMs > 0 ? `?sinceMs=${this.lastReceivedMs}` : ''}`;
    const es = new EventSource(url);
    this.eventSource = es;

    es.onopen = () => {
      this.sseConnectionState = 'CONNECTED';
      this.notify();
    };

    es.onmessage = (evt) => {
      try {
        const msg = JSON.parse(evt.data) as NewsLiveUpdateEvent;
        this.lastReceivedMs = Math.max(this.lastReceivedMs, msg.timestampMs || Date.now());
        this.handleLiveMessage(msg);
      } catch {}
    };

    es.onerror = () => {
      es.close();
      this.eventSource = null;
      this.sseConnectionState = 'RECONNECTING';
      this.notify();

      if (!this.reconnectTimer) {
        this.reconnectTimer = setTimeout(() => {
          this.reconnectTimer = null;
          this.connectSse();
        }, 5000);
      }
    };
  }

  private handleLiveMessage(msg: NewsLiveUpdateEvent): void {
    if (msg.type === 'snapshot') {
      if (Array.isArray(msg.events)) {
        this.events = msg.events.slice().sort((a, b) => a.utcTimestampMs - b.utcTimestampMs);
      }
      if (Array.isArray(msg.headlines)) {
        this.headlines = msg.headlines;
      }
      if (msg.providerStatus) {
        this.providerStatus = msg.providerStatus;
      }
      this.notify();
      this.evaluateUpcomingNotifications();
      return;
    }

    if (msg.type === 'provider_status' && msg.providerStatus) {
      this.providerStatus = msg.providerStatus;
      this.notify();
      return;
    }

    if (msg.type === 'headlines_updated' && Array.isArray(msg.headlines)) {
      this.headlines = msg.headlines;
      this.notify();
      return;
    }

    if (msg.event) {
      const idx = this.events.findIndex((e) => e.id === msg.event!.id);
      if (idx >= 0) {
        this.events = [
          ...this.events.slice(0, idx),
          msg.event,
          ...this.events.slice(idx + 1),
        ];
      } else {
        this.events = [...this.events, msg.event].sort((a, b) => a.utcTimestampMs - b.utcTimestampMs);
      }

      if (msg.type === 'actual_released' && this.settings.notifications.notifyOnActualPublished) {
        this.emitNotification(
          msg.event,
          'actual_released',
          `actual_${msg.event.version}`,
          `ACTUAL RELEASED: ${msg.event.currency} ${msg.event.title} = ${msg.event.actual} (Fc: ${msg.event.forecast ?? '—'})`
        );
      } else if (msg.type === 'time_changed' && this.settings.notifications.notifyOnTimeChange) {
        const tz = formatTimestampInTimezone(msg.event.utcTimestampMs, this.settings.timezone);
        this.emitNotification(
          msg.event,
          'time_changed',
          `resched_${msg.event.version}`,
          `RESCHEDULED: ${msg.event.currency} ${msg.event.title} moved to ${tz.fullLabel}`
        );
      }

      this.riskCache.clear();
      this.notify();
    }
  }

  private evaluateUpcomingNotifications(): void {
    const n = this.settings.notifications;
    if (!n.enabled) return;
    const now = Date.now();
    for (const ev of this.events) {
      if (this.settings.mutedEventIds.includes(ev.id)) continue;
      if (ev.actual !== null || ev.eventStatus === 'CANCELLED') continue;
      const diffMs = ev.utcTimestampMs - now;
      if (diffMs < -60_000 || diffMs > 62 * 60_000) continue;

      const mins = Math.round(diffMs / 60_000);
      if (n.notifyAtRelease && mins <= 0 && mins >= -1) {
        this.emitNotification(ev, 'upcoming', 't0', `RELEASE NOW: ${ev.currency} ${ev.title}`);
      } else if (n.notify5mBefore && mins <= 5 && mins >= 3) {
        this.emitNotification(ev, 'upcoming', 't5', `5m WARNING: ${ev.currency} ${ev.title} (${ev.impact.toUpperCase()})`);
      } else if (n.notify15mBefore && mins <= 15 && mins >= 12) {
        this.emitNotification(ev, 'upcoming', 't15', `15m ALERT: ${ev.currency} ${ev.title}`);
      } else if (n.notify30mBefore && mins <= 30 && mins >= 27) {
        this.emitNotification(ev, 'upcoming', 't30', `30m ALERT: ${ev.currency} ${ev.title}`);
      } else if (n.notify60mBefore && mins <= 60 && mins >= 57) {
        this.emitNotification(ev, 'upcoming', 't60', `60m NOTICE: ${ev.currency} ${ev.title}`);
      }
    }
  }

  private emitNotification(
    ev: EconomicEvent,
    kind: ActiveNewsNotification['kind'],
    stageKey: string,
    message: string
  ): void {
    const n = this.settings.notifications;
    if (!n.enabled) return;
    if (this.settings.mutedEventIds.includes(ev.id)) return;
    if (ev.impact === 'high' && !n.includeHighImpact) return;
    if (ev.impact === 'medium' && !n.includeMediumImpact) return;
    if ((ev.impact === 'low' || ev.impact === 'holiday') && !n.includeLowImpact) return;

    const dedupKey = `${ev.id}::${kind}::${stageKey}`;
    if (this.firedAlertKeys.has(dedupKey)) return;

    const lastAt = this.lastAlertByEventId.get(ev.id) || 0;
    const now = Date.now();
    if (kind === 'upcoming' && now - lastAt < n.cooldownSec * 1000) return;

    this.firedAlertKeys.add(dedupKey);
    this.lastAlertByEventId.set(ev.id, now);

    const payload: ActiveNewsNotification = {
      id: `${dedupKey}_${now}`,
      eventId: ev.id,
      title: ev.title,
      currency: ev.currency,
      impact: ev.impact,
      kind,
      message,
      timestampMs: now,
    };

    if (n.inAppToasts) {
      this.alertListeners.forEach((cb) => {
        try { cb(payload); } catch {}
      });
    }

    if (n.soundEnabled && typeof window !== 'undefined') {
      try {
        const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
        if (AudioCtx) {
          const ctx = new AudioCtx();
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = 'sine';
          osc.frequency.value = ev.impact === 'high' ? 880 : 620;
          gain.gain.value = 0.04;
          osc.connect(gain);
          gain.connect(ctx.destination);
          osc.start();
          osc.stop(ctx.currentTime + 0.14);
        }
      } catch {}
    }

    if (n.browserNotifications && typeof Notification !== 'undefined' && Notification.permission === 'granted') {
      try {
        new Notification(`JARVIS ${ev.impact.toUpperCase()} NEWS • ${ev.currency}`, { body: message });
      } catch {}
    }
  }

  public getState() {
    return {
      events: this.events,
      headlines: this.headlines,
      providerStatus: this.providerStatus,
      sseConnectionState: this.sseConnectionState,
      settings: this.settings,
    };
  }

  public async forceSyncNow(): Promise<void> {
    const res = await fetch('/api/news/sync', { method: 'POST' });
    if (res.ok) {
      await this.fetchCalendarFromRest();
    }
  }

  public async fetchCalendarFromRest(): Promise<void> {
    const now = Date.now();
    const res = await fetch(`/api/news/calendar?fromMs=${now - 45 * 86_400_000}&toMs=${now + 21 * 86_400_000}`);
    if (!res.ok) return;
    const json = await res.json();
    if (Array.isArray(json.events)) {
      this.events = json.events;
    }
    if (Array.isArray(json.headlines)) {
      this.headlines = json.headlines;
    }
    if (json.status && typeof json.status === 'object' && json.status.activeProvider) {
      this.providerStatus = json.status;
    }
    this.riskCache.clear();
    this.notify();
  }

  public async fetchEventDetail(
    eventId: string,
    instrument: string,
    horizon: PredictionHorizon
  ) {
    const url = `/api/news/event/${encodeURIComponent(eventId)}?instrument=${encodeURIComponent(instrument)}&horizon=${horizon}&minSampleSize=${this.settings.prediction.minHistoricalSampleSize}`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  }

  public async fetchEventExplanation(
    eventId: string,
    instrument: string,
    useLlm: boolean = false
  ): Promise<AIEventExplanationReport> {
    const res = await fetch('/api/news/explain', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        eventId,
        instrument,
        horizon: this.settings.prediction.preferredHorizon,
        timezone: this.settings.timezone,
        minSampleSize: this.settings.prediction.minHistoricalSampleSize,
        useLlm,
      }),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = await res.json();
    return json.report;
  }

  public async fetchPredictionHistory() {
    const res = await fetch('/api/news/predictions/history?limit=120');
    if (!res.ok) return [];
    const json = await res.json();
    return json.records || [];
  }

  /**
   * Non-blocking risk summary accessor for AI ANALYZE TRADE & Chart Risk Banner.
   * Immediately returns synchronous fallback computed from local live events,
   * while asynchronously refreshing statistical prediction summary from backend.
   */
  public getCachedOrSyncRiskSummary(instrument: string): NewsRiskSummary {
    const cached = this.riskCache.get(instrument);
    if (cached && Date.now() - cached.fetchedAtMs < 45_000) {
      return cached.summary;
    }
    // Kick off async background refresh
    this.refreshRiskSummaryAsync(instrument).catch(() => {});

    const now = Date.now();
    const relevant = this.events.filter((ev) => doesEventAffectInstrument(ev, instrument) >= 40);
    const upcomingHigh = relevant
      .filter((ev) => ev.impact === 'high' && ev.utcTimestampMs >= now - 5 * 60_000 && ev.actual === null)
      .sort((a, b) => a.utcTimestampMs - b.utcTimestampMs);
    const recentHigh = relevant
      .filter((ev) => ev.impact === 'high' && ev.utcTimestampMs < now && ev.utcTimestampMs >= now - 2 * 3600_000 && ev.actual !== null)
      .sort((a, b) => b.utcTimestampMs - a.utcTimestampMs);

    const nextEv = upcomingHigh[0] || null;
    const recentEv = recentHigh[0] || null;
    const minsToNext = nextEv ? Math.round((nextEv.utcTimestampMs - now) / 60_000) : null;
    const beforeLimit = this.settings.riskRules.minutesBeforeHighImpact;
    const isHighImminent = minsToNext !== null && minsToNext <= beforeLimit && minsToNext >= -5;

    return {
      instrument,
      affectedCurrencies: Array.from(new Set(relevant.map((e) => e.currency))),
      nextHighImpactEvent: nextEv,
      minutesToNextHighImpact: minsToNext,
      recentReleasedHighImpact: recentEv,
      isElevatedEventRisk: minsToNext !== null && minsToNext <= 60,
      shouldWarnBeforeEntry: this.settings.riskRules.warnBeforeHighImpactNews && isHighImminent,
      shouldBlockPaperSignals: this.settings.riskRules.blockPaperSignalsNearRelease && isHighImminent,
      riskLevel: isHighImminent ? 'HIGH_IMMINENT' : minsToNext !== null && minsToNext <= 60 ? 'ELEVATED' : 'LOW',
      riskReason: nextEv
        ? `${nextEv.currency} High-Impact "${nextEv.title}" in ${minsToNext}m (${nextEv.scheduledTime} UTC).`
        : `No high-impact ${instrument} events in next 48h.`,
      preReleasePrediction: cached?.summary.preReleasePrediction || null,
      postReleasePrediction: cached?.summary.postReleasePrediction || null,
    };
  }

  public async refreshRiskSummaryAsync(instrument: string): Promise<NewsRiskSummary | null> {
    try {
      const url = `/api/news/risk?instrument=${encodeURIComponent(instrument)}&horizon=${this.settings.prediction.preferredHorizon}&minSampleSize=${this.settings.prediction.minHistoricalSampleSize}`;
      const res = await fetch(url);
      if (!res.ok) return null;
      const json = await res.json();
      if (json.risk) {
        this.riskCache.set(instrument, { fetchedAtMs: Date.now(), summary: json.risk });
        return json.risk;
      }
    } catch {}
    return null;
  }

  /**
   * Pure filtering & grouping utility honoring selected display timezone, date range preset,
   * currency filter, impact filter, category filter, and search query.
   */
  public filterEvents(
    events: EconomicEvent[],
    settings: NewsTerminalSettings = this.settings,
    nowMs: number = Date.now()
  ): EconomicEvent[] {
    const tz = settings.timezone || 'Asia/Kolkata';
    const todayInfo = formatTimestampInTimezone(nowMs, tz);
    const tomorrowInfo = formatTimestampInTimezone(nowMs + 86_400_000, tz);

    // Compute week boundaries in selected timezone cleanly
    const dayIdx = new Date(nowMs).getDay(); // 0=Sun..6=Sat
    const startOfWeekMs = nowMs - dayIdx * 86_400_000;
    const endOfWeekMs = startOfWeekMs + 7 * 86_400_000;
    const startOfNextWeekMs = endOfWeekMs;
    const endOfNextWeekMs = startOfNextWeekMs + 7 * 86_400_000;
    const monthPrefix = todayInfo.dateKey.slice(0, 7);

    const search = settings.searchQuery.trim().toLowerCase();
    const majorCcys = new Set(['USD', 'EUR', 'GBP', 'JPY', 'AUD', 'NZD', 'CAD', 'CHF', 'CNY']);

    return events.filter((ev) => {
      // Impact filter
      if (settings.selectedImpacts.length > 0 && !settings.selectedImpacts.includes(ev.impact)) {
        return false;
      }
      // Currency filter (supports explicit "OTHER" bucket)
      if (settings.selectedCurrencies.length > 0) {
        const hasOther = settings.selectedCurrencies.includes('OTHER');
        const matchesExact = settings.selectedCurrencies.includes(ev.currency);
        const matchesOther = hasOther && !majorCcys.has(ev.currency);
        if (!matchesExact && !matchesOther) return false;
      }
      // Category filter
      if (
        settings.selectedCategories.length > 0 &&
        !settings.selectedCategories.includes(ev.category as EconomicEventCategory)
      ) {
        return false;
      }
      // Search filter
      if (
        search &&
        !ev.title.toLowerCase().includes(search) &&
        !ev.currency.toLowerCase().includes(search) &&
        !ev.countryName.toLowerCase().includes(search)
      ) {
        return false;
      }

      const evTz = formatTimestampInTimezone(ev.utcTimestampMs, tz);
      const preset: CalendarRangePreset = settings.datePreset;
      if (preset === 'today') return evTz.dateKey === todayInfo.dateKey;
      if (preset === 'tomorrow') return evTz.dateKey === tomorrowInfo.dateKey;
      if (preset === 'this_week') return ev.utcTimestampMs >= startOfWeekMs - 86_400_000 && ev.utcTimestampMs <= endOfWeekMs + 86_400_000;
      if (preset === 'next_week') return ev.utcTimestampMs >= startOfNextWeekMs && ev.utcTimestampMs <= endOfNextWeekMs;
      if (preset === 'this_month') return evTz.dateKey.startsWith(monthPrefix);
      if (preset === 'previous') return ev.utcTimestampMs < nowMs;
      if (preset === 'custom') {
        if (settings.customFromDate && evTz.dateKey < settings.customFromDate) return false;
        if (settings.customToDate && evTz.dateKey > settings.customToDate) return false;
      }
      return true;
    });
  }
}

export const newsClientService = new NewsClientService();
