/**
 * Comprehensive Institutional CVD Engine Acceptance Test Suite (Section 17)
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { CvdEngine } from '../services/cvd/CvdEngine';
import { resolveCvdCapability } from '../services/cvd/CvdDataHonesty';
import { CvdStateStore } from '../../server/services/cvd/CvdStateStore';
import { AIToolRegistry } from '../services/ai/AIToolRegistry';
import { MarketIntelligenceEngine } from '../services/ai/MarketIntelligenceEngine';
import { OrderBookManager } from '../services/orderbook/OrderBookManager';
import { DEFAULT_CVD_SETTINGS } from '../types/cvd';
import { MarketTrade } from '../types/market';

describe('Institutional Cumulative Volume Delta (CVD) Suite', () => {
  let cvd: CvdEngine;

  beforeEach(() => {
    cvd = new CvdEngine({
      ...DEFAULT_CVD_SETTINGS,
      enabled: true,
      resetMode: 'continuous',
    });
    cvd.setInstrument('BTCUSDT', 'binance', '1m');
  });

  it('1. Computes exact worked arithmetic example (Delta, CVD, Delta %, Zero-volume safety)', () => {
    const baseMs = Date.UTC(2026, 11, 13, 12, 0, 0);
    // Event 1: Buy=150, Sell=100 -> Delta=+50, CVD=+50
    cvd.recordClassifiedExecutionSplit({ id: 'w1', timestamp: baseMs, price: 50000, buyVolume: 150, sellVolume: 100 });
    // Event 2: Buy=80, Sell=130 -> Delta=-50, CVD=0
    cvd.recordClassifiedExecutionSplit({ id: 'w2', timestamp: baseMs + 60_000, price: 49990, buyVolume: 80, sellVolume: 130 });
    // Event 3: Buy=200, Sell=120 -> Delta=+80, CVD=+80
    cvd.recordClassifiedExecutionSplit({ id: 'w3', timestamp: baseMs + 120_000, price: 50020, buyVolume: 200, sellVolume: 120 });
    // Event 4: Buy=90, Sell=160 -> Delta=-70, CVD=+10
    cvd.recordClassifiedExecutionSplit({ id: 'w4', timestamp: baseMs + 180_000, price: 50005, buyVolume: 90, sellVolume: 160 });

    const bars = cvd.getBars();
    expect(bars.length).toBe(4);
    expect(bars[0].delta).toBe(50);
    expect(bars[0].cvdClose).toBe(50);
    expect(bars[0].deltaPercent).toBe(20); // (50 / 250) * 100

    expect(bars[1].delta).toBe(-50);
    expect(bars[1].cvdClose).toBe(0);

    expect(bars[2].delta).toBe(80);
    expect(bars[2].cvdClose).toBe(80);

    expect(bars[3].delta).toBe(-70);
    expect(bars[3].cvdClose).toBe(10);

    // Split Buyers / Sellers consistency check: net = cumBuy - cumSell
    expect(bars[3].cumBuyVolume).toBe(520);
    expect(bars[3].cumSellVolume).toBe(510);
    expect(bars[3].cumBuyVolume - bars[3].cumSellVolume).toBe(10);

    // Zero-volume candle continuity check
    cvd.syncCandles([
      { time: Math.floor(baseMs / 1000), open: 50000, high: 50010, low: 49995, close: 50005, volume: 250 },
      { time: Math.floor(baseMs / 1000) + 240, open: 50005, high: 50005, low: 50005, close: 50005, volume: 0 },
    ]);
    const withZero = cvd.getBars();
    expect(withZero.length).toBe(5);
    expect(withZero[4].totalVolume).toBe(0);
    expect(withZero[4].deltaPercent).toBe(0);
    expect(withZero[4].cvdOpen).toBe(10);
    expect(withZero[4].cvdClose).toBe(10);
  });

  it('2. Constructs true CVD OHLC candles (Open = prevClose, High/Low track intrabar running CVD extremes)', () => {
    const t0 = Date.UTC(2026, 11, 13, 12, 0, 0);
    // Inside first 1m bar: +40 buy -> cvd=+40 (High=+40), then -90 sell -> cvd=-50 (Low=-50), then +30 buy -> cvdClose=-20
    cvd.addTrade({ id: 'o1', timestamp: t0 + 1000, price: 50000, quantity: 40, notional: 2e6, side: 'buy', isBuyerMaker: false, dataQuality: 'verified_exchange_trade' });
    cvd.addTrade({ id: 'o2', timestamp: t0 + 5000, price: 49990, quantity: 90, notional: 4.5e6, side: 'sell', isBuyerMaker: true, dataQuality: 'verified_exchange_trade' });
    cvd.addTrade({ id: 'o3', timestamp: t0 + 10000, price: 50005, quantity: 30, notional: 1.5e6, side: 'buy', isBuyerMaker: false, dataQuality: 'verified_exchange_trade' });

    // Inside second 1m bar: starts at Open=-20, +60 buy -> High=+40, Close=+40
    cvd.addTrade({ id: 'o4', timestamp: t0 + 65000, price: 50020, quantity: 60, notional: 3e6, side: 'buy', isBuyerMaker: false, dataQuality: 'verified_exchange_trade' });

    const bars = cvd.getBars();
    expect(bars.length).toBe(2);
    expect(bars[0].cvdOpen).toBe(0);
    expect(bars[0].cvdHigh).toBe(40);
    expect(bars[0].cvdLow).toBe(-50);
    expect(bars[0].cvdClose).toBe(-20);

    expect(bars[1].cvdOpen).toBe(-20);
    expect(bars[1].cvdHigh).toBe(40);
    expect(bars[1].cvdLow).toBe(-20);
    expect(bars[1].cvdClose).toBe(40);
  });

  it('3. Handles Session reset, Custom Anchor reset, Manual reset, and No-Reset without losing history', () => {
    const day1 = Date.UTC(2026, 11, 13, 23, 50, 0);
    const day2 = Date.UTC(2026, 11, 14, 0, 10, 0);

    cvd.updateSettings({ resetMode: 'session', timezone: 'UTC' });
    cvd.addTrade({ id: 's1', timestamp: day1, price: 50000, quantity: 25, notional: 1.25e6, side: 'buy', isBuyerMaker: false, dataQuality: 'verified_exchange_trade' });
    cvd.addTrade({ id: 's2', timestamp: day2, price: 50100, quantity: 10, notional: 5e5, side: 'buy', isBuyerMaker: false, dataQuality: 'verified_exchange_trade' });

    let bars = cvd.getBars();
    expect(bars.length).toBe(2);
    expect(bars[0].cvdClose).toBe(25);
    expect(bars[1].resetOccurred).toBe(true);
    expect(bars[1].cvdOpen).toBe(0);
    expect(bars[1].cvdClose).toBe(10);

    // Switch to No-Reset (continuous): both historical bars preserved and summed (+25 + +10 = +35)
    cvd.updateSettings({ resetMode: 'continuous' });
    bars = cvd.getBars();
    expect(bars.length).toBe(2);
    expect(bars[1].resetOccurred).toBe(false);
    expect(bars[1].cvdOpen).toBe(25);
    expect(bars[1].cvdClose).toBe(35);

    // Custom anchor right between day1 & day2 restarts at day2
    cvd.updateSettings({ resetMode: 'custom_anchor', customAnchorTimestampMs: day2 - 60_000 });
    bars = cvd.getBars();
    expect(bars[1].resetOccurred).toBe(true);
    expect(bars[1].cvdOpen).toBe(0);
    expect(bars[1].cvdClose).toBe(10);
  });

  it('4. Prevents duplicate accumulation, handles out-of-order late events, and preserves delta across timeframe switches', () => {
    const t0 = Date.UTC(2026, 11, 13, 14, 0, 0);

    const lateTrade: MarketTrade = { id: 'late', timestamp: t0 + 10_000, price: 50000, quantity: 10, notional: 5e5, side: 'buy', isBuyerMaker: false, dataQuality: 'verified_exchange_trade' };
    const laterTrade: MarketTrade = { id: 'later', timestamp: t0 + 180_000, price: 50010, quantity: 4, notional: 2e5, side: 'sell', isBuyerMaker: true, dataQuality: 'verified_exchange_trade' };

    // Out-of-order ingestion: 'later' arrives BEFORE 'late', plus duplicate attempt of 'later'
    expect(cvd.addTrade(laterTrade)).toBe(true);
    expect(cvd.addTrade(laterTrade)).toBe(false); // Duplicate prevented!
    expect(cvd.addTrade(lateTrade)).toBe(true);  // Late arrival re-sorts chronologically

    let bars1m = cvd.getBars();
    expect(bars1m.length).toBe(2);
    expect(bars1m[0].cvdClose).toBe(10);
    expect(bars1m[1].cvdOpen).toBe(10);
    expect(bars1m[1].cvdClose).toBe(6);

    // Switch timeframe from 1m -> 15m -> 1h: underlying total delta (+6) preserved identically without duplication
    cvd.setTimeframe('15m');
    const bars15m = cvd.getBars();
    expect(bars15m.length).toBe(1);
    expect(bars15m[0].delta).toBe(6);
    expect(bars15m[0].cvdClose).toBe(6);

    cvd.setTimeframe('1h');
    expect(cvd.getAnalyticsSummary().currentCvd).toBe(6);
  });

  it('5. Enforces classification priority, honest ESTIMATED labels, Unknown handling, and OANDA XAUUSD safeguards', () => {
    const tickEngine = new CvdEngine({
      ...DEFAULT_CVD_SETTINGS,
      enabled: true,
      preferredMethod: 'tick_rule',
      resetMode: 'continuous',
    });
    tickEngine.setInstrument('BTCUSDT', 'binance', '1m');

    const ts = Date.UTC(2026, 11, 13, 15, 0, 0);
    tickEngine.addTrade({ id: 't1', timestamp: ts, price: 50000, quantity: 5, notional: 2.5e5, side: 'unknown', dataQuality: 'estimated_aggressor' });
    tickEngine.addTrade({ id: 't2', timestamp: ts + 1000, price: 50010, quantity: 8, notional: 4e5, side: 'unknown', dataQuality: 'estimated_aggressor' }); // Tick up -> buy
    tickEngine.addTrade({ id: 't3', timestamp: ts + 2000, price: 50010, quantity: 2, notional: 1e5, side: 'unknown', dataQuality: 'estimated_aggressor' }); // Unchanged -> carry buy
    tickEngine.addTrade({ id: 't4', timestamp: ts + 3000, price: 49995, quantity: 3, notional: 1.5e5, side: 'unknown', dataQuality: 'estimated_aggressor' }); // Tick down -> sell

    const sum = tickEngine.getAnalyticsSummary();
    expect(sum.dataQualityLabel).toBe('ESTIMATED TICK RULE');
    expect(sum.totalBuyVolume).toBe(10);
    expect(sum.totalSellVolume).toBe(3);
    expect(sum.currentCvd).toBe(7);

    // OANDA XAUUSD blocks quote ticks & reports UNAVAILABLE by default
    const oandaCvd = new CvdEngine({ ...DEFAULT_CVD_SETTINGS, enabled: true });
    oandaCvd.setInstrument('XAUUSD', 'binance', '1m');
    expect(oandaCvd.getCapabilityInfo().dataQualityLabel).toBe('UNAVAILABLE');
    const rejected = oandaCvd.addTrade({
      id: 'oanda_q1',
      timestamp: ts,
      price: 2650.25,
      quantity: 100,
      notional: 265025,
      side: 'buy',
      symbol: 'XAUUSD',
      dataQuality: 'quote_tick_only',
    });
    expect(rejected).toBe(false);
    expect(oandaCvd.getBars().length).toBe(0);

    // Intrabar approximation only works when explicitly chosen and clearly labeled APPROXIMATED INTRABAR DELTA
    oandaCvd.updateSettings({ preferredMethod: 'intrabar_approximation' });
    oandaCvd.ingestIntrabarCandles([
      { time: Math.floor(ts / 1000), open: 2650, high: 2655, low: 2649, close: 2654, volume: 120 },
    ]);
    expect(oandaCvd.getCapabilityInfo().dataQualityLabel).toBe('APPROXIMATED INTRABAR DELTA');
    expect(oandaCvd.getBars().length).toBe(1);

    // COMEX GC labeled distinctly; NQ/MNQ isolated
    const gcCap = resolveCvdCapability('GC', 'comex', { hasGenuineExchangeTrades: true });
    expect(gcCap.providerLabel).toContain('COMEX Gold Futures CVD');
    expect(resolveCvdCapability('NQ', 'comex').contractMultiplier).toBe(20);
    expect(resolveCvdCapability('MNQ', 'comex').contractMultiplier).toBe(2);
  });

  it('6. Detects Non-Repainting Bullish & Bearish CVD Divergences cleanly', () => {
    const divCvd = new CvdEngine({
      ...DEFAULT_CVD_SETTINGS,
      enabled: true,
      resetMode: 'continuous',
      divergenceEnabled: true,
      swingLookback: 2,
      minPriceDiffPct: 0.01,
      minCvdDiff: 1,
      minDivergenceDurationBars: 2,
      maxDivergenceDurationBars: 30,
      requireConfirmation: true,
    });
    divCvd.setInstrument('BTCUSDT', 'binance', '1m');

    const t0 = Date.UTC(2026, 11, 13, 16, 0, 0);
    // Construct two confirmed swing lows:
    // Bar 2: Price Low = 100.0, CVD = -50
    // Bar 6: Price Lower Low = 96.0, CVD Higher Low = -20  (Confirmed at Bar 8)
    const seriesSpec = [
      { p: 105, b: 10, s: 20 },  // 0: cvd -10
      { p: 103, b: 5, s: 25 },   // 1: cvd -30
      { p: 100, b: 10, s: 30 },  // 2: Swing Low #1 (price=100, cvd=-50)
      { p: 104, b: 35, s: 5 },   // 3: bounce -> cvd -20
      { p: 106, b: 40, s: 5 },   // 4: peak -> cvd +15
      { p: 99, b: 5, s: 30 },    // 5: drop -> cvd -10
      { p: 96, b: 5, s: 15 },    // 6: Swing Low #2 LOWER price (96 < 100), HIGHER CVD (-20 > -50)
      { p: 99, b: 30, s: 5 },    // 7: bounce -> cvd +5
      { p: 102, b: 35, s: 5 },   // 8: confirms Swing Low #2 at index 6
    ];

    seriesSpec.forEach((row, idx) => {
      divCvd.recordClassifiedExecutionSplit({
        id: `bull_${idx}`,
        timestamp: t0 + idx * 60_000,
        price: row.p,
        buyVolume: row.b,
        sellVolume: row.s,
      });
    });

    const divs = divCvd.getDivergences();
    const bull = divs.find((d) => d.type === 'regular_bullish' && d.status === 'CONFIRMED');
    expect(bull).toBeDefined();
    expect(bull!.label).toBe('POTENTIAL BULLISH CVD DIVERGENCE');
    expect(bull!.price2).toBeLessThan(bull!.price1);
    expect(bull!.cvd2).toBeGreaterThan(bull!.cvd1);

    // Non-repainting check: adding subsequent extreme drop does NOT erase already-confirmed signal!
    divCvd.recordClassifiedExecutionSplit({
      id: 'after_crash',
      timestamp: t0 + 9 * 60_000,
      price: 92,
      buyVolume: 2,
      sellVolume: 90,
    });
    const divsAfter = divCvd.getDivergences();
    expect(divsAfter.some((d) => d.id === bull!.id && d.status === 'CONFIRMED')).toBe(true);

    // Regular Bearish Divergence test
    const bearCvd = new CvdEngine({
      ...DEFAULT_CVD_SETTINGS,
      enabled: true,
      resetMode: 'continuous',
      divergenceEnabled: true,
      swingLookback: 2,
      minPriceDiffPct: 0.01,
      minCvdDiff: 1,
      minDivergenceDurationBars: 2,
      maxDivergenceDurationBars: 30,
      requireConfirmation: true,
    });
    bearCvd.setInstrument('ETHUSDT', 'binance', '1m');

    const bearSpec = [
      { p: 200, b: 30, s: 5 },  // 0: cvd +25
      { p: 205, b: 35, s: 5 },  // 1: cvd +55
      { p: 210, b: 40, s: 5 },  // 2: Swing High #1 (p=210, cvd=+90)
      { p: 203, b: 5, s: 30 },  // 3: pullback -> cvd +65
      { p: 201, b: 5, s: 25 },  // 4: trough -> cvd +45
      { p: 208, b: 25, s: 10 }, // 5: rally -> cvd +60
      { p: 214, b: 15, s: 10 }, // 6: Swing High #2 HIGHER price (214 > 210), LOWER CVD (+65 < +90)
      { p: 209, b: 5, s: 30 },  // 7: cvd +40
      { p: 204, b: 5, s: 35 },  // 8: confirms Swing High #2
    ];
    bearSpec.forEach((row, idx) => {
      bearCvd.recordClassifiedExecutionSplit({
        id: `bear_${idx}`,
        timestamp: t0 + idx * 60_000,
        price: row.p,
        buyVolume: row.b,
        sellVolume: row.s,
      });
    });
    const bearDivs = bearCvd.getDivergences();
    const bear = bearDivs.find((d) => d.type === 'regular_bearish' && d.status === 'CONFIRMED');
    expect(bear).toBeDefined();
    expect(bear!.label).toBe('POTENTIAL BEARISH CVD DIVERGENCE');
  });

  it('7. Monotonic Redis Checkpoint Recovery & Multi-Instance Stale Snapshot Protection', async () => {
    const store = new CvdStateStore();
    const tBase = Date.UTC(2026, 11, 13, 18, 0, 0);

    cvd.recordClassifiedExecutionSplit({ id: 'm1', timestamp: tBase, price: 50000, buyVolume: 120, sellVolume: 40 });
    cvd.recordClassifiedExecutionSplit({ id: 'm2', timestamp: tBase + 60_000, price: 50050, buyVolume: 60, sellVolume: 20 });

    const snapNew = cvd.exportStateSnapshot()!;
    expect(snapNew.runningCvd).toBe(120);

    // Instance A saves new snapshot to Redis store
    const res1 = await store.saveStateMonotonic(snapNew);
    expect(res1.accepted).toBe(true);

    // Instance B tries to overwrite with an OLDER stale snapshot -> REJECTED!
    const staleSnap = {
      ...snapNew,
      latestEventTimestampMs: tBase,
      sequenceWatermark: 1,
      runningCvd: 80,
    };
    const resStale = await store.saveStateMonotonic(staleSnap);
    expect(resStale.accepted).toBe(false);
    expect(resStale.stored.runningCvd).toBe(120);

    // Instance C boots fresh (cold restart), recovers snapshot from Redis store, ignores stale remote, and continues cleanly!
    const instanceC = new CvdEngine({ ...DEFAULT_CVD_SETTINGS, enabled: true, resetMode: 'continuous' });
    instanceC.setInstrument('BTCUSDT', 'binance', '1m');
    const recoveredFromRedis = await store.getState('binance', 'BTCUSDT', 'continuous');
    expect(instanceC.reconcileRemoteSnapshot(recoveredFromRedis)).toBe(true);

    // Subsequent live trade on Instance C accumulates ON TOP OF recovered baseline (+120 + +30 = +150) without duplicating m2!
    expect(
      instanceC.addTrade({
        id: 'm2', // same tail ID as recovered -> deduplicated!
        timestamp: tBase + 60_000,
        price: 50050,
        quantity: 60,
        notional: 3e6,
        side: 'buy',
        isBuyerMaker: false,
        dataQuality: 'verified_exchange_trade',
      })
    ).toBe(false);

    expect(
      instanceC.addTrade({
        id: 'm3',
        timestamp: tBase + 120_000,
        price: 50080,
        quantity: 30,
        notional: 1.5e6,
        side: 'buy',
        isBuyerMaker: false,
        dataQuality: 'verified_exchange_trade',
      })
    ).toBe(true);

    expect(instanceC.getBars()[0].cvdClose).toBe(150);
  });

  it('8. Exposes CVD Analytics & Honest Relationship Guidance to JARVIS AI Engine', () => {
    const t0 = Date.UTC(2026, 11, 13, 19, 0, 0);
    // Price rises while CVD falls -> Divergent / Possible absorption
    cvd.recordClassifiedExecutionSplit({ id: 'ai1', timestamp: t0, price: 50000, buyVolume: 20, sellVolume: 50 });
    cvd.recordClassifiedExecutionSplit({ id: 'ai2', timestamp: t0 + 60_000, price: 50050, buyVolume: 25, sellVolume: 65 });
    cvd.recordClassifiedExecutionSplit({ id: 'ai3', timestamp: t0 + 120_000, price: 50120, buyVolume: 30, sellVolume: 80 });

    const registry = new AIToolRegistry();
    registry.setContext({
      orderBook: new OrderBookManager(0.01),
      cvdEngine: cvd,
    });
    const candles = [
      { time: Math.floor(t0 / 1000), open: 49990, high: 50010, low: 49980, close: 50000, volume: 70 },
      { time: Math.floor(t0 / 1000) + 60, open: 50000, high: 50060, low: 49995, close: 50050, volume: 90 },
      { time: Math.floor(t0 / 1000) + 120, open: 50050, high: 50130, low: 50045, close: 50120, volume: 110 },
    ];
    const snapshot = registry.generateSnapshot('BTCUSDT', '1m', candles, 50120);
    expect(snapshot.cvd).toBeDefined();
    expect(snapshot.cvd!.sessionCvd).toBe(-120);
    expect(snapshot.cvd!.relationship.state).toBe('PRICE_RISING_CVD_FALLING');
    expect(snapshot.cvd!.isEstimated).toBe(false);

    const intel = new MarketIntelligenceEngine();
    const prompt = intel.buildSystemPrompt(snapshot);
    expect(prompt).toContain('Standalone CVD');
    expect(prompt).toContain('Price rising + CVD falling');
    expect(prompt).toContain('never trade from CVD alone');
  });

  it('9. Historical Taker-Buy Candle Backfill & Directional HIGH/LOW Outlook', () => {
    const t0Sec = Math.floor(Date.UTC(2026, 11, 13, 20, 0, 0) / 1000);
    // Sync verified Binance candles with taker buyVolume -> should populate historical CVD across full range
    cvd.syncCandles([
      { time: t0Sec, open: 50000, high: 50040, low: 49990, close: 50030, volume: 100, buyVolume: 75 }, // +50 delta
      { time: t0Sec + 60, open: 50030, high: 50090, low: 50020, close: 50080, volume: 120, buyVolume: 90 }, // +60 delta
      { time: t0Sec + 120, open: 50080, high: 50150, low: 50070, close: 50140, volume: 150, buyVolume: 120 }, // +90 delta
    ]);

    const bars = cvd.getBars();
    expect(bars.length).toBe(3);
    expect(bars[0].delta).toBe(50);
    expect(bars[1].delta).toBe(60);
    expect(bars[2].delta).toBe(90);
    expect(bars[2].cvdClose).toBe(200);

    const highOutlook = cvd.getDirectionalOutlook();
    expect(highOutlook.bias).toBe('LIKELY_HIGH');
    expect(highOutlook.headline).toContain('HIGH');
    expect(highOutlook.reason.length).toBeGreaterThan(10);

    // Bearish reversal / heavy sell pressure flips outlook LOW
    cvd.syncCandles([
      { time: t0Sec, open: 50000, high: 50040, low: 49990, close: 50030, volume: 100, buyVolume: 75 },
      { time: t0Sec + 60, open: 50030, high: 50050, low: 49980, close: 49990, volume: 200, buyVolume: 40 }, // -120 delta
      { time: t0Sec + 120, open: 49990, high: 50000, low: 49900, close: 49910, volume: 240, buyVolume: 30 }, // -180 delta
    ]);
    const lowOutlook = cvd.getDirectionalOutlook();
    expect(lowOutlook.bias).toBe('LIKELY_LOW');
    expect(lowOutlook.headline).toContain('LOW');

    // XAUUSD OANDA must remain UNAVAILABLE even if candles are synced without verified exchange buyVolume
    cvd.setInstrument('XAUUSD', 'binance', '1m');
    cvd.syncCandles([
      { time: t0Sec, open: 2650, high: 2655, low: 2648, close: 2654, volume: 500 },
    ]);
    expect(cvd.getBars().length).toBe(0);
    expect(cvd.getDirectionalOutlook().bias).toBe('NEUTRAL');
  });
});
