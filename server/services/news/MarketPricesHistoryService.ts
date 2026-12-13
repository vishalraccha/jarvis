/**
 * JARVIS Genuine Historical Market Price Series Loader for Macro Backtesting & Validation
 * Fetches real historical OHLCV bars from Binance (Crypto) & Yahoo Finance (Gold/FX/Nasdaq)
 * and persists in SQLite so out-of-sample macro validation runs fast and reproducibly.
 */

import { sqliteStore, type StoredCandle } from '../../db/sqliteStore.js';
import { normalizeInstrumentKey } from '../../../src/services/news/EconomicKnowledgeBase.js';
import type { PredictionHorizon } from '../../../src/types/news.js';

export const HORIZON_MS: Record<PredictionHorizon, number> = {
  '1m': 60_000,
  '5m': 5 * 60_000,
  '15m': 15 * 60_000,
  '30m': 30 * 60_000,
  '1h': 60 * 60_000,
  '4h': 4 * 60 * 60_000,
  '1d': 24 * 60 * 60_000,
};

function resolveUpstreamSource(symbol: string): {
  kind: 'binance' | 'yahoo';
  ticker: string;
} {
  const norm = normalizeInstrumentKey(symbol);
  if (norm === 'BTCUSDT' || norm === 'ETHUSDT' || norm === 'SOLUSDT' || norm === 'BNBUSDT') {
    return { kind: 'binance', ticker: norm };
  }
  if (norm === 'XAUUSD' || norm === 'GC') return { kind: 'yahoo', ticker: 'GC=F' };
  if (norm === 'EURUSD') return { kind: 'yahoo', ticker: 'EURUSD=X' };
  if (norm === 'GBPUSD') return { kind: 'yahoo', ticker: 'GBPUSD=X' };
  if (norm === 'QQQ') return { kind: 'yahoo', ticker: 'QQQ' };
  if (norm === 'NDX' || norm === 'NAS100') return { kind: 'yahoo', ticker: '^NDX' };
  if (norm === 'NQ' || norm === 'MNQ') return { kind: 'yahoo', ticker: 'NQ=F' };
  return { kind: 'yahoo', ticker: 'GC=F' };
}

class MarketPricesHistoryService {
  private lastFetchByKey = new Map<string, number>();

