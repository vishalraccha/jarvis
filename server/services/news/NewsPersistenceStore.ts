/**
 * JARVIS Economic Event & Prediction Durable Persistence Layer
 * - Permanent Source of Truth: SQLite (`economic_events`, `event_point_in_time_revisions`,
 *   `prediction_history`, `macro_headlines`)
 * - Hot Cache Layer: Redis / embedded LRU (`hotCache`) with monotonic timestamp protection
 * - Zero look-ahead bias: always preserves original pre-release `initialForecast` & `originalUtcTimestampMs`
 */

import crypto from 'node:crypto';
import type {
  EconomicEvent,
  EconomicEventHistoryPoint,
  MacroNewsHeadline,
  NewsLiveUpdateEvent,
  PredictionHistoryRecord,
} from '../../../src/types/news.js';
import { sqliteStore, SQLiteStore } from '../../db/sqliteStore.js';
import { hotCache } from '../../cache/redisClient.js';

const REDIS_CALENDAR_CACHE_KEY = 'jarvis:news:calendar:v1';
const REDIS_HEADLINES_CACHE_KEY = 'jarvis:news:headlines:v1';

export class NewsPersistenceStore {
  private readonly store: SQLiteStore;
  private initialized = false;

  constructor(customStore?: SQLiteStore) {
    this.store = customStore || sqliteStore;
  }

  public async init(): Promise<void> {
    if (this.initialized) return;
    await this.store.init();
    const db = this.store.getRawDb();
    if (!db) throw new Error('SQLiteStore database handle unavailable');

    db.run(`
      CREATE TABLE IF NOT EXISTS economic_events (
        id TEXT PRIMARY KEY,
        series_id TEXT NOT NULL,
        title TEXT NOT NULL,
        country_code TEXT NOT NULL,
        country_name TEXT NOT NULL,
        currency TEXT NOT NULL,
        category TEXT NOT NULL,
        sector TEXT,
        description TEXT,
        scheduled_date TEXT NOT NULL,
        scheduled_time TEXT NOT NULL,
        utc_timestamp_ms INTEGER NOT NULL,
        original_utc_timestamp_ms INTEGER NOT NULL,
        time_mode TEXT NOT NULL,
        impact TEXT NOT NULL,
        actual REAL,
        forecast REAL,
        initial_forecast REAL,
        previous REAL,
        revised_previous REAL,
        revision_delta REAL,
        unit TEXT NOT NULL,
        multiplier TEXT,
        digits INTEGER DEFAULT 1,
        reference_period TEXT,
        official_source TEXT,
        source_url TEXT,
        provider TEXT NOT NULL,
        last_updated_ms INTEGER NOT NULL,
        version INTEGER DEFAULT 1,
        data_status TEXT NOT NULL,
        event_status TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_econ_time ON economic_events(utc_timestamp_ms);
      CREATE INDEX IF NOT EXISTS idx_econ_series ON economic_events(series_id, utc_timestamp_ms);

      CREATE TABLE IF NOT EXISTS event_point_in_time_revisions (
        rev_id TEXT PRIMARY KEY,
        event_id TEXT NOT NULL,
        change_type TEXT NOT NULL,
        old_value TEXT,
        new_value TEXT,
        recorded_at_ms INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_rev_event ON event_point_in_time_revisions(event_id, recorded_at_ms);

      CREATE TABLE IF NOT EXISTS prediction_history (
        id TEXT PRIMARY KEY,
        model_version TEXT NOT NULL,
        model_type TEXT NOT NULL,
        event_id TEXT NOT NULL,
        event_title TEXT NOT NULL,
        event_utc_timestamp_ms INTEGER NOT NULL,
        instrument TEXT NOT NULL,
        horizon TEXT NOT NULL,
        created_at_ms INTEGER NOT NULL,
        expires_at_ms INTEGER NOT NULL,
        price_at_prediction REAL NOT NULL,
        predicted_direction TEXT NOT NULL,
        prob_up REAL,
        prob_down REAL,
        prob_no_move REAL,
        status TEXT NOT NULL,
        price_at_outcome REAL,
        realized_return_pct REAL,
        realized_volatility_pct REAL,
        mfe_pct REAL,
        mae_pct REAL,
        actual_class TEXT,
        correct INTEGER
      );
      CREATE INDEX IF NOT EXISTS idx_pred_inst ON prediction_history(instrument, horizon, created_at_ms);

      CREATE TABLE IF NOT EXISTS macro_headlines (
        id TEXT PRIMARY KEY,
        dedup_key TEXT NOT NULL,
        title TEXT NOT NULL,
        summary TEXT,
        publisher TEXT NOT NULL,
        credibility_tier TEXT NOT NULL,
        published_at_ms INTEGER NOT NULL,
        updated_at_ms INTEGER NOT NULL,
        related_instruments_json TEXT NOT NULL,
        currencies_json TEXT NOT NULL,
        sentiment TEXT NOT NULL,
        sentiment_score REAL DEFAULT 0,
        event_relevance TEXT,
        source_url TEXT,
        is_republish INTEGER DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS idx_headlines_time ON macro_headlines(published_at_ms);
    `);

    this.store.markDirty();
    this.initialized = true;
  }

