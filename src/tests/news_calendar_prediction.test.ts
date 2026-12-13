/**
 * Comprehensive Automated Test Suite: Live News, Economic Calendar,
 * Durable Persistence, Statistical Prediction Engine & AI Integration (Phase 13)
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { normalizeBiquoteRow } from '../../server/services/news/CalendarProviders';
import { SQLiteStore } from '../../server/db/sqliteStore';
import { NewsPersistenceStore } from '../../server/services/news/NewsPersistenceStore';
import {
  buildFeatureVectors,
  evaluateStatisticalDataset,
  HistoricalTrainingObservation,
  StatisticalPredictionEngine,
} from '../../server/services/news/StatisticalPredictionEngine';
import { marketPricesHistoryService } from '../../server/services/news/MarketPricesHistoryService';
import {
  buildEventExplanation,
  computeInstrumentImpacts,
  deriveNewsPairSignals,
  formatTimestampInTimezone,
} from '../services/news/EconomicKnowledgeBase';
import { newsClientService } from '../services/news/NewsClientService';
import { DEFAULT_NEWS_TERMINAL_SETTINGS, EconomicEvent } from '../types/news';
import { MarketIntelligenceEngine } from '../services/ai/MarketIntelligenceEngine';
import { AIToolRegistry } from '../services/ai/AIToolRegistry';
import { OrderBookManager } from '../services/orderbook/OrderBookManager';

describe('JARVIS News & Economic Calendar Intelligence Terminal Suite', () => {
  let tmpDir: string;
  let testSqlite: SQLiteStore;
  let testNewsStore: NewsPersistenceStore;

  beforeEach(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis_news_test_'));
    testSqlite = new SQLiteStore(path.join(tmpDir, 'test_news.db'));
    testNewsStore = new NewsPersistenceStore(testSqlite);
    await testNewsStore.init();
  });

  afterEach(() => {
    try { testSqlite.close(); } catch {}
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  });

  it('1. Normalizes Biquote events accurately in UTC and handles Timezone Presentation without mutation', () => {
    const raw = {
      id: 'a:277446',
      eventId: 'a:840030001',
      time: '2026-12-15T13:30:00Z',
      period: '2026-11-01T00:00:00Z',
      countryCode: 'US',
      currency: 'USD',
      name: 'CPI m/m',
      importance: 'high',
      type: 'indicator',
      sector: 'prices',
      unit: 'percent',
      multiplier: 'none',
      digits: 1,
      actual: null,
      forecast: 0.3,
      previous: 0.2,
      revisedPrevious: 0.25,
      revision: 1,
      timeMode: 'exact',
      sourceUrl: 'https://www.bls.gov',
    };

    const ev = normalizeBiquoteRow(raw)!;
    expect(ev).not.toBeNull();
    expect(ev.currency).toBe('USD');
    expect(ev.category).toBe('inflation');
    expect(ev.impact).toBe('high');
    expect(ev.actual).toBeNull(); // Pending, NEVER zero!
    expect(ev.forecast).toBe(0.3);
    expect(ev.initialForecast).toBe(0.3);
    expect(ev.revisedPrevious).toBe(0.25);
    expect(ev.revisionDelta).toBe(0.05);
    expect(ev.timezone).toBe('UTC');
    expect(ev.officialSource).toBe('bls.gov');

    // Timezone conversion only changes presentation strings, NEVER utcTimestampMs
    const origUtc = ev.utcTimestampMs;
    const ist = formatTimestampInTimezone(ev.utcTimestampMs, 'Asia/Kolkata');
    const ny = formatTimestampInTimezone(ev.utcTimestampMs, 'America/New_York');
    expect(ist.timeLabel).toBe('19:00');
    expect(ny.timeLabel).toBe('08:30');
    expect(ev.utcTimestampMs).toBe(origUtc);
  });

  it('2. Point-in-Time Persistence preserves initialForecast & emits exact live diffs without duplicates', async () => {
    const baseMs = Date.now() + 3600_000;
    const initialEv = normalizeBiquoteRow({
      id: 'ev_cpi_live',
      eventId: 'a:cpi',
      time: new Date(baseMs).toISOString(),
      countryCode: 'US',
      currency: 'USD',
      name: 'Core CPI m/m',
      importance: 'high',
      type: 'indicator',
      sector: 'prices',
      unit: 'percent',
      forecast: 0.3,
      previous: 0.2,
      revisedPrevious: null,
      actual: null,
      timeMode: 'exact',
    })!;

    const firstPass = testNewsStore.upsertEventsWithDiff([initialEv]);
    expect(firstPass.inserted).toBe(1);
    expect(firstPass.updates.some((u) => u.type === 'new_event')).toBe(true);

    // Same immutable snapshot again -> 0 updates, 0 duplicate rows
    const dupPass = testNewsStore.upsertEventsWithDiff([initialEv]);
    expect(dupPass.inserted).toBe(0);
    expect(dupPass.updated).toBe(0);
    expect(testNewsStore.getEvents().length).toBe(1);

    // Later revision: rescheduled +15m, forecast changed to 0.4, previous revised to 0.25, and actual released!
    const movedMs = baseMs + 15 * 60_000;
    const updatedEv: EconomicEvent = {
      ...initialEv,
      utcTimestampMs: movedMs,
      forecast: 0.4,
      initialForecast: 0.4, // upstream overwrote forecast
      revisedPrevious: 0.25,
      actual: 0.5,
      eventStatus: 'RELEASED',
    };

    const secondPass = testNewsStore.upsertEventsWithDiff([updatedEv]);
    expect(secondPass.updated).toBe(1);
    const updateTypes = secondPass.updates.map((u) => u.type);
    expect(updateTypes).toContain('actual_released');
    expect(updateTypes).toContain('forecast_changed');
    expect(updateTypes).toContain('previous_revised');
    expect(updateTypes).toContain('time_changed');

    const persisted = testNewsStore.getEventById('ev_cpi_live')!;
    // CRITICAL zero-lookahead check: original pre-release initialForecast & timestamp remain intact!
    expect(persisted.initialForecast).toBe(0.3);
    expect(persisted.originalUtcTimestampMs).toBe(baseMs);
    expect(persisted.actual).toBe(0.5);
    expect(persisted.revisedPrevious).toBe(0.25);

    // Monotonic Redis hot cache guard: older snapshot never overwrites newer timestamp
    const newerTs = Date.now() + 10_000;
    await testNewsStore.writeRedisCalendarCache([persisted], newerTs);
    await testNewsStore.writeRedisCalendarCache([initialEv], newerTs - 5_000);
    const cached = await testNewsStore.readRedisCalendarCacheIfNewer(newerTs - 1);
    expect(cached![0].actual).toBe(0.5);
  });

  it('3. Evaluates Economic Nuance, Currency Polarity & Distinct Instrument-Specific Relevance', () => {
    const cpiEv = normalizeBiquoteRow({
      id: 'x1',
      eventId: 'x1',
      time: '2026-12-16T13:30:00Z',
      countryCode: 'US',
      currency: 'USD',
      name: 'CPI y/y',
      importance: 'high',
      sector: 'prices',
    })!;
    const cpiExp = buildEventExplanation(cpiEv);
    expect(cpiExp.polarity).toBe('pro_hawkish_inflation');
    expect(cpiExp.higherThanForecast).toContain('hawkish');

    const unempEv = normalizeBiquoteRow({
      id: 'x2',
      eventId: 'x2',
      time: '2026-12-16T13:30:00Z',
      countryCode: 'US',
      currency: 'USD',
      name: 'Unemployment Rate',
      importance: 'high',
      sector: 'jobs',
    })!;
    expect(buildEventExplanation(unempEv).polarity).toBe('inverse_unemployment');

    const impacts = computeInstrumentImpacts(cpiEv);
    const gold = impacts.find((i) => i.symbol === 'XAUUSD')!;
    const bnb = impacts.find((i) => i.symbol === 'BNBUSDT')!;
    expect(gold.relevanceScore).toBeGreaterThan(bnb.relevanceScore);
    expect(gold.sensitivityDirection).toBe('INVERSE');
  });

  it('4. Filters Calendar across Presets, Multi-Currency, Impact & Categories cleanly', () => {
    const now = Date.UTC(2026, 11, 13, 8, 0, 0);
    const usdHigh = normalizeBiquoteRow({
      id: 'f1',
      eventId: 's1',
      time: new Date(now + 2 * 3600_000).toISOString(),
      countryCode: 'US',
      currency: 'USD',
      name: 'FOMC Rate Decision',
      importance: 'high',
      type: 'indicator',
    })!;
    const eurLow = normalizeBiquoteRow({
      id: 'f2',
      eventId: 's2',
      time: new Date(now + 8 * 86_400_000).toISOString(),
      countryCode: 'DE',
      currency: 'EUR',
      name: 'Retail Sales m/m',
      importance: 'low',
      type: 'indicator',
    })!;

    const onlyTodayUsd = newsClientService.filterEvents(
      [usdHigh, eurLow],
      {
        ...DEFAULT_NEWS_TERMINAL_SETTINGS,
        timezone: 'Asia/Kolkata',
        datePreset: 'today',
        selectedCurrencies: ['USD'],
        selectedImpacts: ['high'],
      },
      now
    );
    expect(onlyTodayUsd.map((e) => e.id)).toEqual(['f1']);

    const nextWeekEur = newsClientService.filterEvents(
      [usdHigh, eurLow],
      {
        ...DEFAULT_NEWS_TERMINAL_SETTINGS,
        timezone: 'Asia/Kolkata',
        datePreset: 'next_week',
        selectedCurrencies: ['EUR'],
        selectedImpacts: ['low'],
      },
      now
    );
    expect(nextWeekEur.map((e) => e.id)).toEqual(['f2']);
  });

  it('5. Statistical Engine computes Out-of-Sample Accuracy, Calibration & enforces Low-Sample Gate', async () => {
    // A. Construct 36 deterministic chronological US CPI historical releases with realistic post-release responses
    const obs: HistoricalTrainingObservation[] = [];
    for (let i = 0; i < 36; i++) {
      const surprise = i % 2 === 0 ? 0.25 : -0.25; // hotter vs cooler CPI
      const outcomeClass: 0 | 1 | 2 = surprise > 0 ? 1 : 0; // Gold DOWN on hotter CPI, UP on cooler CPI
      const vecs = buildFeatureVectors({
        title: 'CPI m/m',
        category: 'inflation',
        currency: 'USD',
        instrument: 'XAUUSD',
        impact: 'high',
        forecast: 0.3,
        previous: 0.3,
        revisedPrevious: null,
        actual: 0.3 + surprise,
        preReturn1hPct: i % 3 === 0 ? 0.05 : -0.05,
        preAtrPct: 0.15,
        preTrendSlope: 0.1,
        historicalStdSurprise: 0.2,
      });
      obs.push({
        eventId: `cpi_${i}`,
        utcTimestampMs: Date.UTC(2025, 0, 1 + i * 7, 13, 30, 0),
        featuresPre: vecs.featuresPre,
        featuresPost: vecs.featuresPost,
        outcomeClass,
        returnPct: outcomeClass === 0 ? 0.42 : -0.44,
        postVolPct: 0.22,
        preAtrPct: 0.15,
      });
    }

    // Evaluate a hotter CPI test surprise (+0.3 vs 0.3 forecast) -> expects Gold DOWN
    const hotVec = buildFeatureVectors({
      title: 'CPI m/m',
      category: 'inflation',
      currency: 'USD',
      instrument: 'XAUUSD',
      impact: 'high',
      forecast: 0.3,
      previous: 0.3,
      revisedPrevious: null,
      actual: 0.6,
      preReturn1hPct: 0,
      preAtrPct: 0.15,
      preTrendSlope: 0,
      historicalStdSurprise: 0.2,
    });

    const evalHot = evaluateStatisticalDataset({
      observations: obs,
      currentFeatures: hotVec.featuresPost,
      modelType: 'POST_RELEASE',
      minSampleSize: 15,
      validationScopeLabel: 'Exact Series (CPI m/m)',
    });
    expect(evalHot.sufficient).toBe(true);
    expect(evalHot.predictedDirection).toBe('DOWN');
    expect(evalHot.probUp! + evalHot.probDown! + evalHot.probNoMove!).toBeCloseTo(1, 2);
    expect(evalHot.metrics!.outOfSampleCount).toBeGreaterThanOrEqual(15);
    expect(evalHot.metrics!.accuracy).toBeGreaterThan(0.75);
    expect(evalHot.metrics!.brierScore).toBeLessThan(0.5);

    // B. Strict Low-N Guard: Only 6 samples -> NEVER fabricate confidence!
    const lowN = evaluateStatisticalDataset({
      observations: obs.slice(0, 6),
      currentFeatures: hotVec.featuresPost,
      modelType: 'POST_RELEASE',
      minSampleSize: 15,
      validationScopeLabel: 'Exact Series (CPI m/m)',
    });
    expect(lowN.sufficient).toBe(false);
    expect(lowN.predictedDirection).toBe('INSUFFICIENT_DATA');
    expect(lowN.probUp).toBeNull();
    expect(lowN.metrics).toBeNull();

    // C. Verify zero look-ahead bias in MarketPricesHistoryService.extractEventWindow
    const t0Sec = Math.floor(Date.UTC(2026, 11, 10, 13, 30, 0) / 1000);
    const candles = Array.from({ length: 30 }, (_, idx) => ({
      time: t0Sec - 20 * 900 + idx * 900,
      open: 2650,
      high: idx === 22 ? 2699 : 2652, // huge spike strictly AFTER release!
      low: 2648,
      close: idx === 21 ? 2680 : 2650,
      volume: 100,
    }));
    const win = marketPricesHistoryService.extractEventWindow(candles, t0Sec * 1000, '15m')!;
    expect(win.prePrice).toBe(2650); // did NOT leak post-event 2680 close!
    expect(win.postReturnPct).toBeGreaterThan(1.0);

    // D. POST_RELEASE prediction refuses activation before actual is published
    const predEngine = new StatisticalPredictionEngine(testNewsStore);
    const pendingEv = normalizeBiquoteRow({
      id: 'pending_1',
      eventId: 'series_p1',
      time: '2026-12-20T13:30:00Z',
      countryCode: 'US',
      currency: 'USD',
      name: 'CPI m/m',
      importance: 'high',
      sector: 'prices',
      actual: null,
      forecast: 0.3,
      previous: 0.2,
    })!;
    const blockedPost = await predEngine.predictForEvent({
      event: pendingEv,
      instrument: 'XAUUSD',
      horizon: '15m',
      modelModeOverride: 'POST_RELEASE',
      candlesOverride: candles,
    });
    expect(blockedPost.status).toBe('INSUFFICIENT_HISTORICAL_EVIDENCE');
    expect(blockedPost.predictedDirection).toBe('INSUFFICIENT_DATA');
  });

  it('6. Exposes Imminent High-Impact News Risk to AI ANALYZE TRADE & triggers WAIT Safety Warning', () => {
    const registry = new AIToolRegistry();
    registry.setContext({ orderBook: new OrderBookManager(0.01) });
    const tSec = Math.floor(Date.now() / 1000);
    const candles = [
      { time: tSec - 120, open: 2650, high: 2653, low: 2649, close: 2652, volume: 100 },
      { time: tSec - 60, open: 2652, high: 2655, low: 2651, close: 2654, volume: 110 },
      { time: tSec, open: 2654, high: 2658, low: 2653, close: 2657, volume: 130 },
    ];
    const snapshot = registry.generateSnapshot('XAUUSD', '1m', candles, 2657);
    snapshot.newsRisk = {
      instrument: 'XAUUSD',
      riskLevel: 'HIGH_IMMINENT',
      shouldWarnBeforeEntry: true,
      shouldBlockPaperSignals: false,
      riskReason: 'USD High-Impact "US CPI m/m" in 4m.',
      nextHighImpactTitle: 'US CPI m/m',
      nextHighImpactCurrency: 'USD',
      minutesToNextHighImpact: 4,
      statisticalPredictionSummary: 'NOT ENOUGH VALIDATED DATA',
    };

    const intel = new MarketIntelligenceEngine();
    const setup = intel.generateTradeSetup(snapshot, null, true);
    expect(setup.reasons.some((r) => r.includes('NEWS RISK WARNING'))).toBe(true);
    expect(setup.actionType).not.toBe('EXECUTE_NOW');

    const prompt = intel.buildSystemPrompt(snapshot);
    expect(prompt).toContain('Macro News & Calendar Risk (HIGH_IMMINENT)');
    expect(prompt).toContain('US CPI m/m');
  });

  it('7. Derives clear Pair UP/DOWN Signals for Actual Surprise, Forecast Consensus Lean & Two-Way Scenarios', () => {
    const hotCpi = normalizeBiquoteRow({
      id: 'sig1',
      eventId: 'sig1',
      time: '2026-12-15T13:30:00Z',
      countryCode: 'US',
      currency: 'USD',
      name: 'CPI m/m',
      importance: 'high',
      sector: 'prices',
      actual: 0.5,
      forecast: 0.3,
      previous: 0.2,
    })!;
    const hotSig = deriveNewsPairSignals(hotCpi);
    expect(hotSig.mode).toBe('ACTUAL_RELEASED');
    expect(hotSig.activeSignals.find((s) => s.symbol === 'XAUUSD')?.direction).toBe('DOWN');
    expect(hotSig.activeSignals.find((s) => s.symbol === 'EURUSD')?.direction).toBe('DOWN');
    expect(hotSig.activeSignals.find((s) => s.symbol === 'GBPUSD')?.direction).toBe('DOWN');

    // Pending USD Initial Jobless Claims with forecast HIGHER than previous -> softer USD -> Gold & EUR/USD UP
    const pendingClaims = normalizeBiquoteRow({
      id: 'sig2',
      eventId: 'sig2',
      time: '2026-12-17T13:30:00Z',
      countryCode: 'US',
      currency: 'USD',
      name: 'Initial Jobless Claims',
      importance: 'high',
      sector: 'jobs',
      actual: null,
      forecast: 240,
      previous: 215,
    })!;
    const claimSig = deriveNewsPairSignals(pendingClaims);
    expect(claimSig.mode).toBe('FORECAST_LEAN');
    expect(claimSig.activeSignals.find((s) => s.symbol === 'XAUUSD')?.direction).toBe('UP');
    expect(claimSig.ifLowerThanForecast.find((s) => s.symbol === 'XAUUSD')?.direction).toBe('DOWN');

    // GBP strong growth beat -> GBPUSD UP
    const gbpGdp = normalizeBiquoteRow({
      id: 'sig3',
      eventId: 'sig3',
      time: '2026-12-16T07:00:00Z',
      countryCode: 'GB',
      currency: 'GBP',
      name: 'GDP m/m',
      importance: 'high',
      sector: 'gdp',
      actual: 0.4,
      forecast: 0.2,
      previous: 0.1,
    })!;
    const gbpSig = deriveNewsPairSignals(gbpGdp);
    expect(gbpSig.activeSignals.find((s) => s.symbol === 'GBPUSD')?.direction).toBe('UP');
  });
});
