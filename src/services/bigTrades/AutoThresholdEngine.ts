/**
 * Adaptive Statistical Auto-Threshold Engine for Big Trades (Phase 2)
 * Computes instrument- and provider-specific minimum volume thresholds from
 * observed execution-size distributions (rolling quantiles + volatility/activity regime),
 * never from OHLC candle volume percentages.
 */

import { BigTradeIntensity, ThresholdDiagnostics } from '../../types/bigTrades';

interface DistributionState {
  individualSizes: number[];
  cumulativeSizes: number[];
  recentPrices: Array<{ ts: number; price: number }>;
  recentTimestamps: number[];
  cachedThresholds: Record<BigTradeIntensity, { individual: number; cumulative: number }>;
  lastRecalcAt: number;
  tradesSinceRecalc: number;
  activityRatePerMin: number;
  volatilityRegime: 'low' | 'normal' | 'high';
}

const MAX_DISTRIBUTION_SAMPLES = 4000;
const REQUIRED_MIN_SAMPLES = 12;
const RECALC_MIN_TRADES = 10;
const RECALC_MIN_INTERVAL_MS = 2000;

export class AutoThresholdEngine {
  private distributions: Map<string, DistributionState> = new Map();

  private getKey(instrument: string, provider: string): string {
    return `${(provider || 'default').toLowerCase()}::${(instrument || 'UNKNOWN').toUpperCase()}`;
  }

  private createInitialState(fallbackBase: number): DistributionState {
    const thresholds = this.computeFallbackThresholds(fallbackBase);
    return {
      individualSizes: [],
      cumulativeSizes: [],
      recentPrices: [],
      recentTimestamps: [],
      cachedThresholds: thresholds,
      lastRecalcAt: 0,
      tradesSinceRecalc: 0,
      activityRatePerMin: 0,
      volatilityRegime: 'normal',
    };
  }

  private computeFallbackThresholds(fallbackBase: number): Record<BigTradeIntensity, { individual: number; cumulative: number }> {
    const safeBase = Math.max(0.0001, fallbackBase);
    return {
      low: {
        individual: this.roundSensibly(safeBase * 0.6),
        cumulative: this.roundSensibly(safeBase * 0.9),
      },
      medium: {
        individual: this.roundSensibly(safeBase * 1.0),
        cumulative: this.roundSensibly(safeBase * 1.5),
      },
      strong: {
        individual: this.roundSensibly(safeBase * 2.0),
        cumulative: this.roundSensibly(safeBase * 3.0),
      },
    };
  }

  public recordIndividualExecution(
    instrument: string,
    provider: string,
    quantity: number,
    price: number,
    timestamp: number,
    fallbackBase: number
  ): void {
    if (!Number.isFinite(quantity) || quantity <= 0) return;
    const key = this.getKey(instrument, provider);
    let state = this.distributions.get(key);
    if (!state) {
      state = this.createInitialState(fallbackBase);
      this.distributions.set(key, state);
    }

    state.individualSizes.push(quantity);
    if (state.individualSizes.length > MAX_DISTRIBUTION_SAMPLES) {
      state.individualSizes.shift();
    }

    if (Number.isFinite(price) && price > 0) {
      state.recentPrices.push({ ts: timestamp, price });
      if (state.recentPrices.length > 500) {
        state.recentPrices.shift();
      }
    }

    state.recentTimestamps.push(timestamp);
    if (state.recentTimestamps.length > 600) {
      state.recentTimestamps.shift();
    }

    state.tradesSinceRecalc++;
    const now = Date.now();
    if (
      state.tradesSinceRecalc >= RECALC_MIN_TRADES ||
      now - state.lastRecalcAt >= RECALC_MIN_INTERVAL_MS ||
      state.lastRecalcAt === 0
    ) {
      this.recalculate(state, fallbackBase, now);
    }
  }

  public recordCumulativeCluster(
    instrument: string,
    provider: string,
    clusterQty: number,
    fallbackBase: number
  ): void {
    if (!Number.isFinite(clusterQty) || clusterQty <= 0) return;
    const key = this.getKey(instrument, provider);
    let state = this.distributions.get(key);
    if (!state) {
      state = this.createInitialState(fallbackBase);
      this.distributions.set(key, state);
    }

    state.cumulativeSizes.push(clusterQty);
    if (state.cumulativeSizes.length > MAX_DISTRIBUTION_SAMPLES) {
      state.cumulativeSizes.shift();
    }
  }

