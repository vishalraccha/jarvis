/**
 * JARVIS Statistical Macro Direction Prediction Engine
 * Genuine Multinomial L2-Regularized Logistic Regression + Walk-Forward
 * Chronological Out-of-Sample Validation + Platt Temperature Calibration.
 *
 * STRICT PRINCIPLES:
 * 1. Separate PRE-RELEASE and POST-RELEASE models (zero look-ahead bias).
 * 2. Never lets LLMs fabricate probabilities or accuracy metrics.
 * 3. Strictly refuses to output a prediction or accuracy % if matched historical
 *    out-of-sample size N < minSampleSize (returns NOT_ENOUGH_VALIDATED_DATA).
 */

import type {
  EconomicEvent,
  EconomicEventCategory,
  EconomicEventHistoryPoint,
  PredictionHistoryRecord,
  PredictionHorizon,
  PredictionOutcomeClass,
  PredictionValidationMetrics,
  StatisticalPredictionResult,
} from '../../../src/types/news.js';
import {
  determineEconomicPolarity,
  normalizeInstrumentKey,
} from '../../../src/services/news/EconomicKnowledgeBase.js';
import type { StoredCandle } from '../../db/sqliteStore.js';
import { HORIZON_MS, marketPricesHistoryService } from './MarketPricesHistoryService.js';
import { newsPersistenceStore, NewsPersistenceStore } from './NewsPersistenceStore.js';

export const MODEL_VERSION = 'JARVIS-MacroLogit-v1.0';

export interface HistoricalTrainingObservation {
  eventId: string;
  utcTimestampMs: number;
  featuresPre: number[];
  featuresPost: number[];
  outcomeClass: 0 | 1 | 2; // 0=UP, 1=DOWN, 2=NO_MOVE
  returnPct: number;
  postVolPct: number;
  preAtrPct: number;
}

function softmax(logits: number[]): [number, number, number] {
  const m = Math.max(logits[0], logits[1], logits[2]);
  const e0 = Math.exp(Math.max(-30, Math.min(30, logits[0] - m)));
  const e1 = Math.exp(Math.max(-30, Math.min(30, logits[1] - m)));
  const e2 = Math.exp(Math.max(-30, Math.min(30, logits[2] - m)));
  const s = e0 + e1 + e2 || 1;
  return [e0 / s, e1 / s, e2 / s];
}

function polaritySignForInstrument(
  title: string,
  category: EconomicEventCategory,
  currency: string,
  instrument: string
): number {
  const polarity = determineEconomicPolarity(title, category);
  const inst = normalizeInstrumentKey(instrument);
  const ccy = (currency || 'USD').toUpperCase();

  let ccyDir = 1;
  if (polarity === 'inverse_unemployment') ccyDir = -1;
  if (polarity === 'neutral_event') ccyDir = 0;

  if (ccyDir === 0) return 0;

  // Instrument USD/EUR/GBP FX quotes
  if (inst === 'EURUSD') return ccy === 'USD' ? -ccyDir : ccy === 'EUR' ? ccyDir : 0;
  if (inst === 'GBPUSD') return ccy === 'USD' ? -ccyDir : ccy === 'GBP' ? ccyDir : 0;
  if (inst === 'XAUUSD' || inst === 'GC') return ccy === 'USD' ? -ccyDir : 0;
  // Equities & Crypto react inversely to hawkish inflation/yield shocks, risk-on to benign growth
  if (['NAS100', 'NDX', 'NQ', 'MNQ', 'QQQ', 'BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT'].includes(inst)) {
    if (polarity === 'pro_hawkish_inflation') return -1;
    if (polarity === 'inverse_unemployment') return -0.5;
    return ccy === 'USD' ? 0.5 : 0;
  }
  return ccyDir;
}

