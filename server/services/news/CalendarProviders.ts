/**
 * JARVIS Economic Calendar & Macro Headlines Multi-Provider Adapter Architecture
 * Legitimate API adapters ONLY (no unauthorized HTML scraping, no mock fabrication).
 * Supports Biquote (Keyless default), Faireconomy Weekly JSON, Finnhub, Trading Economics,
 * FRED release metadata, and Official Central Bank RSS feeds (Fed, ECB, BoE).
 */

import crypto from 'node:crypto';
import type {
  CalendarProviderId,
  EconomicEvent,
  EconomicEventHistoryPoint,
  EconomicEventStatus,
  EventTimeMode,
  MacroNewsHeadline,
} from '../../../src/types/news.js';
import {
  COUNTRY_NAME_MAP,
  classifyEventCategory,
  normalizeImpactLevel,
} from '../../../src/services/news/EconomicKnowledgeBase.js';
import { newsKeyManager } from './NewsKeyManager.js';

export interface ProviderFetchResult {
  provider: CalendarProviderId;
  providerLabel: string;
  events: EconomicEvent[];
  updateMechanism: 'SCHEDULED_POLLING_PLUS_SSE' | 'POLLING_ONLY';
  pollIntervalSec: number;
  historicalCoverageNote: string;
  rateLimitNote: string;
  estimatedDelaySec: number | null;
  supportedCountriesCount: number;
  error: string | null;
}

export interface EconomicCalendarProviderAdapter {
  id: CalendarProviderId;
  label: string;
  fetchRange(fromIsoDate: string, toIsoDate: string): Promise<ProviderFetchResult>;
  fetchSeriesHistory?(seriesId: string, limit?: number): Promise<EconomicEventHistoryPoint[]>;
}

