/**
 * JARVIS Live News & Economic Calendar Sync Orchestrator
 * Pipeline: Provider Adapter -> Normalization -> SQLite Point-in-Time Persistence
 *           -> Redis Hot Cache -> Backend SSE Live Stream -> News Terminal UI & AI Engine
 */

import type {
  AIEventExplanationReport,
  EconomicEvent,
  EconomicEventHistoryPoint,
  MacroNewsHeadline,
  NewsLiveUpdateEvent,
  NewsProviderStatus,
  NewsRiskSummary,
  PredictionHorizon,
  StatisticalPredictionResult,
} from '../../../src/types/news.js';
import {
  buildEventExplanation,
  computeInstrumentImpacts,
  doesEventAffectInstrument,
  formatEconomicValue,
  formatTimestampInTimezone,
  normalizeInstrumentKey,
} from '../../../src/services/news/EconomicKnowledgeBase.js';
import { CALENDAR_PROVIDER_ADAPTERS, fetchVerifiedMacroHeadlines } from './CalendarProviders.js';
import { newsKeyManager } from './NewsKeyManager.js';
import { newsPersistenceStore } from './NewsPersistenceStore.js';
import { statisticalPredictionEngine } from './StatisticalPredictionEngine.js';
import { marketPricesHistoryService } from './MarketPricesHistoryService.js';

type SseListener = (ev: NewsLiveUpdateEvent) => void;

class NewsSyncOrchestrator {
  private initialized = false;
  private initPromise: Promise<void> | null = null;
  private pollTimer: NodeJS.Timeout | null = null;
  private sseListeners = new Set<SseListener>();
  private recentUpdatesBuffer: NewsLiveUpdateEvent[] = [];
  private isSyncing = false;
  private status: NewsProviderStatus;

  constructor() {
    const keyInfo = newsKeyManager.getMaskedStatus();
    this.status = {
      activeProvider: keyInfo.activeProvider,
      providerLabel: CALENDAR_PROVIDER_ADAPTERS[keyInfo.activeProvider]?.label || 'Biquote Institutional Macro Feed',
      updateMechanism: 'SCHEDULED_POLLING_PLUS_SSE',
      pollIntervalSec: keyInfo.pollIntervalSec,
      lastSuccessfulSyncMs: null,
      lastAttemptMs: null,
      estimatedProviderDelaySec: keyInfo.pollIntervalSec,
      historicalCoverageNote: 'Biquote ~90d past/+90d future rolling window + persistent SQLite point-in-time archive.',
      rateLimitNote: 'Keyless public JSON API (15,000 req/min/IP).',
      isHealthy: true,
      lastError: null,
      supportedCountriesCount: 54,
      sseConnectedClients: 0,
      configuredKeys: keyInfo.configuredKeys,
    };
  }

  public async init(): Promise<void> {
    if (this.initialized) return;
    if (this.initPromise) return this.initPromise;

    this.initPromise = (async () => {
      await newsPersistenceStore.init();
      this.initialized = true;
      // Start initial sync immediately in background so server boot is non-blocking
      this.syncNow('full_initial').catch((err) => {
        console.warn('[NewsSyncOrchestrator] Initial background sync warning:', err?.message);
      });
      this.startPollingLoop();
    })();

    return this.initPromise;
  }

  private startPollingLoop(): void {
    if (this.pollTimer) clearInterval(this.pollTimer);
    const intervalMs = Math.max(30_000, newsKeyManager.getPollIntervalSec() * 1000);
    this.pollTimer = setInterval(() => {
      this.syncNow('incremental').catch(() => {});
      statisticalPredictionEngine.reconcileExpiredPredictions().catch(() => {});
    }, intervalMs);
  }

  public restartPollingLoop(): void {
    this.startPollingLoop();
  }