export function buildFeatureVectors(params: {
  title: string;
  category: EconomicEventCategory;
  currency: string;
  instrument: string;
  impact: string;
  forecast: number | null;
  previous: number | null;
  revisedPrevious: number | null;
  actual: number | null;
  preReturn1hPct: number;
  preAtrPct: number;
  preTrendSlope: number;
  historicalStdSurprise?: number;
}): { featuresPre: number[]; featuresPost: number[]; actualSurprise: number | null; surpriseZ: number | null } {
  const fc = params.forecast;
  const prev = params.revisedPrevious ?? params.previous;
  const revDiff =
    params.revisedPrevious !== null && params.previous !== null
      ? params.revisedPrevious - params.previous
      : 0;
  const scaleBase = Math.max(
    0.05,
    params.historicalStdSurprise || (fc !== null && Math.abs(fc) > 0.01 ? Math.abs(fc) * 0.1 : 1.0)
  );
  const fcVsPrevZ = fc !== null && prev !== null ? Math.max(-4, Math.min(4, (fc - prev) / scaleBase)) : 0;
  const revZ = Math.max(-4, Math.min(4, revDiff / scaleBase));
  const impW = params.impact === 'high' ? 1.0 : params.impact === 'medium' ? 0.5 : 0.15;
  const polSign = polaritySignForInstrument(params.title, params.category, params.currency, params.instrument);

  const clampedRet = Math.max(-5, Math.min(5, params.preReturn1hPct));
  const clampedAtr = Math.max(0.01, Math.min(5, params.preAtrPct));
  const clampedSlope = Math.max(-4, Math.min(4, params.preTrendSlope));

  const featuresPre = [1, fcVsPrevZ * (polSign || 1), revZ, impW, clampedRet, clampedAtr, clampedSlope];

  let actualSurprise: number | null = null;
  let surpriseZ: number | null = null;
  if (params.actual !== null && fc !== null) {
    actualSurprise = Math.round((params.actual - fc) * 10000) / 10000;
    surpriseZ = Math.max(-4, Math.min(4, actualSurprise / scaleBase));
  } else if (params.actual !== null && prev !== null) {
    actualSurprise = Math.round((params.actual - prev) * 10000) / 10000;
    surpriseZ = Math.max(-4, Math.min(4, actualSurprise / scaleBase));
  }

  const directedSurprise = (surpriseZ ?? 0) * (polSign || 1);
  const featuresPost = [
    1,
    directedSurprise,
    fcVsPrevZ * (polSign || 1),
    impW,
    clampedRet,
    clampedAtr,
    clampedSlope,
  ];

  return { featuresPre, featuresPost, actualSurprise, surpriseZ };
}

/**
 * Pure L2-Regularized Multinomial Logistic Regression trainer (Batch Gradient Descent, deterministic)
 */
export function trainMultinomialLogistic(
  X: number[][],
  y: Array<0 | 1 | 2>,
  l2Lambda: number = 0.08,
  epochs: number = 180,
  lr: number = 0.18
): { weights: number[][] } {
  const d = X[0]?.length || 7;
  const K = 3;
  const weights: number[][] = Array.from({ length: K }, () => new Array(d).fill(0));
  const n = X.length;
  if (n === 0) return { weights };

  for (let ep = 0; ep < epochs; ep++) {
    const grad: number[][] = Array.from({ length: K }, () => new Array(d).fill(0));
    for (let i = 0; i < n; i++) {
      const xi = X[i];
      const logits = [0, 0, 0];
      for (let c = 0; c < K; c++) {
        let dot = 0;
        for (let j = 0; j < d; j++) dot += weights[c][j] * xi[j];
        logits[c] = dot;
      }
      const probs = softmax(logits);
      for (let c = 0; c < K; c++) {
        const err = probs[c] - (y[i] === c ? 1 : 0);
        for (let j = 0; j < d; j++) {
          grad[c][j] += err * xi[j];
        }
      }
    }

    for (let c = 0; c < K; c++) {
      for (let j = 0; j < d; j++) {
        // Do not L2-penalize bias intercept j===0
        const reg = j === 0 ? 0 : l2Lambda * weights[c][j];
        weights[c][j] -= lr * (grad[c][j] / n + reg);
      }
    }
  }
  return { weights };
}

export function predictLogits(weights: number[][], x: number[]): [number, number, number] {
  const logits: [number, number, number] = [0, 0, 0];
  for (let c = 0; c < 3; c++) {
    let dot = 0;
    for (let j = 0; j < x.length; j++) dot += (weights[c]?.[j] || 0) * x[j];
    logits[c] = dot;
  }
  return logits;
}

/**
 * Calibrate scalar temperature T > 0 on out-of-sample logits (Platt/Temperature scaling)
 */