  public forceRecalculate(instrument: string, provider: string, fallbackBase: number): void {
    const key = this.getKey(instrument, provider);
    let state = this.distributions.get(key);
    if (!state) {
      state = this.createInitialState(fallbackBase);
      this.distributions.set(key, state);
    }
    this.recalculate(state, fallbackBase, Date.now());
  }

  private recalculate(state: DistributionState, fallbackBase: number, now: number): void {
    state.lastRecalcAt = now;
    state.tradesSinceRecalc = 0;

    // 1. Compute activity rate (trades / minute) over trailing 60s window relative to latest event
    if (state.recentTimestamps.length >= 2) {
      const newest = state.recentTimestamps[state.recentTimestamps.length - 1];
      const windowStart = newest - 60_000;
      let countInMin = 0;
      for (let i = state.recentTimestamps.length - 1; i >= 0; i--) {
        if (state.recentTimestamps[i] >= windowStart) countInMin++;
        else break;
      }
      const spanMin = Math.max(
        1 / 60,
        Math.min(1, (newest - state.recentTimestamps[Math.max(0, state.recentTimestamps.length - countInMin)]) / 60_000)
      );
      state.activityRatePerMin = Math.round(countInMin / spanMin);
    } else {
      state.activityRatePerMin = 0;
    }

    // 2. Compute short-window volatility regime from recent execution price range
    if (state.recentPrices.length >= 10) {
      let minP = Infinity;
      let maxP = -Infinity;
      let sumP = 0;
      const tail = state.recentPrices.slice(-200);
      for (const item of tail) {
        if (item.price < minP) minP = item.price;
        if (item.price > maxP) maxP = item.price;
        sumP += item.price;
      }
      const meanP = sumP / tail.length;
      const relSpreadPct = meanP > 0 ? ((maxP - minP) / meanP) * 100 : 0;
      state.volatilityRegime = relSpreadPct >= 0.35 ? 'high' : relSpreadPct >= 0.08 ? 'normal' : 'low';
    } else {
      state.volatilityRegime = 'normal';
    }

    // Insufficient sample size guard -> conservative fallback
    if (state.individualSizes.length < REQUIRED_MIN_SAMPLES) {
      state.cachedThresholds = this.computeFallbackThresholds(fallbackBase);
      return;
    }

    // Regime multiplier (bounded smoothly so thresholds adapt to tape regime without jitter)
    const volMult =
      state.volatilityRegime === 'high' ? 1.15 : state.volatilityRegime === 'low' ? 0.92 : 1.0;
    const actMult =
      state.activityRatePerMin > 180 ? 1.12 : state.activityRatePerMin < 10 && state.activityRatePerMin > 0 ? 0.9 : 1.0;
    const regimeFactor = Math.max(0.85, Math.min(1.3, volMult * actMult));

    const indSeries = this.computeIntensityQuantiles(state.individualSizes, regimeFactor);
    const cumSource =
      state.cumulativeSizes.length >= REQUIRED_MIN_SAMPLES ? state.cumulativeSizes : state.individualSizes;
    const cumBaseFactor = state.cumulativeSizes.length >= REQUIRED_MIN_SAMPLES ? regimeFactor : regimeFactor * 1.45;
    const cumSeries = this.computeIntensityQuantiles(cumSource, cumBaseFactor);

    state.cachedThresholds = {
      low: { individual: indSeries.low, cumulative: Math.max(indSeries.low, cumSeries.low) },
      medium: { individual: indSeries.medium, cumulative: Math.max(indSeries.medium, cumSeries.medium) },
      strong: { individual: indSeries.strong, cumulative: Math.max(indSeries.strong, cumSeries.strong) },
    };
  }