  public subscribeSse(listener: SseListener, missedSinceMs?: number): () => void {
    this.sseListeners.add(listener);
    this.status.sseConnectedClients = this.sseListeners.size;

    // Replay missed live diffs since last client timestamp on reconnect
    if (missedSinceMs && missedSinceMs > 0) {
      for (const u of this.recentUpdatesBuffer) {
        if (u.timestampMs > missedSinceMs) {
          try { listener(u); } catch {}
        }
      }
    }

    return () => {
      this.sseListeners.delete(listener);
      this.status.sseConnectedClients = this.sseListeners.size;
    };
  }

  private broadcast(ev: NewsLiveUpdateEvent): void {
    this.recentUpdatesBuffer.push(ev);
    if (this.recentUpdatesBuffer.length > 250) {
      this.recentUpdatesBuffer = this.recentUpdatesBuffer.slice(-200);
    }
    this.sseListeners.forEach((cb) => {
      try { cb(ev); } catch {}
    });
  }

  public getStatus(): NewsProviderStatus {
    const keyInfo = newsKeyManager.getMaskedStatus();
    return {
      ...this.status,
      activeProvider: keyInfo.activeProvider,
      pollIntervalSec: keyInfo.pollIntervalSec,
      sseConnectedClients: this.sseListeners.size,
      configuredKeys: keyInfo.configuredKeys,
    };
  }

  public async syncNow(mode: 'full_initial' | 'incremental' = 'incremental'): Promise<{
    fetched: number;
    inserted: number;
    updated: number;
    headlinesCount: number;
    status: NewsProviderStatus;
  }> {
    await this.init();
    if (this.isSyncing) {
      return {
        fetched: 0,
        inserted: 0,
        updated: 0,
        headlinesCount: newsPersistenceStore.getHeadlines(50).length,
        status: this.getStatus(),
      };
    }

    this.isSyncing = true;
    const now = Date.now();
    this.status.lastAttemptMs = now;

    try {
      const activeId = newsKeyManager.getActiveProvider();
      const adapter = CALENDAR_PROVIDER_ADAPTERS[activeId] || CALENDAR_PROVIDER_ADAPTERS.biquote!;
      const pastDays = mode === 'full_initial' ? 45 : 7;
      const futureDays = mode === 'full_initial' ? 21 : 14;
      const fromIso = new Date(now - pastDays * 86_400_000).toISOString().slice(0, 10);
      const toIso = new Date(now + futureDays * 86_400_000).toISOString().slice(0, 10);

      const result = await adapter.fetchRange(fromIso, toIso);
      const keyInfo = newsKeyManager.getMaskedStatus();

      this.status = {
        activeProvider: result.provider,
        providerLabel: result.providerLabel,
        updateMechanism: result.updateMechanism,
        pollIntervalSec: keyInfo.pollIntervalSec,
        lastSuccessfulSyncMs: result.error ? this.status.lastSuccessfulSyncMs : Date.now(),
        lastAttemptMs: now,
        estimatedProviderDelaySec: result.estimatedDelaySec,
        historicalCoverageNote: result.historicalCoverageNote,
        rateLimitNote: result.rateLimitNote,
        isHealthy: !result.error,
        lastError: result.error,
        supportedCountriesCount: result.supportedCountriesCount,
        sseConnectedClients: this.sseListeners.size,
        configuredKeys: keyInfo.configuredKeys,
      };

      let inserted = 0;
      let updated = 0;
      if (result.events.length > 0) {
        const diff = newsPersistenceStore.upsertEventsWithDiff(result.events);
        inserted = diff.inserted;
        updated = diff.updated;

        for (const u of diff.updates) {
          this.broadcast(u);
        }

        const fullWindow = newsPersistenceStore.getEvents(
          now - 60 * 86_400_000,
          now + 35 * 86_400_000
        );
        await newsPersistenceStore.writeRedisCalendarCache(fullWindow, Date.now());
      }

      // Also refresh verified official RSS / institutional headlines
      const headlines = await fetchVerifiedMacroHeadlines();
      if (headlines.length > 0) {
        newsPersistenceStore.upsertHeadlines(headlines);
        await newsPersistenceStore.writeRedisHeadlinesCache(headlines);
        this.broadcast({
          type: 'headlines_updated',
          timestampMs: Date.now(),
          headlines: headlines.slice(0, 30),
        });
      }

      this.broadcast({
        type: 'provider_status',
        timestampMs: Date.now(),
        providerStatus: this.getStatus(),
      });

      return {
        fetched: result.events.length,
        inserted,
        updated,
        headlinesCount: headlines.length,
        status: this.getStatus(),
      };
    } catch (err: any) {
      this.status.isHealthy = false;
      this.status.lastError = err?.message || 'Sync error';
      return {
        fetched: 0,
        inserted: 0,
        updated: 0,
        headlinesCount: 0,
        status: this.getStatus(),
      };
    } finally {
      this.isSyncing = false;
    }
  }