function fitTemperatureScaling(
  oosLogits: Array<[number, number, number]>,
  oosLabels: Array<0 | 1 | 2>
): number {
  if (oosLogits.length < 4) return 1.0;
  let bestT = 1.0;
  let bestLoss = Infinity;
  for (let t = 0.6; t <= 2.6; t += 0.1) {
    let loss = 0;
    for (let i = 0; i < oosLogits.length; i++) {
      const scaled = oosLogits[i].map((l) => l / t);
      const p = softmax(scaled);
      loss += -Math.log(Math.max(1e-6, p[oosLabels[i]]));
    }
    loss /= oosLogits.length;
    if (loss < bestLoss) {
      bestLoss = loss;
      bestT = Math.round(t * 100) / 100;
    }
  }
  return bestT;
}

/**
 * Evaluates a chronological dataset using expanding walk-forward validation,
 * temperature probability calibration, and returns out-of-sample accuracy/precision/recall/Brier/LogLoss.
 */
export function evaluateStatisticalDataset(params: {
  observations: HistoricalTrainingObservation[];
  currentFeatures: number[];
  modelType: 'PRE_RELEASE' | 'POST_RELEASE';
  minSampleSize: number;
  validationScopeLabel: string;
}): {
  sufficient: boolean;
  probUp: number | null;
  probDown: number | null;
  probNoMove: number | null;
  predictedDirection: PredictionOutcomeClass | 'INSUFFICIENT_DATA';
  expectedVolatilityPct: number | null;
  expectedMoveRangePct: number | null;
  metrics: PredictionValidationMetrics | null;
} {
  const obs = params.observations.slice().sort((a, b) => a.utcTimestampMs - b.utcTimestampMs);
  const N = obs.length;
  if (N < params.minSampleSize || N < 10) {
    return {
      sufficient: false,
      probUp: null,
      probDown: null,
      probNoMove: null,
      predictedDirection: 'INSUFFICIENT_DATA',
      expectedVolatilityPct: null,
      expectedMoveRangePct: null,
      metrics: null,
    };
  }

  const getX = (o: HistoricalTrainingObservation) =>
    params.modelType === 'POST_RELEASE' ? o.featuresPost : o.featuresPre;

  // Expanding walk-forward evaluation strictly past -> unseen next event
  const startK = Math.max(6, Math.floor(N * 0.5));
  const oosRawLogits: Array<[number, number, number]> = [];
  const oosLabels: Array<0 | 1 | 2> = [];

  for (let k = startK; k < N; k++) {
    const trainSlice = obs.slice(0, k);
    const { weights } = trainMultinomialLogistic(
      trainSlice.map(getX),
      trainSlice.map((o) => o.outcomeClass)
    );
    oosRawLogits.push(predictLogits(weights, getX(obs[k])));
    oosLabels.push(obs[k].outcomeClass);
  }

  // Split OOS logits in half: first half fits temperature scalar, second half + full OOS measures calibration
  const calibSplit = Math.max(3, Math.floor(oosRawLogits.length * 0.4));
  const T = fitTemperatureScaling(oosRawLogits.slice(0, calibSplit), oosLabels.slice(0, calibSplit));

  let correct = 0;
  let brierSum = 0;
  let logLossSum = 0;
  const tp = [0, 0, 0];
  const fp = [0, 0, 0];
  const fn = [0, 0, 0];

  for (let i = 0; i < oosRawLogits.length; i++) {
    const probs = softmax(oosRawLogits[i].map((l) => l / T));
    const y = oosLabels[i];
    let pred: 0 | 1 | 2 = 0;
    if (probs[1] > probs[pred]) pred = 1;
    if (probs[2] > probs[pred]) pred = 2;

    if (pred === y) {
      correct++;
      tp[y]++;
    } else {
      fp[pred]++;
      fn[y]++;
    }

    for (let c = 0; c < 3; c++) {
      const target = y === c ? 1 : 0;
      brierSum += (probs[c] - target) ** 2;
    }
    logLossSum += -Math.log(Math.max(1e-6, probs[y]));
  }

  const oosN = oosRawLogits.length;
  const accuracy = oosN > 0 ? Math.round((correct / oosN) * 10000) / 10000 : 0;

  let precSum = 0;
  let recSum = 0;
  let activeClasses = 0;
  for (let c = 0; c < 3; c++) {
    if (tp[c] + fp[c] + fn[c] > 0) {
      activeClasses++;
      precSum += tp[c] + fp[c] > 0 ? tp[c] / (tp[c] + fp[c]) : 0;
      recSum += tp[c] + fn[c] > 0 ? tp[c] / (tp[c] + fn[c]) : 0;
    }
  }
  const precisionMacro = activeClasses > 0 ? Math.round((precSum / activeClasses) * 10000) / 10000 : 0;
  const recallMacro = activeClasses > 0 ? Math.round((recSum / activeClasses) * 10000) / 10000 : 0;
  const brierScore = oosN > 0 ? Math.round((brierSum / oosN) * 10000) / 10000 : 1;
  const logLoss = oosN > 0 ? Math.round((logLossSum / oosN) * 10000) / 10000 : 2;

  // Train final production model on all verified historical points and apply calibrated T
  const { weights: fullWeights } = trainMultinomialLogistic(
    obs.map(getX),
    obs.map((o) => o.outcomeClass)
  );
  const rawCurrLogits = predictLogits(fullWeights, params.currentFeatures);
  const [pUp, pDown] = softmax(rawCurrLogits.map((l) => l / T));

  const probUp = Math.round(pUp * 1000) / 1000;
  const probDown = Math.round(pDown * 1000) / 1000;
  const probNoMove = Math.round((1 - probUp - probDown) * 1000) / 1000;

  let predictedDirection: PredictionOutcomeClass = 'NO_MOVE';
  if (probUp >= probDown && probUp >= probNoMove) predictedDirection = 'UP';
  else if (probDown >= probUp && probDown >= probNoMove) predictedDirection = 'DOWN';

  const avgVol = obs.reduce((s, o) => s + o.postVolPct, 0) / N;
  const avgAbsMove = obs.reduce((s, o) => s + Math.abs(o.returnPct), 0) / N;

  return {
    sufficient: true,
    probUp,
    probDown,
    probNoMove,
    predictedDirection,
    expectedVolatilityPct: Math.round(avgVol * 1000) / 1000,
    expectedMoveRangePct: Math.round(avgAbsMove * 1000) / 1000,
    metrics: {
      sampleSize: N,
      outOfSampleCount: oosN,
      accuracy,
      precisionMacro,
      recallMacro,
      brierScore,
      logLoss,
      calibrationStatus: brierScore < 0.72 && oosN >= 6 ? 'CALIBRATED' : 'UNDER_CALIBRATED',
      lastValidationMs: Date.now(),
      validationScopeLabel: params.validationScopeLabel,
    },
  };
}