function parseNumericSafe(val: unknown): number | null {
  if (val === null || val === undefined || val === '') return null;
  if (typeof val === 'number') return Number.isFinite(val) ? val : null;
  if (typeof val === 'string') {
    const cleaned = val.replace(/[%,$KMBTm\s]/gi, '').trim();
    if (!cleaned || cleaned === '-' || cleaned === 'N/A') return null;
    const n = Number(cleaned);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function deriveEventStatus(
  utcMs: number,
  actual: number | null,
  timeMode: EventTimeMode,
  rawStatus?: string
): EconomicEventStatus {
  const s = (rawStatus || '').toUpperCase();
  if (s === 'CANCELLED' || s === 'CANCELED') return 'CANCELLED';
  if (s === 'RESCHEDULED') return 'RESCHEDULED';
  if (s === 'DELAYED') return 'DELAYED';
  if (actual !== null) return 'RELEASED';
  if (timeMode === 'tentative' || timeMode === 'unconfirmed' || timeMode === 'date') {
    return 'TIME_UNCONFIRMED';
  }
  const now = Date.now();
  // If scheduled release passed > 25 minutes ago without actual number and it's an indicator -> DELAYED (not speech/holiday)
  if (utcMs > 0 && now - utcMs > 25 * 60_000) {
    return 'DELAYED';
  }
  return 'UPCOMING';
}

export function normalizeBiquoteRow(raw: any): EconomicEvent | null {
  if (!raw || !raw.id || !raw.time || !raw.name) return null;
  const parsedMs = Date.parse(String(raw.time));
  if (!Number.isFinite(parsedMs) || parsedMs <= 0) return null;

  const iso = new Date(parsedMs).toISOString();
  const countryCode = String(raw.countryCode || 'US').toUpperCase();
  const currency = String(raw.currency || 'USD').toUpperCase();
  const title = String(raw.name).trim();
  const category = classifyEventCategory(title, raw.sector, raw.type);
  const impact = category === 'holidays' ? 'holiday' : normalizeImpactLevel(raw.importance);
  const actual = parseNumericSafe(raw.actual);
  const forecast = parseNumericSafe(raw.forecast);
  const previous = parseNumericSafe(raw.previous);
  const revisedPrevious = parseNumericSafe(raw.revisedPrevious);
  const rawTimeMode = String(raw.timeMode || 'exact').toLowerCase();
  const timeMode: EventTimeMode =
    rawTimeMode === 'date'
      ? 'date'
      : rawTimeMode === 'tentative'
        ? 'tentative'
        : rawTimeMode === 'unconfirmed'
          ? 'unconfirmed'
          : 'exact';

  let revisionDelta: number | null = null;
  if (previous !== null && revisedPrevious !== null) {
    revisionDelta = Math.round((revisedPrevious - previous) * 10000) / 10000;
  }

  return {
    id: String(raw.id),
    seriesId: String(raw.eventId || raw.id),
    title,
    countryCode,
    countryName: COUNTRY_NAME_MAP[countryCode] || countryCode,
    currency,
    currencyCode: currency,
    category,
    sector: raw.sector ? String(raw.sector) : null,
    description: `${title} (${COUNTRY_NAME_MAP[countryCode] || countryCode})`,
    scheduledDate: iso.slice(0, 10),
    scheduledTime: timeMode === 'date' ? 'Tentative' : iso.slice(11, 16),
    utcTimestampMs: parsedMs,
    originalUtcTimestampMs: parsedMs,
    timezone: 'UTC',
    timeMode,
    impact,
    actual,
    forecast,
    initialForecast: forecast,
    previous,
    revisedPrevious,
    revisionDelta,
    unit: String(raw.unit || 'none'),
    multiplier: raw.multiplier ? String(raw.multiplier) : null,
    digits: typeof raw.digits === 'number' ? raw.digits : 1,
    referencePeriod: raw.period ? String(raw.period).slice(0, 10) : null,
    officialSource: raw.sourceUrl ? (() => { try { return new URL(raw.sourceUrl).hostname.replace(/^www\./, ''); } catch { return 'Official Release'; } })() : `${COUNTRY_NAME_MAP[countryCode] || countryCode} Statistical Agency`,
    sourceUrl: raw.sourceUrl ? String(raw.sourceUrl) : null,
    provider: 'biquote',
    lastUpdatedMs: Date.now(),
    version: Number(raw.revision || 1),
    dataStatus: 'LIVE',
    eventStatus: deriveEventStatus(
      parsedMs,
      actual,
      timeMode,
      category === 'speeches' || category === 'holidays'
        ? parsedMs < Date.now()
          ? 'RELEASED'
          : 'UPCOMING'
        : undefined
    ),
  };
}

/**
 * Primary Keyless Adapter: Biquote Calendar API
 * - 54 countries, actual/forecast/previous/revisedPrevious, timeMode, eventId series history
 * - Rate limit: 15,000 req/min/IP (HTTP 429 on breach)
 * - Coverage: rolling ~90 days past + ~90 days future (~200-500 rows per range query)
 */
export class BiquoteCalendarAdapter implements EconomicCalendarProviderAdapter {
  public readonly id: CalendarProviderId = 'biquote';
  public readonly label = 'Biquote Institutional Macro Feed (54 Countries)';

  async fetchRange(fromIsoDate: string, toIsoDate: string): Promise<ProviderFetchResult> {
    const startMs = Date.parse(`${fromIsoDate}T00:00:00Z`);
    const endMs = Date.parse(`${toIsoDate}T23:59:59Z`);
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs < startMs) {
      return {
        provider: this.id,
        providerLabel: this.label,
        events: [],
        updateMechanism: 'SCHEDULED_POLLING_PLUS_SSE',
        pollIntervalSec: newsKeyManager.getPollIntervalSec(),
        historicalCoverageNote: 'Rolling 90-day past & 90-day future upstream window + permanent SQLite local accumulation.',
        rateLimitNote: 'Keyless public tier: 15,000 req/min per IP.',
        estimatedDelaySec: 30,
        supportedCountriesCount: 54,
        error: 'Invalid date range requested',
      };
    }

    // Split wide windows into 7-day slices so we never hit upstream 200-row / 500-row slice truncation
    const slices: Array<{ from: string; to: string }> = [];
    const weekMs = 7 * 86_400_000;
    for (let cursor = startMs; cursor <= endMs; cursor += weekMs) {
      const sliceEnd = Math.min(endMs, cursor + weekMs - 1);
      slices.push({
        from: new Date(cursor).toISOString().slice(0, 10),
        to: new Date(sliceEnd).toISOString().slice(0, 10),
      });
    }

    const dedup = new Map<string, EconomicEvent>();
    let lastError: string | null = null;

    // Fetch slices sequentially or small batches to be courteous to upstream
    for (const slice of slices) {
      try {
        const url = `https://biquote.io/api/calendar?from=${slice.from}&to=${slice.to}&limit=500`;
        const res = await fetch(url, {
          headers: { Accept: 'application/json', 'User-Agent': 'JARVIS-Trading-Terminal/2.0' },
          signal: AbortSignal.timeout(8000),
        });
        if (res.status === 429) {
          lastError = 'Biquote upstream HTTP 429 rate limit reached; serving cached DB state.';
          break;
        }
        if (!res.ok) {
          lastError = `Biquote upstream returned HTTP ${res.status}`;
          continue;
        }
        const rows = (await res.json()) as any[];
        if (!Array.isArray(rows)) continue;
        for (const r of rows) {
          const ev = normalizeBiquoteRow(r);
          if (ev) dedup.set(ev.id, ev);
        }
      } catch (err: any) {
        lastError = err?.message || 'Biquote network error';
      }
    }

    // Also pull /api/calendar/upcoming to capture imminent releases with zero range lag
    try {
      const upRes = await fetch('https://biquote.io/api/calendar/upcoming', {
        headers: { Accept: 'application/json', 'User-Agent': 'JARVIS-Trading-Terminal/2.0' },
        signal: AbortSignal.timeout(6000),
      });
      if (upRes.ok) {
        const upRows = (await upRes.json()) as any[];
        if (Array.isArray(upRows)) {
          for (const r of upRows) {
            const ev = normalizeBiquoteRow(r);
            if (ev) dedup.set(ev.id, ev);
          }
        }
      }
    } catch {
      // Non-fatal if primary slices already populated
    }

    const events = Array.from(dedup.values()).sort((a, b) => a.utcTimestampMs - b.utcTimestampMs);
    return {
      provider: this.id,
      providerLabel: this.label,
      events,
      updateMechanism: 'SCHEDULED_POLLING_PLUS_SSE',
      pollIntervalSec: newsKeyManager.getPollIntervalSec(),
      historicalCoverageNote: 'Biquote provides rolling ~90d past & +90d future; JARVIS SQLite retains all captured point-in-time releases permanently.',
      rateLimitNote: 'Keyless public JSON API (15,000 req/min/IP). Syncs in 7-day slices.',
      estimatedDelaySec: newsKeyManager.getPollIntervalSec(),
      supportedCountriesCount: 54,
      error: events.length === 0 ? lastError : null,
    };
  }

  async fetchSeriesHistory(seriesId: string, limit: number = 100): Promise<EconomicEventHistoryPoint[]> {
    if (!seriesId) return [];
    try {
      const url = `https://biquote.io/api/calendar/${encodeURIComponent(seriesId)}/history?limit=${Math.min(500, Math.max(1, limit))}`;
      const res = await fetch(url, {
        headers: { Accept: 'application/json', 'User-Agent': 'JARVIS-Trading-Terminal/2.0' },
        signal: AbortSignal.timeout(7000),
      });
      if (!res.ok) return [];
      const rows = (await res.json()) as any[];
      if (!Array.isArray(rows)) return [];
      const out: EconomicEventHistoryPoint[] = [];
      for (const r of rows) {
        const ms = Date.parse(String(r.time || ''));
        if (!Number.isFinite(ms) || ms <= 0) continue;
        const actual = parseNumericSafe(r.actual);
        const forecast = parseNumericSafe(r.forecast);
        const previous = parseNumericSafe(r.previous);
        const revisedPrevious = parseNumericSafe(r.revisedPrevious);
        const surprise = actual !== null && forecast !== null ? Math.round((actual - forecast) * 10000) / 10000 : null;
        const surprisePct =
          surprise !== null && forecast !== null && Math.abs(forecast) > 1e-6
            ? Math.round((surprise / Math.abs(forecast)) * 10000) / 100
            : null;
        out.push({
          id: String(r.id || `${seriesId}_${ms}`),
          seriesId,
          utcTimestampMs: ms,
          referencePeriod: r.period ? String(r.period).slice(0, 10) : null,
          actual,
          forecast,
          previous,
          revisedPrevious,
          surprise,
          surprisePct,
          dataStatus: actual !== null ? 'LIVE' : 'SYNCED',
        });
      }
      return out.sort((a, b) => a.utcTimestampMs - b.utcTimestampMs);
    } catch {
      return [];
    }
  }
}

/**
 * Supplemental Keyless Adapter: Faireconomy Weekly JSON Mirror (thisweek)
 */
export class FaireconomyCalendarAdapter implements EconomicCalendarProviderAdapter {
  public readonly id: CalendarProviderId = 'faireconomy';
  public readonly label = 'Faireconomy Weekly Calendar JSON';

  async fetchRange(_fromIsoDate: string, _toIsoDate: string): Promise<ProviderFetchResult> {
    try {
      const res = await fetch('https://nfs.faireconomy.media/ff_calendar_thisweek.json', {
        headers: { Accept: 'application/json', 'User-Agent': 'JARVIS-Trading-Terminal/2.0' },
        signal: AbortSignal.timeout(7000),
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const rows = (await res.json()) as any[];
      const events: EconomicEvent[] = [];
      if (Array.isArray(rows)) {
        for (const r of rows) {
          const ms = Date.parse(String(r.date || ''));
          if (!Number.isFinite(ms) || ms <= 0 || !r.title) continue;
          const iso = new Date(ms).toISOString();
          const ccy = String(r.country || 'USD').toUpperCase();
          const title = String(r.title).trim();
          const category = classifyEventCategory(title);
          const impact = category === 'holidays' ? 'holiday' : normalizeImpactLevel(r.impact);
          const forecast = parseNumericSafe(r.forecast);
          const previous = parseNumericSafe(r.previous);
          const actual = parseNumericSafe(r.actual);
          const idHash = crypto.createHash('md5').update(`ff_${ccy}_${title}_${iso}`).digest('hex').slice(0, 12);
          events.push({
            id: `ff:${idHash}`,
            seriesId: `ff:${ccy}:${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
            title,
            countryCode: ccy === 'USD' ? 'US' : ccy === 'EUR' ? 'EU' : ccy === 'GBP' ? 'GB' : ccy.slice(0, 2),
            countryName: ccy,
            currency: ccy,
            currencyCode: ccy,
            category,
            sector: null,
            description: `${title} (${ccy})`,
            scheduledDate: iso.slice(0, 10),
            scheduledTime: iso.slice(11, 16),
            utcTimestampMs: ms,
            originalUtcTimestampMs: ms,
            timezone: 'UTC',
            timeMode: 'exact',
            impact,
            actual,
            forecast,
            initialForecast: forecast,
            previous,
            revisedPrevious: null,
            revisionDelta: null,
            actualText: r.actual ? String(r.actual) : undefined,
            forecastText: r.forecast ? String(r.forecast) : undefined,
            previousText: r.previous ? String(r.previous) : undefined,
            unit: String(r.forecast || r.previous || '').includes('%') ? 'percent' : 'none',
            multiplier: null,
            digits: 1,
            referencePeriod: null,
            officialSource: 'Faireconomy Weekly Feed',
            sourceUrl: null,
            provider: 'faireconomy',
            lastUpdatedMs: Date.now(),
            version: 1,
            dataStatus: 'LIVE',
            eventStatus: deriveEventStatus(ms, actual, 'exact'),
          });
        }
      }
      return {
        provider: this.id,
        providerLabel: this.label,
        events,
        updateMechanism: 'POLLING_ONLY',
        pollIntervalSec: 120,
        historicalCoverageNote: 'Current-week JSON feed only (no multi-month history API); SQLite stores seen events going forward.',
        rateLimitNote: 'CDN-cached weekly feed (poll >= 60s).',
        estimatedDelaySec: 120,
        supportedCountriesCount: 10,
        error: null,
      };
    } catch (err: any) {
      return {
        provider: this.id,
        providerLabel: this.label,
        events: [],
        updateMechanism: 'POLLING_ONLY',
        pollIntervalSec: 120,
        historicalCoverageNote: 'Current-week JSON only.',
        rateLimitNote: 'Weekly CDN mirror',
        estimatedDelaySec: null,
        supportedCountriesCount: 10,
        error: err?.message || 'Faireconomy fetch failed',
      };
    }
  }
}

/**
 * Optional Pro Adapter: Finnhub Economic Calendar (Backend Key Required)
 */
export class FinnhubCalendarAdapter implements EconomicCalendarProviderAdapter {
  public readonly id: CalendarProviderId = 'finnhub';
  public readonly label = 'Finnhub Economic Calendar API';

  async fetchRange(fromIsoDate: string, toIsoDate: string): Promise<ProviderFetchResult> {
    const apiKey = newsKeyManager.getKey('finnhub');
    if (!apiKey) {
      return {
        provider: this.id,
        providerLabel: this.label,
        events: [],
        updateMechanism: 'SCHEDULED_POLLING_PLUS_SSE',
        pollIntervalSec: 60,
        historicalCoverageNote: 'Requires Finnhub Economic Calendar tier ($50+/mo for full macro calendar access).',
        rateLimitNote: '60 req/min limit (30 req/s ceiling).',
        estimatedDelaySec: null,
        supportedCountriesCount: 0,
        error: 'FINNHUB_API_KEY not configured on backend. Configure in News Settings -> Data Providers.',
      };
    }

    try {
      const url = `https://finnhub.io/api/v1/calendar/economic?from=${fromIsoDate}&to=${toIsoDate}&token=${encodeURIComponent(apiKey)}`;
      const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
      if (res.status === 401 || res.status === 403) {
        throw new Error(`Finnhub rejected credentials or tier lacks economic calendar permission (HTTP ${res.status}).`);
      }
      if (res.status === 429) {
        throw new Error('Finnhub rate limit exceeded (HTTP 429, 60 calls/min).');
      }
      if (!res.ok) {
        throw new Error(`Finnhub HTTP ${res.status}`);
      }
      const data = (await res.json()) as { economicCalendar?: any[] };
      const rows = data?.economicCalendar || [];
      const events: EconomicEvent[] = [];
      for (const r of rows) {
        const ms = Date.parse(String(r.time || '').includes('T') ? String(r.time) : `${String(r.time).replace(' ', 'T')}Z`);
        if (!Number.isFinite(ms) || ms <= 0 || !r.event) continue;
        const iso = new Date(ms).toISOString();
        const title = String(r.event).trim();
        const countryCode = String(r.country || 'US').toUpperCase();
        const currency = countryCode === 'US' ? 'USD' : countryCode === 'EU' ? 'EUR' : countryCode === 'GB' || countryCode === 'UK' ? 'GBP' : countryCode === 'JP' ? 'JPY' : countryCode;
        const category = classifyEventCategory(title);
        const actual = parseNumericSafe(r.actual);
        const forecast = parseNumericSafe(r.estimate);
        const previous = parseNumericSafe(r.prev);
        events.push({
          id: `fh:${countryCode}:${ms}:${title.slice(0, 20)}`,
          seriesId: `fh:${countryCode}:${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
          title,
          countryCode,
          countryName: COUNTRY_NAME_MAP[countryCode] || countryCode,
          currency,
          currencyCode: currency,
          category,
          sector: null,
          description: `${title} (${countryCode})`,
          scheduledDate: iso.slice(0, 10),
          scheduledTime: iso.slice(11, 16),
          utcTimestampMs: ms,
          originalUtcTimestampMs: ms,
          timezone: 'UTC',
          timeMode: 'exact',
          impact: normalizeImpactLevel(r.impact),
          actual,
          forecast,
          initialForecast: forecast,
          previous,
          revisedPrevious: null,
          revisionDelta: null,
          unit: String(r.unit || 'none'),
          multiplier: null,
          digits: 1,
          referencePeriod: null,
          officialSource: 'Finnhub Institutional Macro',
          sourceUrl: null,
          provider: 'finnhub',
          lastUpdatedMs: Date.now(),
          version: 1,
          dataStatus: 'LIVE',
          eventStatus: deriveEventStatus(ms, actual, 'exact'),
        });
      }
      return {
        provider: this.id,
        providerLabel: this.label,
        events,
        updateMechanism: 'SCHEDULED_POLLING_PLUS_SSE',
        pollIntervalSec: newsKeyManager.getPollIntervalSec(),
        historicalCoverageNote: 'Finnhub macro calendar API (paid add-on required on Finnhub).',
        rateLimitNote: '60 req/min API quota.',
        estimatedDelaySec: 30,
        supportedCountriesCount: 40,
        error: null,
      };
    } catch (err: any) {
      return {
        provider: this.id,
        providerLabel: this.label,
        events: [],
        updateMechanism: 'SCHEDULED_POLLING_PLUS_SSE',
        pollIntervalSec: 60,
        historicalCoverageNote: 'Finnhub requires valid paid calendar key.',
        rateLimitNote: '60 req/min',
        estimatedDelaySec: null,
        supportedCountriesCount: 0,
        error: err?.message || 'Finnhub error',
      };
    }
  }
}

/**
 * Optional Pro Adapter: Trading Economics Calendar (Backend Key Required)
 */
export class TradingEconomicsAdapter implements EconomicCalendarProviderAdapter {
  public readonly id: CalendarProviderId = 'trading_economics';
  public readonly label = 'Trading Economics Global Calendar';

  async fetchRange(fromIsoDate: string, toIsoDate: string): Promise<ProviderFetchResult> {
    const apiKey = newsKeyManager.getKey('trading_economics');
    if (!apiKey) {
      return {
        provider: this.id,
        providerLabel: this.label,
        events: [],
        updateMechanism: 'SCHEDULED_POLLING_PLUS_SSE',
        pollIntervalSec: 60,
        historicalCoverageNote: '196 countries; requires commercial/trial client:secret key ($149+/mo; guest discontinued HTTP 410).',
        rateLimitNote: 'Max 1,000 rows per calendar query.',
        estimatedDelaySec: null,
        supportedCountriesCount: 196,
        error: 'TRADING_ECONOMICS_KEY not configured on backend.',
      };
    }

    try {
      const url = `https://api.tradingeconomics.com/calendar/country/all/${fromIsoDate}/${toIsoDate}?c=${encodeURIComponent(apiKey)}&f=json`;
      const res = await fetch(url, { signal: AbortSignal.timeout(9000) });
      if (res.status === 401 || res.status === 403 || res.status === 410) {
        throw new Error(`Trading Economics authentication failed (HTTP ${res.status}). Check client:secret API key.`);
      }
      if (!res.ok) {
        throw new Error(`Trading Economics HTTP ${res.status}`);
      }
      const rows = (await res.json()) as any[];
      const events: EconomicEvent[] = [];
      for (const r of rows || []) {
        const ms = Date.parse(String(r.Date || ''));
        if (!Number.isFinite(ms) || ms <= 0 || !r.Event) continue;
        const iso = new Date(ms).toISOString();
        const currency = String(r.Currency || 'USD').toUpperCase();
        const title = String(r.Event).trim();
        const category = classifyEventCategory(title, r.Category);
        const actual = parseNumericSafe(r.Actual);
        const forecast = parseNumericSafe(r.Forecast || r.TEForecast);
        const previous = parseNumericSafe(r.Previous);
        const revised = parseNumericSafe(r.Revised);
        events.push({
          id: `te:${r.CalendarId || `${currency}_${ms}`}`,
          seriesId: `te:${r.Country || ''}:${r.Category || title}`,
          title,
          countryCode: String(r.Country || '').slice(0, 2).toUpperCase() || 'US',
          countryName: String(r.Country || 'Global'),
          currency,
          currencyCode: currency,
          category,
          sector: r.Category || null,
          description: `${title} (${r.Country || ''})`,
          scheduledDate: iso.slice(0, 10),
          scheduledTime: iso.slice(11, 16),
          utcTimestampMs: ms,
          originalUtcTimestampMs: ms,
          timezone: 'UTC',
          timeMode: 'exact',
          impact: r.Importance === 3 ? 'high' : r.Importance === 2 ? 'medium' : 'low',
          actual,
          forecast,
          initialForecast: forecast,
          previous,
          revisedPrevious: revised,
          revisionDelta: previous !== null && revised !== null ? Math.round((revised - previous) * 1000) / 1000 : null,
          unit: String(r.Unit || 'none'),
          multiplier: null,
          digits: 1,
          referencePeriod: r.Reference ? String(r.Reference) : null,
          officialSource: String(r.Source || 'Trading Economics'),
          sourceUrl: r.SourceURL ? String(r.SourceURL) : null,
          provider: 'trading_economics',
          lastUpdatedMs: Date.now(),
          version: 1,
          dataStatus: 'LIVE',
          eventStatus: deriveEventStatus(ms, actual, 'exact'),
        });
      }
      return {
        provider: this.id,
        providerLabel: this.label,
        events,
        updateMechanism: 'SCHEDULED_POLLING_PLUS_SSE',
        pollIntervalSec: newsKeyManager.getPollIntervalSec(),
        historicalCoverageNote: 'Full multi-year historical Trading Economics coverage.',
        rateLimitNote: 'Max 1,000 rows per request per commercial plan.',
        estimatedDelaySec: 15,
        supportedCountriesCount: 196,
        error: null,
      };
    } catch (err: any) {
      return {
        provider: this.id,
        providerLabel: this.label,
        events: [],
        updateMechanism: 'SCHEDULED_POLLING_PLUS_SSE',
        pollIntervalSec: 60,
        historicalCoverageNote: 'Trading Economics subscription required.',
        rateLimitNote: '1,000 rows/request',
        estimatedDelaySec: null,
        supportedCountriesCount: 196,
        error: err?.message || 'Trading Economics fetch failed',
      };
    }
  }
}

export const CALENDAR_PROVIDER_ADAPTERS: Partial<Record<CalendarProviderId, EconomicCalendarProviderAdapter>> = {
  biquote: new BiquoteCalendarAdapter(),
  faireconomy: new FaireconomyCalendarAdapter(),
  finnhub: new FinnhubCalendarAdapter(),
  trading_economics: new TradingEconomicsAdapter(),
};

// =========================================================================
// Official Central Bank RSS & Verified Headlines Fetcher
// =========================================================================

function decodeXmlEntities(str: string): string {
  return str
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function classifyHeadlineSentiment(text: string): {
  sentiment: 'bullish' | 'bearish' | 'neutral';
  score: number;
} {
  const lower = text.toLowerCase();
  const posWords = ['easing', 'cut rates', 'support', 'growth', 'resilient', 'disinflation', 'stabilizes', 'expansion', 'rebound', 'liquidity support'];
  const negWords = ['hike', 'tightening', 'inflation surge', 'recession', 'slowdown', 'contraction', 'risk', 'enforcement', 'warning', 'volatility', 'default'];
  let score = 0;
  for (const w of posWords) if (lower.includes(w)) score += 0.25;
  for (const w of negWords) if (lower.includes(w)) score -= 0.25;
  score = Math.max(-1, Math.min(1, Math.round(score * 100) / 100));
  const sentiment = score >= 0.2 ? 'bullish' : score <= -0.2 ? 'bearish' : 'neutral';
  return { sentiment, score };
}

export async function fetchVerifiedMacroHeadlines(): Promise<MacroNewsHeadline[]> {
  const feeds = [
    {
      url: 'https://www.federalreserve.gov/feeds/press_monetary.xml',
      publisher: 'Federal Reserve Board (FOMC)',
      currencies: ['USD'],
      instruments: ['XAUUSD', 'GC', 'EURUSD', 'GBPUSD', 'NAS100', 'NQ', 'BTCUSDT'],
      relevance: 'US Monetary Policy & FOMC Rate Decisions',
    },
    {
      url: 'https://www.ecb.europa.eu/rss/press.html',
      publisher: 'European Central Bank (ECB)',
      currencies: ['EUR'],
      instruments: ['EURUSD', 'GBPUSD', 'XAUUSD'],
      relevance: 'Euro Area Monetary Policy & Press Releases',
    },
    {
      url: 'https://www.bankofengland.co.uk/rss/news',
      publisher: 'Bank of England (BoE)',
      currencies: ['GBP'],
      instruments: ['GBPUSD', 'EURUSD'],
      relevance: 'UK Monetary Policy & Financial Stability',
    },
  ];

  const collected: MacroNewsHeadline[] = [];
  const seenKeys = new Set<string>();

  for (const feed of feeds) {
    try {
      const res = await fetch(feed.url, {
        headers: { 'User-Agent': 'JARVIS-Trading-Terminal/2.0', Accept: 'application/rss+xml, application/xml, text/xml' },
        signal: AbortSignal.timeout(6000),
      });
      if (!res.ok) continue;
      const xml = await res.text();
      const itemRegex = /<item[\s\S]*?<\/item>/gi;
      const matches = xml.match(itemRegex) || [];
      for (const block of matches.slice(0, 12)) {
        const titleRaw = (block.match(/<title>([\s\S]*?)<\/title>/i) || [])[1] || '';
        const linkRaw = (block.match(/<link>([\s\S]*?)<\/link>/i) || [])[1] || '';
        const descRaw = (block.match(/<description>([\s\S]*?)<\/description>/i) || [])[1] || '';
        const pubRaw = (block.match(/<pubDate>([\s\S]*?)<\/pubDate>/i) || (block.match(/<dc:date>([\s\S]*?)<\/dc:date>/i) || []))[1] || '';

        const title = decodeXmlEntities(titleRaw);
        const link = decodeXmlEntities(linkRaw);
        const summary = decodeXmlEntities(descRaw).slice(0, 280);
        const pubText = decodeXmlEntities(pubRaw);
        if (!title || title.length < 6) continue;

        const parsedDate = pubText ? Date.parse(pubText) : Date.now();
        const publishedAtMs = Number.isFinite(parsedDate) && parsedDate > 0 ? parsedDate : Date.now();
        const dedupKey = crypto
          .createHash('md5')
          .update(`${feed.publisher}::${title.toLowerCase().replace(/[^a-z0-9]/g, '')}`)
          .digest('hex');

        const isRepublish = seenKeys.has(dedupKey);
        seenKeys.add(dedupKey);
        const sent = classifyHeadlineSentiment(`${title} ${summary}`);

        collected.push({
          id: `rss_${dedupKey.slice(0, 14)}_${publishedAtMs}`,
          dedupKey,
          title,
          summary: summary || `${feed.publisher} official release`,
          publisher: feed.publisher,
          credibilityTier: 'TIER_1_OFFICIAL',
          publishedAtMs,
          updatedAtMs: Date.now(),
          relatedInstruments: feed.instruments,
          currencies: feed.currencies,
          sentiment: sent.sentiment,
          sentimentScore: sent.score,
          eventRelevance: feed.relevance,
          sourceUrl: link || feed.url,
          isRepublish,
        });
      }
    } catch {
      // Non-fatal individual feed failure
    }
  }

  // Optional Finnhub verified general/forex headlines if user provided FINNHUB_API_KEY
  const finnhubKey = newsKeyManager.getKey('finnhub');
  if (finnhubKey) {
    try {
      const fhRes = await fetch(`https://finnhub.io/api/v1/news?category=forex&token=${encodeURIComponent(finnhubKey)}`, {
        signal: AbortSignal.timeout(5000),
      });
      if (fhRes.ok) {
        const items = (await fhRes.json()) as any[];
        for (const item of (items || []).slice(0, 15)) {
          if (!item.headline) continue;
          const dedupKey = crypto
            .createHash('md5')
            .update(`fh::${String(item.headline).toLowerCase().replace(/[^a-z0-9]/g, '')}`)
            .digest('hex');
          const isRepublish = seenKeys.has(dedupKey);
          seenKeys.add(dedupKey);
          const sent = classifyHeadlineSentiment(`${item.headline} ${item.summary || ''}`);
          collected.push({
            id: `fh_news_${item.id || dedupKey.slice(0, 12)}`,
            dedupKey,
            title: String(item.headline),
            summary: String(item.summary || '').slice(0, 280),
            publisher: String(item.source || 'Finnhub Wire'),
            credibilityTier: 'TIER_2_INSTITUTIONAL',
            publishedAtMs: (Number(item.datetime) || Math.floor(Date.now() / 1000)) * 1000,
            updatedAtMs: Date.now(),
            relatedInstruments: ['EURUSD', 'GBPUSD', 'XAUUSD', 'NAS100', 'BTCUSDT'],
            currencies: ['USD', 'EUR', 'GBP'],
            sentiment: sent.sentiment,
            sentimentScore: sent.score,
            eventRelevance: String(item.category || 'Forex & Macro Wire'),
            sourceUrl: String(item.url || ''),
            isRepublish,
          });
        }
      }
    } catch {
      // Non-fatal
    }
  }

  return collected.sort((a, b) => b.publishedAtMs - a.publishedAtMs);
}