  public async getCalendarWindow(fromMs?: number, toMs?: number): Promise<{
    events: EconomicEvent[];
    headlines: MacroNewsHeadline[];
    status: NewsProviderStatus;
  }> {
    await this.init();
    const events = newsPersistenceStore.getEvents(fromMs, toMs);
    const headlines = newsPersistenceStore.getHeadlines(60);
    return {
      events,
      headlines,
      status: this.getStatus(),
    };
  }

  public async getEventDetailBundle(
    eventId: string,
    instrument: string = 'XAUUSD',
    horizon: PredictionHorizon = '15m',
    minSampleSize: number = 15
  ): Promise<{
    event: EconomicEvent;
    explanation: ReturnType<typeof buildEventExplanation>;
    seriesHistory: EconomicEventHistoryPoint[];
    historicalReactions: Array<{
      utcTimestampMs: number;
      actual: number | null;
      forecast: number | null;
      surprise: number | null;
      returnPct: number | null;
      mfeUpPct: number | null;
      maeDownPct: number | null;
    }>;
    instrumentImpacts: ReturnType<typeof computeInstrumentImpacts>;
    preReleasePrediction: StatisticalPredictionResult;
    postReleasePrediction: StatisticalPredictionResult;
  } | null> {
    await this.init();
    const ev = newsPersistenceStore.getEventById(eventId);
    if (!ev) return null;

    // Combine DB history + upstream series history (deduplicated by timestamp)
    const dbHist = newsPersistenceStore.getSeriesHistoryFromDb(ev.seriesId);
    const adapter = CALENDAR_PROVIDER_ADAPTERS[ev.provider] || CALENDAR_PROVIDER_ADAPTERS.biquote;
    let apiHist: EconomicEventHistoryPoint[] = [];
    if (adapter?.fetchSeriesHistory) {
      apiHist = await adapter.fetchSeriesHistory(ev.seriesId, 60);
    }

    const histByTime = new Map<number, EconomicEventHistoryPoint>();
    for (const h of apiHist) histByTime.set(h.utcTimestampMs, h);
    for (const h of dbHist) histByTime.set(h.utcTimestampMs, h); // DB preserves point-in-time initialForecast!
    const seriesHistory = Array.from(histByTime.values()).sort((a, b) => a.utcTimestampMs - b.utcTimestampMs);

    const normInst = normalizeInstrumentKey(instrument);
    const candles = await marketPricesHistoryService.getHistoricalSeries(normInst, horizon);

    const historicalReactions: Array<{
      utcTimestampMs: number;
      actual: number | null;
      forecast: number | null;
      surprise: number | null;
      returnPct: number | null;
      mfeUpPct: number | null;
      maeDownPct: number | null;
    }> = [];

    for (const h of seriesHistory.filter((x) => x.actual !== null && x.utcTimestampMs < Date.now())) {
      const win = marketPricesHistoryService.extractEventWindow(candles, h.utcTimestampMs, horizon);
      historicalReactions.push({
        utcTimestampMs: h.utcTimestampMs,
        actual: h.actual,
        forecast: h.forecast,
        surprise: h.surprise,
        returnPct: win?.postReturnPct !== null && win?.postReturnPct !== undefined ? Math.round(win.postReturnPct * 1000) / 1000 : null,
        mfeUpPct: win?.mfeUpPct !== null && win?.mfeUpPct !== undefined ? Math.round(win.mfeUpPct * 1000) / 1000 : null,
        maeDownPct: win?.maeDownPct !== null && win?.maeDownPct !== undefined ? Math.round(win.maeDownPct * 1000) / 1000 : null,
      });
    }

    const validMoves = historicalReactions.filter((r) => r.returnPct !== null);
    const avgAbs =
      validMoves.length > 0
        ? Math.round((validMoves.reduce((s, r) => s + Math.abs(r.returnPct!), 0) / validMoves.length) * 1000) / 1000
        : null;

    const explanation = buildEventExplanation(ev);
    const instrumentImpacts = computeInstrumentImpacts(ev, {
      [normInst]: { count: validMoves.length, avgAbsMovePct: avgAbs },
    });

    const preReleasePrediction = await statisticalPredictionEngine.predictForEvent({
      event: ev,
      instrument: normInst,
      horizon,
      minSampleSize,
      seriesHistoryOverride: seriesHistory,
      candlesOverride: candles,
      modelModeOverride: 'PRE_RELEASE',
    });

    const postReleasePrediction = await statisticalPredictionEngine.predictForEvent({
      event: ev,
      instrument: normInst,
      horizon,
      minSampleSize,
      seriesHistoryOverride: seriesHistory,
      candlesOverride: candles,
      modelModeOverride: 'POST_RELEASE',
    });

    return {
      event: ev,
      explanation,
      seriesHistory,
      historicalReactions,
      instrumentImpacts,
      preReleasePrediction,
      postReleasePrediction,
    };
  }