  private computeIntensityQuantiles(
    samples: number[],
    factor: number
  ): Record<BigTradeIntensity, number> {
    const sorted = samples.slice().sort((a, b) => a - b);
    const n = sorted.length;

    const q = (pct: number) => {
      const idx = Math.min(n - 1, Math.max(0, Math.floor((n - 1) * pct)));
      return sorted[idx];
    };

    const median = q(0.5);
    const absDevs = sorted.map((v) => Math.abs(v - median)).sort((a, b) => a - b);
    const mad = absDevs[Math.floor((absDevs.length - 1) * 0.5)] || median * 0.25;

    // Robust percentile + MAD statistical floors
    const rawLow = Math.max(q(0.80), median + mad * 1.5) * factor;
    const rawMed = Math.max(q(0.92), median + mad * 2.8) * factor;
    const rawStrong = Math.max(q(0.975), median + mad * 5.5) * factor;

    const low = this.roundSensibly(rawLow);
    let medium = this.roundSensibly(Math.max(rawMed, rawLow * 1.25));
    let strong = this.roundSensibly(Math.max(rawStrong, medium * 1.35));

    if (medium <= low) medium = this.roundSensibly(low * 1.25);
    if (strong <= medium) strong = this.roundSensibly(medium * 1.35);

    return { low, medium, strong };
  }

  private roundSensibly(value: number): number {
    if (!Number.isFinite(value) || value <= 0) return 0.001;
    if (value >= 1000) return Math.round(value);
    if (value >= 100) return Math.round(value * 10) / 10;
    if (value >= 10) return Math.round(value * 100) / 100;
    if (value >= 1) return Math.round(value * 100) / 100;
    return Math.round(value * 1000) / 1000;
  }

  public getThreshold(
    instrument: string,
    provider: string,
    mode: 'separate' | 'cumulative' | 'mbo',
    intensity: BigTradeIntensity,
    fallbackBase: number
  ): number {
    const key = this.getKey(instrument, provider);
    const state = this.distributions.get(key);
    const entry = state ? state.cachedThresholds[intensity] : this.computeFallbackThresholds(fallbackBase)[intensity];
    return mode === 'separate' ? entry.individual : entry.cumulative;
  }

  public getDiagnostics(
    instrument: string,
    provider: string,
    filterMode: 'auto' | 'manual',
    calculationMode: 'separate' | 'cumulative' | 'mbo',
    intensity: BigTradeIntensity,
    unitLabel: string,
    fallbackBase: number,
    manualMinVolume: number
  ): ThresholdDiagnostics {
    const key = this.getKey(instrument, provider);
    const state = this.distributions.get(key);
    const sampleSize = state ? state.individualSizes.length : 0;
    const sampleInsufficient = sampleSize < REQUIRED_MIN_SAMPLES;
    const calculatedMinimum =
      filterMode === 'auto'
        ? this.getThreshold(instrument, provider, calculationMode, intensity, fallbackBase)
        : manualMinVolume;

    return {
      instrument,
      filterMode,
      intensity,
      calculatedMinimum,
      sampleSize,
      requiredMinSampleSize: REQUIRED_MIN_SAMPLES,
      sampleInsufficient: filterMode === 'auto' && sampleInsufficient,
      fallbackUsed: filterMode === 'auto' && sampleInsufficient,
      providerSource: provider,
      volatilityRegime: state?.volatilityRegime || 'normal',
      activityRatePerMin: state?.activityRatePerMin || 0,
      lastRecalculatedAt: state?.lastRecalcAt || Date.now(),
      unitLabel,
      note:
        filterMode === 'auto' && sampleInsufficient
          ? `Gathering execution sample (${sampleSize}/${REQUIRED_MIN_SAMPLES}); using conservative instrument fallback.`
          : undefined,
    };
  }

  public getAverageExecutionSize(instrument: string, provider: string, mode: 'separate' | 'cumulative' | 'mbo'): number | null {
    const key = this.getKey(instrument, provider);
    const state = this.distributions.get(key);
    if (!state) return null;
    const arr = mode === 'separate' ? state.individualSizes : state.cumulativeSizes.length > 0 ? state.cumulativeSizes : state.individualSizes;
    if (arr.length === 0) return null;
    let sum = 0;
    for (let i = 0; i < arr.length; i++) sum += arr[i];
    return sum / arr.length;
  }

  public clearInstrument(instrument: string, provider: string): void {
    this.distributions.delete(this.getKey(instrument, provider));
  }

  public clearAll(): void {
    this.distributions.clear();
  }
}