export class StatisticalPredictionEngine {
  private readonly store: NewsPersistenceStore;

  constructor(customStore?: NewsPersistenceStore) {
    this.store = customStore || newsPersistenceStore;
  }

  /**
   * Generates a reproducible PRE-RELEASE or POST-RELEASE statistical prediction for an event & instrument.
   * Logs versioned prediction record pre-outcome if sufficient evidence exists.
   */
  public async predictForEvent(params: {
    event: EconomicEvent;
    instrument: string;
    horizon?: PredictionHorizon;
    minSampleSize?: number;
    seriesHistoryOverride?: EconomicEventHistoryPoint[];
    candlesOverride?: StoredCandle[];
    modelModeOverride?: 'PRE_RELEASE' | 'POST_RELEASE';
  }): Promise<StatisticalPredictionResult> {
    const horizon: PredictionHorizon = params.horizon || '15m';
    const minSampleSize = Math.max(10, params.minSampleSize ?? 15);
    const inst = normalizeInstrumentKey(params.instrument);
    const ev = params.event;

    const modelType: 'PRE_RELEASE' | 'POST_RELEASE' =
      params.modelModeOverride || (ev.actual !== null ? 'POST_RELEASE' : 'PRE_RELEASE');

    // Guard: POST_RELEASE cannot activate before actual value exists!
    if (modelType === 'POST_RELEASE' && ev.actual === null) {
      return {
        id: `pred_${ev.id}_${inst}_${horizon}_post`,
        modelVersion: MODEL_VERSION,
        modelType: 'POST_RELEASE',
        instrument: inst,
        eventId: ev.id,
        eventTitle: ev.title,
        eventSeriesId: ev.seriesId,
        eventCategory: ev.category,
        currency: ev.currency,
        predictionTimestampMs: Date.now(),
        horizon,
        status: 'INSUFFICIENT_HISTORICAL_EVIDENCE',
        predictedDirection: 'INSUFFICIENT_DATA',
        probUp: null,
        probDown: null,
        probNoMove: null,
        expectedVolatilityPct: null,
        expectedMoveRangePct: null,
        thresholdReturnPct: null,
        actualSurprise: null,
        normalizedSurpriseZ: null,
        validationMetrics: null,
        reasonIfUnavailable: 'POST-RELEASE model activates only after the official actual value is published and verified.',
        evidenceSummary: 'Actual release is PENDING.',
        featuresUsed: {},
      };
    }

    // Load historical price candles & matching economic releases
    const candles =
      params.candlesOverride ||
      (await marketPricesHistoryService.getHistoricalSeries(inst, horizon));

    const exactHist = (
      params.seriesHistoryOverride || this.store.getSeriesHistoryFromDb(ev.seriesId)
    ).filter((h) => h.utcTimestampMs < ev.utcTimestampMs && h.actual !== null);

    // Compute historical surprise dispersion for normalization
    const surprises: number[] = [];
    for (const h of exactHist) {
      if (h.actual !== null && h.forecast !== null) {
        surprises.push(h.actual - h.forecast);
      }
    }
    const meanSurp = surprises.reduce((s, x) => s + x, 0) / Math.max(1, surprises.length);
    const stdSurp = Math.sqrt(
      surprises.reduce((s, x) => s + (x - meanSurp) ** 2, 0) / Math.max(1, surprises.length)
    );

    const buildObservationsFromEvents = (
      rows: Array<{
        id: string;
        utcTimestampMs: number;
        forecast: number | null;
        previous: number | null;
        revisedPrevious: number | null;
        actual: number | null;
      }>
    ): HistoricalTrainingObservation[] => {
      const res: HistoricalTrainingObservation[] = [];
      for (const r of rows) {
        const win = marketPricesHistoryService.extractEventWindow(candles, r.utcTimestampMs, horizon);
        if (!win || win.postReturnPct === null || win.realizedVolPostPct === null) continue;
        // Predeclared volatility-adjusted threshold before observing outcomes
        const theta = Math.max(0.03, 0.35 * win.preAtrPct);
        const outcomeClass: 0 | 1 | 2 =
          win.postReturnPct > theta ? 0 : win.postReturnPct < -theta ? 1 : 2;
        const vecs = buildFeatureVectors({
          title: ev.title,
          category: ev.category,
          currency: ev.currency,
          instrument: inst,
          impact: ev.impact,
          forecast: r.forecast,
          previous: r.previous,
          revisedPrevious: r.revisedPrevious,
          actual: r.actual,
          preReturn1hPct: win.preReturn1hPct,
          preAtrPct: win.preAtrPct,
          preTrendSlope: win.preTrendSlope,
          historicalStdSurprise: stdSurp > 0 ? stdSurp : undefined,
        });
        res.push({
          eventId: r.id,
          utcTimestampMs: r.utcTimestampMs,
          featuresPre: vecs.featuresPre,
          featuresPost: vecs.featuresPost,
          outcomeClass,
          returnPct: win.postReturnPct,
          postVolPct: win.realizedVolPostPct,
          preAtrPct: win.preAtrPct,
        });
      }
      return res;
    };

    // 1. Try Exact Indicator Series first (strictest match)
    let matchedObs = buildObservationsFromEvents(exactHist);
    let scopeLabel = `Exact Series (${ev.title})`;

    // 2. If exact series within upstream rolling window has fewer than minSampleSize,
    // check strictly matching Currency + Economic Category (e.g. USD Inflation, USD Employment)
    if (matchedObs.length < minSampleSize) {
      const clusterEvents = this.store
        .getReleasedEventsForCategoryCluster(ev.currency, ev.category)
        .filter((ce) => ce.utcTimestampMs < ev.utcTimestampMs);
      const clusterObs = buildObservationsFromEvents(
        clusterEvents.map((ce) => ({
          id: ce.id,
          utcTimestampMs: ce.utcTimestampMs,
          forecast: ce.initialForecast ?? ce.forecast,
          previous: ce.previous,
          revisedPrevious: ce.revisedPrevious,
          actual: ce.actual,
        }))
      );
      if (clusterObs.length >= matchedObs.length) {
        matchedObs = clusterObs;
        scopeLabel = `Matched Category (${ev.currency} ${ev.category.replace('_', ' ')})`;
      }
    }

    // Extract current pre-event / live context strictly at <= min(now, eventUtcMs)
    const contextRefMs = Math.min(Date.now(), ev.utcTimestampMs);
    const liveWin =
      candles.length >= 15
        ? marketPricesHistoryService.extractEventWindow(candles, contextRefMs, horizon)
        : null;

    const currentPreRet = liveWin?.preReturn1hPct ?? 0;
    const currentAtr = liveWin?.preAtrPct ?? 0.15;
    const currentSlope = liveWin?.preTrendSlope ?? 0;
    const currentTheta = Math.max(0.03, Math.round(0.35 * currentAtr * 1000) / 1000);

    const currVecs = buildFeatureVectors({
      title: ev.title,
      category: ev.category,
      currency: ev.currency,
      instrument: inst,
      impact: ev.impact,
      forecast: ev.forecast,
      previous: ev.previous,
      revisedPrevious: ev.revisedPrevious,
      actual: ev.actual,
      preReturn1hPct: currentPreRet,
      preAtrPct: currentAtr,
      preTrendSlope: currentSlope,
      historicalStdSurprise: stdSurp > 0 ? stdSurp : undefined,
    });

    const evalRes = evaluateStatisticalDataset({
      observations: matchedObs,
      currentFeatures: modelType === 'POST_RELEASE' ? currVecs.featuresPost : currVecs.featuresPre,
      modelType,
      minSampleSize,
      validationScopeLabel: scopeLabel,
    });

    const predId = `pred_${ev.id}_${inst}_${horizon}_${modelType.toLowerCase()}`;

    if (!evalRes.sufficient) {
      const reason = `NOT ENOUGH VALIDATED DATA: Found ${matchedObs.length} matched historical releases with overlapping market price history (minimum ${minSampleSize} required for walk-forward out-of-sample validation on ${inst} • ${ev.currency} ${ev.category}).`;
      return {
        id: predId,
        modelVersion: MODEL_VERSION,
        modelType,
        instrument: inst,
        eventId: ev.id,
        eventTitle: ev.title,
        eventSeriesId: ev.seriesId,
        eventCategory: ev.category,
        currency: ev.currency,
        predictionTimestampMs: Date.now(),
        horizon,
        status: matchedObs.length === 0 ? 'INSUFFICIENT_HISTORICAL_EVIDENCE' : 'NOT_ENOUGH_VALIDATED_DATA',
        predictedDirection: 'INSUFFICIENT_DATA',
        probUp: null,
        probDown: null,
        probNoMove: null,
        expectedVolatilityPct: null,
        expectedMoveRangePct: null,
        thresholdReturnPct: currentTheta,
        actualSurprise: currVecs.actualSurprise,
        normalizedSurpriseZ: currVecs.surpriseZ,
        validationMetrics: null,
        reasonIfUnavailable: reason,
        evidenceSummary: reason,
        featuresUsed: {
          matchedHistoricalEvents: matchedObs.length,
          requiredMinSamples: minSampleSize,
          preAtrPct: Math.round(currentAtr * 1000) / 1000,
        },
      };
    }

    const result: StatisticalPredictionResult = {
      id: predId,
      modelVersion: MODEL_VERSION,
      modelType,
      instrument: inst,
      eventId: ev.id,
      eventTitle: ev.title,
      eventSeriesId: ev.seriesId,
      eventCategory: ev.category,
      currency: ev.currency,
      predictionTimestampMs: Date.now(),
      horizon,
      status: 'VALIDATED',
      predictedDirection: evalRes.predictedDirection,
      probUp: evalRes.probUp,
      probDown: evalRes.probDown,
      probNoMove: evalRes.probNoMove,
      expectedVolatilityPct: evalRes.expectedVolatilityPct,
      expectedMoveRangePct: evalRes.expectedMoveRangePct,
      thresholdReturnPct: currentTheta,
      actualSurprise: currVecs.actualSurprise,
      normalizedSurpriseZ: currVecs.surpriseZ,
      validationMetrics: evalRes.metrics,
      evidenceSummary: `${modelType} model (${MODEL_VERSION}) trained on N=${evalRes.metrics!.sampleSize} matched ${scopeLabel} releases (${evalRes.metrics!.outOfSampleCount} walk-forward out-of-sample). Up=${Math.round((evalRes.probUp || 0) * 100)}% / Down=${Math.round((evalRes.probDown || 0) * 100)}% / Flat=${Math.round((evalRes.probNoMove || 0) * 100)}%.`,
      featuresUsed: {
        preReturn1hPct: Math.round(currentPreRet * 1000) / 1000,
        preAtrPct: Math.round(currentAtr * 1000) / 1000,
        preTrendSlope: Math.round(currentSlope * 100) / 100,
        actualSurprise: currVecs.actualSurprise ?? 'PENDING',
        scope: scopeLabel,
      },
    };

    // Persist versioned prediction audit record BEFORE outcome is known if valid price exists
    if (liveWin && liveWin.prePrice > 0) {
      const hMs = HORIZON_MS[horizon] || 900_000;
      const rec: PredictionHistoryRecord = {
        id: `${predId}_${ev.utcTimestampMs}`,
        modelVersion: MODEL_VERSION,
        modelType,
        eventId: ev.id,
        eventTitle: ev.title,
        eventUtcTimestampMs: ev.utcTimestampMs,
        instrument: inst,
        horizon,
        createdAtMs: Date.now(),
        expiresAtMs: ev.utcTimestampMs + hMs,
        priceAtPrediction: liveWin.prePrice,
        predictedDirection: result.predictedDirection,
        probUp: result.probUp,
        probDown: result.probDown,
        probNoMove: result.probNoMove,
        status: 'PENDING_OUTCOME',
      };

      // If horizon already expired for a historical release, evaluate realized outcome cleanly
      if (Date.now() >= rec.expiresAtMs) {
        const realizedWin = marketPricesHistoryService.extractEventWindow(candles, ev.utcTimestampMs, horizon);
        if (realizedWin && realizedWin.postReturnPct !== null && realizedWin.postPrice !== null) {
          const actualClass: PredictionOutcomeClass =
            realizedWin.postReturnPct > currentTheta
              ? 'UP'
              : realizedWin.postReturnPct < -currentTheta
                ? 'DOWN'
                : 'NO_MOVE';
          rec.status = 'EVALUATED';
          rec.priceAtOutcome = realizedWin.postPrice;
          rec.realizedReturnPct = Math.round(realizedWin.postReturnPct * 1000) / 1000;
          rec.realizedVolatilityPct = Math.round((realizedWin.realizedVolPostPct || 0) * 1000) / 1000;
          rec.mfePct = Math.round((realizedWin.mfeUpPct || 0) * 1000) / 1000;
          rec.maePct = Math.round((realizedWin.maeDownPct || 0) * 1000) / 1000;
          rec.actualClass = actualClass;
          rec.correct = rec.predictedDirection === actualClass;
        }
      }
      this.store.savePredictionRecord(rec);
    }

    return result;
  }