  public async getNewsRiskSummaryForInstrument(
    instrument: string,
    horizon: PredictionHorizon = '15m',
    minSampleSize: number = 15
  ): Promise<NewsRiskSummary> {
    await this.init();
    const norm = normalizeInstrumentKey(instrument);
    const now = Date.now();
    const events = newsPersistenceStore.getEvents(now - 6 * 3600_000, now + 48 * 3600_000);

    const relevant = events.filter((ev) => doesEventAffectInstrument(ev, norm) >= 40);
    const upcomingHigh = relevant
      .filter((ev) => ev.impact === 'high' && ev.utcTimestampMs >= now - 5 * 60_000 && ev.actual === null)
      .sort((a, b) => a.utcTimestampMs - b.utcTimestampMs);
    const recentHigh = relevant
      .filter((ev) => ev.impact === 'high' && ev.utcTimestampMs < now && ev.utcTimestampMs >= now - 2 * 3600_000 && ev.actual !== null)
      .sort((a, b) => b.utcTimestampMs - a.utcTimestampMs);

    const nextEv = upcomingHigh[0] || null;
    const recentEv = recentHigh[0] || null;
    const minsToNext = nextEv ? Math.round((nextEv.utcTimestampMs - now) / 60_000) : null;

    let prePred: StatisticalPredictionResult | null = null;
    let postPred: StatisticalPredictionResult | null = null;

    if (nextEv) {
      prePred = await statisticalPredictionEngine.predictForEvent({
        event: nextEv,
        instrument: norm,
        horizon,
        minSampleSize,
        modelModeOverride: 'PRE_RELEASE',
      });
    }
    if (recentEv) {
      postPred = await statisticalPredictionEngine.predictForEvent({
        event: recentEv,
        instrument: norm,
        horizon,
        minSampleSize,
        modelModeOverride: 'POST_RELEASE',
      });
    }

    const isHighImminent = minsToNext !== null && minsToNext <= 15 && minsToNext >= -5;
    const isElevated = minsToNext !== null && minsToNext <= 60;
    const riskLevel: NewsRiskSummary['riskLevel'] = isHighImminent
      ? 'HIGH_IMMINENT'
      : isElevated
        ? 'ELEVATED'
        : 'LOW';

    const riskReason = nextEv
      ? `${nextEv.currency} High-Impact "${nextEv.title}" in ${minsToNext}m (${nextEv.scheduledTime} UTC). Expect spread widening & two-sided liquidity sweeps.`
      : recentEv
        ? `Recent ${recentEv.currency} "${recentEv.title}" released actual=${recentEv.actual} vs forecast=${recentEv.forecast ?? 'N/A'}.`
        : `No high-impact ${norm} macro releases scheduled in the next 48 hours.`;

    return {
      instrument: norm,
      affectedCurrencies: Array.from(new Set(relevant.map((e) => e.currency))),
      nextHighImpactEvent: nextEv,
      minutesToNextHighImpact: minsToNext,
      recentReleasedHighImpact: recentEv,
      isElevatedEventRisk: isHighImminent || isElevated,
      shouldWarnBeforeEntry: isHighImminent,
      shouldBlockPaperSignals: minsToNext !== null && minsToNext <= 5 && minsToNext >= -2,
      riskLevel,
      riskReason,
      preReleasePrediction: prePred,
      postReleasePrediction: postPred,
    };
  }