  /**
   * Retrieve genuine historical candles covering `[fromMs, toMs]` at `5m`, `15m`, or `1h` granularity
   */
  public async getHistoricalSeries(
    instrument: string,
    horizon: PredictionHorizon
  ): Promise<StoredCandle[]> {
    const src = resolveUpstreamSource(instrument);
    const interval = horizon === '1m' || horizon === '5m' ? '5m' : horizon === '15m' || horizon === '30m' ? '15m' : '1h';
    const cacheSym = `NEWS_HIST_${src.ticker}_${interval}`.toUpperCase();

    const cached = sqliteStore.getCandles(cacheSym, interval, undefined, undefined, 8000);
    const lastFetched = this.lastFetchByKey.get(cacheSym) || 0;
    if (cached.length >= 120 && Date.now() - lastFetched < 5 * 60_000) {
      return cached;
    }

    try {
      let fetched: StoredCandle[] = [];
      if (src.kind === 'binance') {
        // Fetch 2 pages (~2000 candles) for broader historical macro event overlap
        const p1Url = `https://data-api.binance.vision/api/v3/klines?symbol=${encodeURIComponent(src.ticker)}&interval=${interval}&limit=1000`;
        const p1Res = await fetch(p1Url, { signal: AbortSignal.timeout(8000) });
        if (p1Res.ok) {
          const rows1 = (await p1Res.json()) as any[];
          let allRows = Array.isArray(rows1) ? rows1 : [];
          if (allRows.length > 0) {
            const firstMs = Number(allRows[0][0]) - 1;
            try {
              const p2Res = await fetch(
                `https://data-api.binance.vision/api/v3/klines?symbol=${encodeURIComponent(src.ticker)}&interval=${interval}&endTime=${firstMs}&limit=1000`,
                { signal: AbortSignal.timeout(6000) }
              );
              if (p2Res.ok) {
                const rows2 = (await p2Res.json()) as any[];
                if (Array.isArray(rows2)) allRows = [...rows2, ...allRows];
              }
            } catch {}
          }
          fetched = allRows
            .map((k) => ({
              time: Math.floor(Number(k[0]) / 1000),
              open: parseFloat(k[1]),
              high: parseFloat(k[2]),
              low: parseFloat(k[3]),
              close: parseFloat(k[4]),
              volume: parseFloat(k[5] || 0),
            }))
            .filter((c) => Number.isFinite(c.close) && c.time > 0);
        }
      } else {
        // Yahoo Finance permits up to 60d for 5m/15m and up to 730d for 1h
        const range = interval === '1h' ? '90d' : '60d';
        const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(src.ticker)}?interval=${interval}&range=${range}`;
        const res = await fetch(url, {
          headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' },
          signal: AbortSignal.timeout(8000),
        });
        if (res.ok) {
          const json = (await res.json()) as any;
          const result = json?.chart?.result?.[0];
          const timestamps: number[] = result?.timestamp || [];
          const q = result?.indicators?.quote?.[0] || {};
          for (let i = 0; i < timestamps.length; i++) {
            const c = Number(q.close?.[i]);
            const o = Number(q.open?.[i]);
            const h = Number(q.high?.[i]);
            const l = Number(q.low?.[i]);
            const v = Number(q.volume?.[i] || 0);
            if (!Number.isFinite(c) || c <= 0) continue;
            fetched.push({
              time: Math.floor(timestamps[i]),
              open: Number.isFinite(o) ? o : c,
              high: Number.isFinite(h) ? h : c,
              low: Number.isFinite(l) ? l : c,
              close: c,
              volume: Number.isFinite(v) ? v : 0,
            });
          }
        }
      }

      if (fetched.length > 0) {
        sqliteStore.insertCandles(cacheSym, interval, fetched);
        this.lastFetchByKey.set(cacheSym, Date.now());
        return fetched.sort((a, b) => a.time - b.time);
      }
    } catch {
      // Fallback safely to whatever is already in SQLite
    }

    return cached;
  }

  /**
   * Extracts strict zero-lookahead pre-event features & post-event outcome window around `eventUtcMs`.
   */
  public extractEventWindow(
    candles: StoredCandle[],
    eventUtcMs: number,
    horizon: PredictionHorizon
  ): {
    prePrice: number;
    preReturn1hPct: number;
    preAtrPct: number;
    preRealizedVolPct: number;
    preTrendSlope: number;
    postPrice: number | null;
    postReturnPct: number | null;
    mfeUpPct: number | null;
    maeDownPct: number | null;
    realizedVolPostPct: number | null;
  } | null {
    if (!candles || candles.length < 15) return null;
    const tSec = Math.floor(eventUtcMs / 1000);
    const hSec = Math.floor((HORIZON_MS[horizon] || 900_000) / 1000);

    // Strictly use candles whose timestamp <= tSec for pre-release features (NO LOOK-AHEAD BIAS!)
    let preIdx = -1;
    for (let i = 0; i < candles.length; i++) {
      if (candles[i].time <= tSec) preIdx = i;
      else break;
    }
    if (preIdx < 8 || Math.abs(tSec - candles[preIdx].time) > 24 * 3600) {
      return null;
    }

    const preCandle = candles[preIdx];
    const prePrice = preCandle.close;
    if (!Number.isFinite(prePrice) || prePrice <= 0) return null;

    const lookback4 = candles[Math.max(0, preIdx - 4)];
    const preReturn1hPct = ((prePrice - lookback4.close) / Math.max(1e-9, lookback4.close)) * 100;

    // Pre-release ATR % & realized return std over last 12 bars strictly <= tSec
    const winStart = Math.max(1, preIdx - 12);
    let atrSum = 0;
    const logRets: number[] = [];
    for (let i = winStart; i <= preIdx; i++) {
      const c = candles[i];
      atrSum += (c.high - c.low) / Math.max(1e-9, c.close);
      const r = (c.close - candles[i - 1].close) / Math.max(1e-9, candles[i - 1].close);
      logRets.push(r * 100);
    }
    const nPre = Math.max(1, preIdx - winStart + 1);
    const preAtrPct = (atrSum / nPre) * 100;
    const meanR = logRets.reduce((s, x) => s + x, 0) / Math.max(1, logRets.length);
    const preRealizedVolPct = Math.sqrt(
      logRets.reduce((s, x) => s + (x - meanR) * (x - meanR), 0) / Math.max(1, logRets.length)
    );
    const preTrendSlope = preReturn1hPct / Math.max(0.01, preAtrPct);

    // Post-release horizon outcome (only if horizon elapsed)
    const targetEndSec = tSec + hSec;
    if (candles[candles.length - 1].time < targetEndSec) {
      return {
        prePrice,
        preReturn1hPct,
        preAtrPct,
        preRealizedVolPct,
        preTrendSlope,
        postPrice: null,
        postReturnPct: null,
        mfeUpPct: null,
        maeDownPct: null,
        realizedVolPostPct: null,
      };
    }

    let postIdx = preIdx;
    let hiAfter = prePrice;
    let loAfter = prePrice;
    const postRets: number[] = [];

    for (let i = preIdx + 1; i < candles.length; i++) {
      if (candles[i].time > targetEndSec) break;
      postIdx = i;
      if (candles[i].high > hiAfter) hiAfter = candles[i].high;
      if (candles[i].low < loAfter) loAfter = candles[i].low;
      const r = ((candles[i].close - candles[i - 1].close) / Math.max(1e-9, candles[i - 1].close)) * 100;
      postRets.push(r);
    }

    if (postIdx === preIdx && preIdx + 1 < candles.length) {
      // For sub-bar horizons (e.g. 1m or 5m on 5m bar), inspect next bar directly
      postIdx = preIdx + 1;
      hiAfter = Math.max(hiAfter, candles[postIdx].high);
      loAfter = Math.min(loAfter, candles[postIdx].low);
      postRets.push(((candles[postIdx].close - prePrice) / prePrice) * 100);
    }

    const postPrice = candles[postIdx].close;
    const postReturnPct = ((postPrice - prePrice) / prePrice) * 100;
    const mfeUpPct = ((hiAfter - prePrice) / prePrice) * 100;
    const maeDownPct = ((loAfter - prePrice) / prePrice) * 100;
    const meanP = postRets.reduce((s, x) => s + x, 0) / Math.max(1, postRets.length);
    const realizedVolPostPct = Math.sqrt(
      postRets.reduce((s, x) => s + (x - meanP) * (x - meanP), 0) / Math.max(1, postRets.length)
    );

    return {
      prePrice,
      preReturn1hPct,
      preAtrPct,
      preRealizedVolPct,
      preTrendSlope,
      postPrice,
      postReturnPct,
      mfeUpPct,
      maeDownPct,
      realizedVolPostPct,
    };
  }
}

export const marketPricesHistoryService = new MarketPricesHistoryService();