  private rowToEvent(row: any): EconomicEvent {
    const utcMs = Number(row.utc_timestamp_ms);
    const revPrev = row.revised_previous !== null && row.revised_previous !== undefined ? Number(row.revised_previous) : null;
    const prev = row.previous !== null && row.previous !== undefined ? Number(row.previous) : null;
    return {
      id: String(row.id),
      seriesId: String(row.series_id),
      title: String(row.title),
      countryCode: String(row.country_code),
      countryName: String(row.country_name),
      currency: String(row.currency),
      currencyCode: String(row.currency),
      category: String(row.category) as any,
      sector: row.sector ? String(row.sector) : null,
      description: String(row.description || ''),
      scheduledDate: String(row.scheduled_date),
      scheduledTime: String(row.scheduled_time),
      utcTimestampMs: utcMs,
      originalUtcTimestampMs: Number(row.original_utc_timestamp_ms || utcMs),
      timezone: 'UTC',
      timeMode: String(row.time_mode) as any,
      impact: String(row.impact) as any,
      actual: row.actual !== null && row.actual !== undefined ? Number(row.actual) : null,
      forecast: row.forecast !== null && row.forecast !== undefined ? Number(row.forecast) : null,
      initialForecast:
        row.initial_forecast !== null && row.initial_forecast !== undefined ? Number(row.initial_forecast) : null,
      previous: prev,
      revisedPrevious: revPrev,
      revisionDelta: row.revision_delta !== null && row.revision_delta !== undefined ? Number(row.revision_delta) : null,
      unit: String(row.unit || 'none'),
      multiplier: row.multiplier ? String(row.multiplier) : null,
      digits: Number(row.digits ?? 1),
      referencePeriod: row.reference_period ? String(row.reference_period) : null,
      officialSource: String(row.official_source || ''),
      sourceUrl: row.source_url ? String(row.source_url) : null,
      provider: String(row.provider) as any,
      lastUpdatedMs: Number(row.last_updated_ms),
      version: Number(row.version || 1),
      dataStatus: String(row.data_status) as any,
      eventStatus: String(row.event_status) as any,
    };
  }