  public buildAIEventExplanation(params: {
    event: EconomicEvent;
    instrument: string;
    timezone: string;
    prePrediction: StatisticalPredictionResult;
    postPrediction: StatisticalPredictionResult;
  }): AIEventExplanationReport {
    const { event: ev, instrument, timezone, prePrediction, postPrediction } = params;
    const exp = buildEventExplanation(ev);
    const activePred = ev.actual !== null ? postPrediction : prePrediction;
    const fcText = formatEconomicValue(ev.forecast, ev.unit, ev.multiplier, ev.digits);
    const prevText = formatEconomicValue(ev.previous, ev.unit, ev.multiplier, ev.digits);
    const actText = ev.actual !== null ? formatEconomicValue(ev.actual, ev.unit, ev.multiplier, ev.digits) : 'PENDING';
    const tzTime = formatTimestampInTimezone(ev.utcTimestampMs, timezone);

    const isValidated = activePred.status === 'VALIDATED' && activePred.validationMetrics;
    const statisticalModelOutput = isValidated
      ? `${activePred.modelType} (${activePred.modelVersion}, Horizon ${activePred.horizon}): UP=${Math.round((activePred.probUp || 0) * 100)}%, DOWN=${Math.round((activePred.probDown || 0) * 100)}%, NO_MOVE=${Math.round((activePred.probNoMove || 0) * 100)}% -> Leaning ${activePred.predictedDirection}. Expected |move| ~ ${activePred.expectedMoveRangePct ?? 'N/A'}%.`
      : `${activePred.status}: ${activePred.reasonIfUnavailable}`;

    const confidenceAndValidation = isValidated && activePred.validationMetrics
      ? `Out-of-sample walk-forward accuracy: ${Math.round(activePred.validationMetrics.accuracy * 100)}% (Sample N=${activePred.validationMetrics.sampleSize}, OOS tests=${activePred.validationMetrics.outOfSampleCount}, Precision=${Math.round(activePred.validationMetrics.precisionMacro * 100)}%, Brier=${activePred.validationMetrics.brierScore}, Calibration=${activePred.validationMetrics.calibrationStatus}, Scope="${activePred.validationMetrics.validationScopeLabel}").`
      : `NOT ENOUGH VALIDATED DATA for ${instrument} • ${ev.title} (${activePred.horizon}). Statistical probabilities are intentionally suppressed rather than fabricated.`;

    const minsTo = Math.round((ev.utcTimestampMs - Date.now()) / 60_000);
    let guidance: AIEventExplanationReport['traderActionGuidance'] = 'TRADE_WITH_CAUTION';
    let guidanceSummary = '';
    if (ev.impact === 'high' && ev.actual === null && minsTo <= 20 && minsTo >= -5) {
      guidance = 'WAIT';
      guidanceSummary = `WAIT: High-impact ${ev.currency} release "${ev.title}" is ${minsTo >= 0 ? `in ${minsTo}m` : 'currently releasing'}. Wait for initial spread normalization and post-release order-book confirmation before entering ${instrument}.`;
    } else if (!isValidated) {
      guidance = ev.impact === 'high' ? 'AVOID' : 'TRADE_WITH_CAUTION';
      guidanceSummary = `${guidance}: Statistical sample size is below validation threshold (${activePred.featuresUsed.matchedHistoricalEvents ?? 0} matched historical samples). Rely on verified order-book structure rather than event prediction.`;
    } else if (ev.actual !== null) {
      guidance = 'EVALUATE_POST_RELEASE';
      guidanceSummary = `EVALUATE POST-RELEASE: Official actual=${actText} vs forecast=${fcText} (surprise=${activePred.actualSurprise ?? 'N/A'}). Confirm price acceptance relative to VWAP & Footprint delta on ${instrument}.`;
    } else {
      guidance = 'TRADE_WITH_CAUTION';
      guidanceSummary = `Scheduled ${ev.impact.toUpperCase()} impact release at ${tzTime.fullLabel}. Monitor resting liquidity walls before execution.`;
    }

    return {
      eventId: ev.id,
      instrument,
      whatIsHappening: `${ev.title} (${ev.countryName} • ${ev.currency}) scheduled for ${tzTime.fullLabel}. Status: ${ev.eventStatus}.`,
      affectedMarkets: computeInstrumentImpacts(ev)
        .slice(0, 5)
        .map((m) => `${m.symbol} (${m.relevanceScore}% relevance • ${m.sensitivityDirection})`)
        .join(' | '),
      whyImportant: `${exp.measures} ${exp.whyTradersCare}`,
      consensusForecast: `Forecast: ${fcText} | Previous: ${prevText}${ev.revisedPrevious !== null ? ` (Revised: ${formatEconomicValue(ev.revisedPrevious, ev.unit, ev.multiplier, ev.digits)})` : ''} | Actual: ${actText}`,
      higherOutcomeImplication: exp.higherThanForecast,
      lowerOutcomeImplication: exp.lowerThanForecast,
      statisticalModelOutput,
      confidenceAndValidation,
      invalidationConditions: `Thesis invalidates if post-release order flow (CVD/Footprint/COB) fails to follow initial direction within the ${activePred.horizon} window, or if subsequent revisions / central bank commentary contradict the surprise.`,
      traderActionGuidance: guidance,
      traderActionSummary: guidanceSummary,
      verifiedFacts: [
        `Provider: ${ev.provider.toUpperCase()} (${ev.officialSource})`,
        `Scheduled UTC: ${new Date(ev.utcTimestampMs).toISOString()} (${ev.timeMode})`,
        `Actual=${actText}, Forecast=${fcText}, Previous=${prevText}`,
      ],
      uncertaintiesAndSpeculation: [
        ev.actual === null ? 'Actual figure is NOT yet released; pre-release probabilities cannot predict unseen macro shocks.' : 'Headline surprise may be offset by revisions to prior period or sub-component details.',
        'Macro reactions depend on prevailing bond yield positioning and liquidity depth at exact release second.',
      ],
      generatedBy: 'STATISTICAL_TEMPLATE',
      timestampMs: Date.now(),
    };
  }

  public close(): void {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    this.sseListeners.clear();
  }
}

export const newsSyncOrchestrator = new NewsSyncOrchestrator();