  /**
   * Evaluates any pending prediction history records whose horizon has expired.
   */
  public async reconcileExpiredPredictions(): Promise<number> {
    const history = this.store.getPredictionHistory(200);
    const now = Date.now();
    let updated = 0;
    for (const rec of history) {
      if (rec.status !== 'PENDING_OUTCOME' || now < rec.expiresAtMs) continue;
      const candles = await marketPricesHistoryService.getHistoricalSeries(rec.instrument, rec.horizon);
      const win = marketPricesHistoryService.extractEventWindow(candles, rec.eventUtcTimestampMs, rec.horizon);
      if (!win || win.postReturnPct === null || win.postPrice === null) continue;
      const theta = Math.max(0.03, 0.35 * win.preAtrPct);
      const actualClass: PredictionOutcomeClass =
        win.postReturnPct > theta ? 'UP' : win.postReturnPct < -theta ? 'DOWN' : 'NO_MOVE';
      this.store.savePredictionRecord({
        ...rec,
        status: 'EVALUATED',
        priceAtOutcome: win.postPrice,
        realizedReturnPct: Math.round(win.postReturnPct * 1000) / 1000,
        realizedVolatilityPct: Math.round((win.realizedVolPostPct || 0) * 1000) / 1000,
        mfePct: Math.round((win.mfeUpPct || 0) * 1000) / 1000,
        maePct: Math.round((win.maeDownPct || 0) * 1000) / 1000,
        actualClass,
        correct: rec.predictedDirection === actualClass,
      });
      updated++;
    }
    return updated;
  }
}

export const statisticalPredictionEngine = new StatisticalPredictionEngine();