  /**
   * Upserts normalized events into SQLite, preserving point-in-time `initialForecast`
   * & `originalUtcTimestampMs`, logging immutable diffs, and returning concrete live diff events.
   */
  public upsertEventsWithDiff(incoming: EconomicEvent[]): {
    inserted: number;
    updated: number;
    updates: NewsLiveUpdateEvent[];
  } {
    const db = this.store.getRawDb();
    if (!db || incoming.length === 0) return { inserted: 0, updated: 0, updates: [] };

    const now = Date.now();
    const updates: NewsLiveUpdateEvent[] = [];
    let inserted = 0;
    let updated = 0;

    // Fetch existing events map by ID cleanly
    const existingMap = new Map<string, EconomicEvent>();
    const existingStmt = db.prepare(`SELECT * FROM economic_events`);
    while (existingStmt.step()) {
      const ev = this.rowToEvent(existingStmt.getAsObject());
      existingMap.set(ev.id, ev);
    }
    existingStmt.free();

    db.run('BEGIN TRANSACTION;');
    const upsertStmt = db.prepare(`
      INSERT OR REPLACE INTO economic_events (
        id, series_id, title, country_code, country_name, currency, category, sector, description,
        scheduled_date, scheduled_time, utc_timestamp_ms, original_utc_timestamp_ms, time_mode, impact,
        actual, forecast, initial_forecast, previous, revised_previous, revision_delta, unit, multiplier,
        digits, reference_period, official_source, source_url, provider, last_updated_ms, version,
        data_status, event_status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const revStmt = db.prepare(`
      INSERT OR IGNORE INTO event_point_in_time_revisions (rev_id, event_id, change_type, old_value, new_value, recorded_at_ms)
      VALUES (?, ?, ?, ?, ?, ?)
    `);

    try {
      for (const next of incoming) {
        const prev = existingMap.get(next.id);
        if (!prev) {
          inserted++;
          const merged = { ...next, version: Math.max(1, next.version), lastUpdatedMs: now };
          upsertStmt.run([
            merged.id,
            merged.seriesId,
            merged.title,
            merged.countryCode,
            merged.countryName,
            merged.currency,
            merged.category,
            merged.sector,
            merged.description,
            merged.scheduledDate,
            merged.scheduledTime,
            merged.utcTimestampMs,
            merged.originalUtcTimestampMs,
            merged.timeMode,
            merged.impact,
            merged.actual,
            merged.forecast,
            merged.initialForecast,
            merged.previous,
            merged.revisedPrevious,
            merged.revisionDelta,
            merged.unit,
            merged.multiplier,
            merged.digits,
            merged.referencePeriod,
            merged.officialSource,
            merged.sourceUrl,
            merged.provider,
            merged.lastUpdatedMs,
            merged.version,
            merged.dataStatus,
            merged.eventStatus,
          ]);
          // Emit new_event notice only for upcoming/recent live events (avoid spamming 90d historical seed)
          if (merged.utcTimestampMs >= now - 6 * 3600_000) {
            updates.push({ type: 'new_event', timestampMs: now, event: merged });
          }
          continue;
        }

        // Reject out-of-order stale incoming version unless meaningful new fields exist
        let changed = false;
        let nextVersion = prev.version;

        const recordDiff = (type: NewsLiveUpdateEvent['type'], oldV: any, newV: any) => {
          changed = true;
          nextVersion = prev.version + 1;
          const revId = `${next.id}_${type}_${now}_${crypto.randomBytes(3).toString('hex')}`;
          revStmt.run([revId, next.id, type, JSON.stringify(oldV), JSON.stringify(newV), now]);
          updates.push({
            type,
            timestampMs: now,
            event: { ...next, version: nextVersion },
            previousValue: typeof oldV === 'number' ? oldV : null,
            newValue: typeof newV === 'number' ? newV : null,
          });
        };

        if (prev.actual === null && next.actual !== null) {
          recordDiff('actual_released', prev.actual, next.actual);
        } else if (prev.actual !== null && next.actual !== null && prev.actual !== next.actual) {
          recordDiff('actual_released', prev.actual, next.actual);
        }
        if (prev.forecast !== next.forecast && next.forecast !== null) {
          recordDiff('forecast_changed', prev.forecast, next.forecast);
        }
        if (prev.revisedPrevious !== next.revisedPrevious && next.revisedPrevious !== null) {
          recordDiff('previous_revised', prev.revisedPrevious ?? prev.previous, next.revisedPrevious);
        }
        if (prev.utcTimestampMs !== next.utcTimestampMs) {
          recordDiff('time_changed', prev.utcTimestampMs, next.utcTimestampMs);
        }
        if (prev.eventStatus !== next.eventStatus || prev.impact !== next.impact) {
          recordDiff('status_changed', null, null);
        }

        if (!changed) continue;
        updated++;

        // Preserve original pre-release forecast & timestamp for zero-lookahead backtesting!
        const preservedInitialForecast =
          prev.initialForecast !== null ? prev.initialForecast : next.initialForecast;
        const preservedOriginalUtc = prev.originalUtcTimestampMs || next.originalUtcTimestampMs;

        upsertStmt.run([
          next.id,
          next.seriesId,
          next.title,
          next.countryCode,
          next.countryName,
          next.currency,
          next.category,
          next.sector,
          next.description,
          next.scheduledDate,
          next.scheduledTime,
          next.utcTimestampMs,
          preservedOriginalUtc,
          next.timeMode,
          next.impact,
          next.actual,
          next.forecast,
          preservedInitialForecast,
          next.previous,
          next.revisedPrevious,
          next.revisionDelta,
          next.unit,
          next.multiplier,
          next.digits,
          next.referencePeriod,
          next.officialSource,
          next.sourceUrl,
          next.provider,
          now,
          nextVersion,
          next.dataStatus,
          prev.utcTimestampMs !== next.utcTimestampMs && next.actual === null ? 'RESCHEDULED' : next.eventStatus,
        ]);
      }

      db.run('COMMIT;');
      this.store.markDirty();
    } catch (err) {
      try {
        db.run('ROLLBACK;');
      } catch {}
      console.error('[NewsPersistenceStore] upsertEventsWithDiff failed:', err);
    } finally {
      upsertStmt.free();
      revStmt.free();
    }

    return { inserted, updated, updates };
  }

  public getEvents(fromMs?: number, toMs?: number): EconomicEvent[] {
    const db = this.store.getRawDb();
    if (!db) return [];

    let sql = `SELECT * FROM economic_events`;
    const params: Record<string, any> = {};
    const clauses: string[] = [];
    if (typeof fromMs === 'number' && Number.isFinite(fromMs)) {
      clauses.push(`utc_timestamp_ms >= $from`);
      params.$from = fromMs;
    }
    if (typeof toMs === 'number' && Number.isFinite(toMs)) {
      clauses.push(`utc_timestamp_ms <= $to`);
      params.$to = toMs;
    }
    if (clauses.length > 0) sql += ` WHERE ` + clauses.join(' AND ');
    sql += ` ORDER BY utc_timestamp_ms ASC`;

    const stmt = db.prepare(sql);
    stmt.bind(params);
    const out: EconomicEvent[] = [];
    while (stmt.step()) {
      out.push(this.rowToEvent(stmt.getAsObject()));
    }
    stmt.free();
    return out;
  }

  public getEventById(id: string): EconomicEvent | null {
    const db = this.store.getRawDb();
    if (!db) return null;
    const stmt = db.prepare(`SELECT * FROM economic_events WHERE id = $id LIMIT 1`);
    stmt.bind({ $id: id });
    let ev: EconomicEvent | null = null;
    if (stmt.step()) {
      ev = this.rowToEvent(stmt.getAsObject());
    }
    stmt.free();
    return ev;
  }

  public getSeriesHistoryFromDb(seriesId: string): EconomicEventHistoryPoint[] {
    const db = this.store.getRawDb();
    if (!db) return [];
    const stmt = db.prepare(
      `SELECT * FROM economic_events WHERE series_id = $sid ORDER BY utc_timestamp_ms ASC`
    );
    stmt.bind({ $sid: seriesId });
    const out: EconomicEventHistoryPoint[] = [];
    while (stmt.step()) {
      const ev = this.rowToEvent(stmt.getAsObject());
      const fc = ev.initialForecast ?? ev.forecast;
      const surprise = ev.actual !== null && fc !== null ? Math.round((ev.actual - fc) * 10000) / 10000 : null;
      const surprisePct =
        surprise !== null && fc !== null && Math.abs(fc) > 1e-6
          ? Math.round((surprise / Math.abs(fc)) * 10000) / 100
          : null;
      out.push({
        id: ev.id,
        seriesId: ev.seriesId,
        utcTimestampMs: ev.utcTimestampMs,
        referencePeriod: ev.referencePeriod,
        actual: ev.actual,
        forecast: fc,
        previous: ev.previous,
        revisedPrevious: ev.revisedPrevious,
        surprise,
        surprisePct,
        dataStatus: ev.dataStatus,
      });
    }
    stmt.free();
    return out;
  }

  public getReleasedEventsForCategoryCluster(currency: string, category: string): EconomicEvent[] {
    const db = this.store.getRawDb();
    if (!db) return [];
    const stmt = db.prepare(
      `SELECT * FROM economic_events WHERE currency = $ccy AND category = $cat AND actual IS NOT NULL ORDER BY utc_timestamp_ms ASC`
    );
    stmt.bind({ $ccy: currency.toUpperCase(), $cat: category });
    const out: EconomicEvent[] = [];
    while (stmt.step()) {
      out.push(this.rowToEvent(stmt.getAsObject()));
    }
    stmt.free();
    return out;
  }

  public savePredictionRecord(rec: PredictionHistoryRecord): void {
    const db = this.store.getRawDb();
    if (!db) return;
    // Never overwrite existing evaluated records
    const existing = db.prepare(`SELECT status FROM prediction_history WHERE id = $id LIMIT 1`);
    existing.bind({ $id: rec.id });
    if (existing.step()) {
      const row = existing.getAsObject() as any;
      if (row.status === 'EVALUATED' && rec.status !== 'EVALUATED') {
        existing.free();
        return;
      }
    }
    existing.free();

    const stmt = db.prepare(`
      INSERT OR REPLACE INTO prediction_history (
        id, model_version, model_type, event_id, event_title, event_utc_timestamp_ms,
        instrument, horizon, created_at_ms, expires_at_ms, price_at_prediction,
        predicted_direction, prob_up, prob_down, prob_no_move, status,
        price_at_outcome, realized_return_pct, realized_volatility_pct,
        mfe_pct, mae_pct, actual_class, correct
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    stmt.run([
      rec.id,
      rec.modelVersion,
      rec.modelType,
      rec.eventId,
      rec.eventTitle,
      rec.eventUtcTimestampMs,
      rec.instrument,
      rec.horizon,
      rec.createdAtMs,
      rec.expiresAtMs,
      rec.priceAtPrediction,
      rec.predictedDirection,
      rec.probUp,
      rec.probDown,
      rec.probNoMove,
      rec.status,
      rec.priceAtOutcome ?? null,
      rec.realizedReturnPct ?? null,
      rec.realizedVolatilityPct ?? null,
      rec.mfePct ?? null,
      rec.maePct ?? null,
      rec.actualClass ?? null,
      rec.correct === null || rec.correct === undefined ? null : rec.correct ? 1 : 0,
    ]);
    stmt.free();
    this.store.markDirty();
  }

  public getPredictionHistory(limit: number = 100): PredictionHistoryRecord[] {
    const db = this.store.getRawDb();
    if (!db) return [];
    const stmt = db.prepare(
      `SELECT * FROM prediction_history ORDER BY created_at_ms DESC LIMIT $limit`
    );
    stmt.bind({ $limit: Math.min(500, Math.max(1, limit)) });
    const out: PredictionHistoryRecord[] = [];
    while (stmt.step()) {
      const r = stmt.getAsObject() as any;
      out.push({
        id: String(r.id),
        modelVersion: String(r.model_version),
        modelType: String(r.model_type) as any,
        eventId: String(r.event_id),
        eventTitle: String(r.event_title),
        eventUtcTimestampMs: Number(r.event_utc_timestamp_ms),
        instrument: String(r.instrument),
        horizon: String(r.horizon) as any,
        createdAtMs: Number(r.created_at_ms),
        expiresAtMs: Number(r.expires_at_ms),
        priceAtPrediction: Number(r.price_at_prediction),
        predictedDirection: String(r.predicted_direction) as any,
        probUp: r.prob_up !== null ? Number(r.prob_up) : null,
        probDown: r.prob_down !== null ? Number(r.prob_down) : null,
        probNoMove: r.prob_no_move !== null ? Number(r.prob_no_move) : null,
        status: String(r.status) as any,
        priceAtOutcome: r.price_at_outcome !== null ? Number(r.price_at_outcome) : undefined,
        realizedReturnPct: r.realized_return_pct !== null ? Number(r.realized_return_pct) : undefined,
        realizedVolatilityPct:
          r.realized_volatility_pct !== null ? Number(r.realized_volatility_pct) : undefined,
        mfePct: r.mfe_pct !== null ? Number(r.mfe_pct) : undefined,
        maePct: r.mae_pct !== null ? Number(r.mae_pct) : undefined,
        actualClass: r.actual_class ? (String(r.actual_class) as any) : undefined,
        correct: r.correct === null || r.correct === undefined ? null : Number(r.correct) === 1,
      });
    }
    stmt.free();
    return out;
  }

  public upsertHeadlines(items: MacroNewsHeadline[]): void {
    const db = this.store.getRawDb();
    if (!db || items.length === 0) return;

    db.run('BEGIN TRANSACTION;');
    const stmt = db.prepare(`
      INSERT OR REPLACE INTO macro_headlines (
        id, dedup_key, title, summary, publisher, credibility_tier, published_at_ms,
        updated_at_ms, related_instruments_json, currencies_json, sentiment,
        sentiment_score, event_relevance, source_url, is_republish
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    try {
      for (const h of items) {
        stmt.run([
          h.id,
          h.dedupKey,
          h.title,
          h.summary,
          h.publisher,
          h.credibilityTier,
          h.publishedAtMs,
          h.updatedAtMs,
          JSON.stringify(h.relatedInstruments),
          JSON.stringify(h.currencies),
          h.sentiment,
          h.sentimentScore,
          h.eventRelevance,
          h.sourceUrl,
          h.isRepublish ? 1 : 0,
        ]);
      }
      db.run('COMMIT;');
      this.store.markDirty();
    } catch {
      try { db.run('ROLLBACK;'); } catch {}
    } finally {
      stmt.free();
    }
  }

  public getHeadlines(limit: number = 60): MacroNewsHeadline[] {
    const db = this.store.getRawDb();
    if (!db) return [];
    const stmt = db.prepare(
      `SELECT * FROM macro_headlines ORDER BY published_at_ms DESC LIMIT $limit`
    );
    stmt.bind({ $limit: Math.min(200, Math.max(1, limit)) });
    const out: MacroNewsHeadline[] = [];
    while (stmt.step()) {
      const r = stmt.getAsObject() as any;
      out.push({
        id: String(r.id),
        dedupKey: String(r.dedup_key),
        title: String(r.title),
        summary: String(r.summary || ''),
        publisher: String(r.publisher),
        credibilityTier: String(r.credibility_tier) as any,
        publishedAtMs: Number(r.published_at_ms),
        updatedAtMs: Number(r.updated_at_ms),
        relatedInstruments: JSON.parse(String(r.related_instruments_json || '[]')),
        currencies: JSON.parse(String(r.currencies_json || '[]')),
        sentiment: String(r.sentiment) as any,
        sentimentScore: Number(r.sentiment_score || 0),
        eventRelevance: String(r.event_relevance || ''),
        sourceUrl: String(r.source_url || ''),
        isRepublish: Number(r.is_republish) === 1,
      });
    }
    stmt.free();
    return out;
  }

  /**
   * Monotonic Redis hot-cache mirror (Cache never replaces SQLite source of truth)
   */
  public async writeRedisCalendarCache(events: EconomicEvent[], writtenAtMs: number): Promise<void> {
    try {
      const existingRaw = await hotCache.get(REDIS_CALENDAR_CACHE_KEY);
      if (existingRaw) {
        const parsed = JSON.parse(existingRaw) as { writtenAtMs?: number };
        if (parsed.writtenAtMs && parsed.writtenAtMs > writtenAtMs) {
          return; // Never let older worker state overwrite newer Redis cache
        }
      }
      await hotCache.set(REDIS_CALENDAR_CACHE_KEY, JSON.stringify({ writtenAtMs, events }), 300);
    } catch {
      // Fail-safe: Redis failure never crashes SQLite persistence
    }
  }

  public async readRedisCalendarCacheIfNewer(dbLastUpdatedMs: number): Promise<EconomicEvent[] | null> {
    try {
      const raw = await hotCache.get(REDIS_CALENDAR_CACHE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as { writtenAtMs?: number; events?: EconomicEvent[] };
      if (
        parsed.writtenAtMs &&
        parsed.writtenAtMs >= dbLastUpdatedMs &&
        Array.isArray(parsed.events) &&
        parsed.events.length > 0
      ) {
        return parsed.events;
      }
      return null;
    } catch {
      return null;
    }
  }

  public async writeRedisHeadlinesCache(headlines: MacroNewsHeadline[]): Promise<void> {
    try {
      await hotCache.set(
        REDIS_HEADLINES_CACHE_KEY,
        JSON.stringify({ writtenAtMs: Date.now(), headlines }),
        300
      );
    } catch {}
  }
}

export const newsPersistenceStore = new NewsPersistenceStore();
