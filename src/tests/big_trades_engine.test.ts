/**
 * Comprehensive Institutional Big Trades Engine Acceptance Test Suite (Phase 12)
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { BigTradesEngine } from '../services/bigTrades/BigTradesEngine';
import { AutoThresholdEngine } from '../services/bigTrades/AutoThresholdEngine';
import { resolveDataSourceCapability } from '../services/bigTrades/DataSourceCapabilities';
import { AIToolRegistry } from '../services/ai/AIToolRegistry';
import { MarketIntelligenceEngine } from '../services/ai/MarketIntelligenceEngine';
import { OrderBookManager } from '../services/orderbook/OrderBookManager';
import { DEFAULT_BIG_TRADES_SETTINGS } from '../types/bigTrades';
import { migrateLegacyTerminalPreferences } from '../types/settings';
import { MarketTrade } from '../types/market';

describe('Institutional Big Trades Engine (Phases 1-12)', () => {
  let engine: BigTradesEngine;

  beforeEach(() => {
    engine = new BigTradesEngine({
      ...DEFAULT_BIG_TRADES_SETTINGS,
      enabled: true,
    });
    engine.setInstrument('BTCUSDT', 'binance', '1m', 0.01);
  });

  it('1. Enforces AUTO FILTER — MEDIUM INTENSITY as default and migrates legacy bubble prefs cleanly', () => {
    expect(DEFAULT_BIG_TRADES_SETTINGS.filterMode).toBe('auto');
    expect(DEFAULT_BIG_TRADES_SETTINGS.intensity).toBe('medium');

    const migrated = migrateLegacyTerminalPreferences({
      symbol: 'BTCUSDT',
      exchange: 'binance',
      showBubbles: true,
      bubbles: {
        enabled: true,
        opacity: 0.72,
        bubbleScale: 1.3,
        minRadiusPx: 6,
        maxRadiusPx: 30,
        showBuyBubbles: true,
        showSellBubbles: false,
        aggregationIntervalMs: 350,
      },
    });

    expect((migrated as any).showBubbles).toBeUndefined();
    expect((migrated as any).bubbles).toBeUndefined();
    expect(migrated.bigTrades.filterMode).toBe('auto');
    expect(migrated.bigTrades.intensity).toBe('medium');
    expect(migrated.bigTrades.opacity).toBe(0.72);
    expect(migrated.bigTrades.bubbleScale).toBe(1.3);
    expect(migrated.bigTrades.showSellTrades).toBe(false);
    expect(migrated.bigTrades.cumulativeWindowMs).toBe(350);
  });

  it('2. Separate Trades mode preserves full execution metadata and deduplicates identical sequence/execution IDs', () => {
    engine.updateSettings({
      ...DEFAULT_BIG_TRADES_SETTINGS,
      enabled: true,
      calculationMode: 'separate',
      filterMode: 'manual',
      manualMinVolume: 0.5,
    });

    const t1: MarketTrade = {
      id: 'ex_1001',
      executionId: 'ex_1001',
      sequenceId: 50001,
      timestamp: 1700000000100,
      price: 90000,
      quantity: 1.25,
      notional: 112500,
      side: 'buy',
      isBuyerMaker: false,
      exchange: 'binance',
      symbol: 'BTCUSDT',
      tradeCondition: 'REGULAR',
      dataQuality: 'verified_exchange_trade',
      aggressorMethod: 'exchange_flag',
    };

    const first = engine.addTrade(t1);
    const dup = engine.addTrade({ ...t1 }); // Duplicate exact execution/sequence ID

    expect(first).not.toBeNull();
    expect(dup).toBeNull();
    expect(first!.mode).toBe('Individual');
    expect(first!.markerShape).toBe('filled_circle');
    expect(first!.executionIds).toEqual(['ex_1001']);
    expect(first!.tradeCondition).toBe('REGULAR');

    const visible = engine.getVisibleEvents(1700000000000, 1700000001000);
    expect(visible.length).toBe(1);
    expect(visible[0].quantity).toBe(1.25);
  });

  it('3. Cumulative mode aggregates compatible executions at same price/side within window without combining unrelated trades', () => {
    engine.updateSettings({
      ...DEFAULT_BIG_TRADES_SETTINGS,
      enabled: true,
      calculationMode: 'cumulative',
      cumulativeWindowMs: 400,
      cumulativePriceToleranceTicks: 0,
      filterMode: 'manual',
      manualMinVolume: 1.0,
    });

    const baseTs = 1700000100000;
    // Two compatible aggressive buys at same price 150ms apart -> merged into 1 cumulative event
    engine.addTrade({
      id: 'c1',
      timestamp: baseTs,
      price: 90100,
      quantity: 0.8,
      notional: 72080,
      side: 'buy',
      isBuyerMaker: false,
      dataQuality: 'verified_exchange_trade',
    });
    engine.addTrade({
      id: 'c2',
      timestamp: baseTs + 150,
      price: 90100,
      quantity: 0.9,
      notional: 81090,
      side: 'buy',
      isBuyerMaker: false,
      dataQuality: 'verified_exchange_trade',
    });

    // Opposing sell within window at same price -> MUST NOT combine with buys!
    engine.addTrade({
      id: 'c3',
      timestamp: baseTs + 220,
      price: 90100,
      quantity: 1.5,
      notional: 135150,
      side: 'sell',
      isBuyerMaker: true,
      dataQuality: 'verified_exchange_trade',
    });

    // Later buy outside 400ms window -> separate event
    engine.addTrade({
      id: 'c4',
      timestamp: baseTs + 1200,
      price: 90100,
      quantity: 1.1,
      notional: 99110,
      side: 'buy',
      isBuyerMaker: false,
      dataQuality: 'verified_exchange_trade',
    });

    const events = engine.getVisibleEvents(baseTs - 1000, baseTs + 5000);
    expect(events.length).toBe(3);

    expect(events[0].side).toBe('buy');
    expect(events[0].quantity).toBeCloseTo(1.7, 6);
    expect(events[0].executionCount).toBe(2);
    expect(events[0].markerShape).toBe('circle');
    expect(events[0].executionIds).toEqual(['c1', 'c2']);

    expect(events[1].side).toBe('sell');
    expect(events[1].quantity).toBe(1.5);
    expect(events[1].executionCount).toBe(1);
    expect(events[1].markerShape).toBe('filled_circle');

    expect(events[2].side).toBe('buy');
    expect(events[2].quantity).toBe(1.1);
  });

  it('4. Honest Aggressor Classification: handles exchange flags, ESTIMATED quote rule, and UNKNOWN without guessing', () => {
    engine.updateSettings({
      ...DEFAULT_BIG_TRADES_SETTINGS,
      enabled: true,
      calculationMode: 'separate',
      filterMode: 'manual',
      manualMinVolume: 0.5,
    });

    // Quote-inferred when side unknown & bid/ask supplied
    const quoteInferred = engine.addTrade({
      id: 'q_inferred',
      timestamp: 1700000200000,
      price: 90010,
      quantity: 2.0,
      notional: 180020,
      side: 'unknown',
      bidAtTrade: 90005,
      askAtTrade: 90010,
      dataQuality: 'estimated_aggressor',
    });
    expect(quoteInferred!.side).toBe('buy');
    expect(quoteInferred!.aggressorMethod).toBe('ESTIMATED_QUOTE_RULE');

    // Truly unknown (no side flag, no quote available) -> stays unknown, unavailable fields are null (never 0)
    const unknownTrade = engine.addTrade({
      id: 'truly_unknown',
      timestamp: 1700000201000,
      price: 90007,
      quantity: 2.0,
      notional: 180014,
      side: 'unknown',
      isHistorical: true,
      dataQuality: 'verified_exchange_trade',
    });
    expect(unknownTrade!.side).toBe('unknown');
    expect(unknownTrade!.aggressorMethod).toBe('UNKNOWN');
    expect(unknownTrade!.nearbyBid).toBeNull();
    expect(unknownTrade!.nearbyAsk).toBeNull();
  });

  it('5. Auto Threshold Engine adapts by statistical execution distribution with monotonic Low < Medium < Strong', () => {
    const auto = new AutoThresholdEngine();
    // Feed 100 realistic executions (mostly small 0.01-0.25 BTC, tail up to 4.5 BTC)
    for (let i = 0; i < 100; i++) {
      const qty = i < 85 ? 0.05 + (i % 10) * 0.02 : i < 96 ? 1.2 + (i - 85) * 0.15 : 4.2;
      auto.recordIndividualExecution('BTCUSDT', 'Binance BTCUSDT', qty, 90000 + (i % 5), 1700000300000 + i * 250, 0.75);
    }
    auto.forceRecalculate('BTCUSDT', 'Binance BTCUSDT', 0.75);

    const low = auto.getThreshold('BTCUSDT', 'Binance BTCUSDT', 'separate', 'low', 0.75);
    const med = auto.getThreshold('BTCUSDT', 'Binance BTCUSDT', 'separate', 'medium', 0.75);
    const strong = auto.getThreshold('BTCUSDT', 'Binance BTCUSDT', 'separate', 'strong', 0.75);

    expect(low).toBeLessThan(med);
    expect(med).toBeLessThan(strong);
    expect(low).toBeGreaterThan(0.15);

    const diag = auto.getDiagnostics('BTCUSDT', 'Binance BTCUSDT', 'auto', 'separate', 'medium', 'BTC', 0.75, 5);
    expect(diag.sampleInsufficient).toBe(false);
    expect(diag.sampleSize).toBe(100);
    expect(diag.calculatedMinimum).toBe(med);

    // Insufficient sample notice when fewer than 12 samples exist
    const freshDiag = auto.getDiagnostics('ETHUSDT', 'Binance ETHUSDT', 'auto', 'separate', 'medium', 'ETH', 1.5, 5);
    expect(freshDiag.sampleInsufficient).toBe(true);
    expect(freshDiag.fallbackUsed).toBe(true);
    expect(freshDiag.calculatedMinimum).toBe(1.5);
  });

  it('6. Manual min/max (0 = unlimited) & separate buy/sell minimums filter precisely', () => {
    engine.updateSettings({
      ...DEFAULT_BIG_TRADES_SETTINGS,
      enabled: true,
      calculationMode: 'separate',
      filterMode: 'manual',
      manualMinVolume: 2,
      manualMaxVolume: 10,
      manualSeparateBuySell: true,
      manualMinBuyVolume: 3,
      manualMinSellVolume: 1.5,
    });

    const ts = 1700000400000;
    engine.addTrade({ id: 'b1', timestamp: ts, price: 90000, quantity: 2.2, notional: 198000, side: 'buy', isBuyerMaker: false, dataQuality: 'verified_exchange_trade' });
    engine.addTrade({ id: 'b2', timestamp: ts + 100, price: 90000, quantity: 4.5, notional: 405000, side: 'buy', isBuyerMaker: false, dataQuality: 'verified_exchange_trade' });
    engine.addTrade({ id: 'b3', timestamp: ts + 200, price: 90000, quantity: 14.0, notional: 1260000, side: 'buy', isBuyerMaker: false, dataQuality: 'verified_exchange_trade' }); // > max 10
    engine.addTrade({ id: 's1', timestamp: ts + 300, price: 90000, quantity: 1.8, notional: 162000, side: 'sell', isBuyerMaker: true, dataQuality: 'verified_exchange_trade' }); // >= 1.5 sell min

    const filtered = engine.getVisibleEvents(ts - 1000, ts + 5000);
    expect(filtered.map((e) => e.executionIds[0])).toEqual(['b2', 's1']);

    // Max = 0 means unlimited
    engine.updateSettings({
      ...engine.getActiveSettings(),
      manualMaxVolume: 0,
      perInstrument: {},
    });
    const unlimited = engine.getVisibleEvents(ts - 1000, ts + 5000);
    expect(unlimited.map((e) => e.executionIds[0])).toEqual(['b2', 'b3', 's1']);
  });

  it('7. Multi-timeframe preservation: original trade quantity & timestamp never change across 1m -> 15m -> 1h -> 1d', () => {
    engine.updateSettings({
      ...DEFAULT_BIG_TRADES_SETTINGS,
      enabled: true,
      calculationMode: 'separate',
      filterMode: 'manual',
      manualMinVolume: 100,
    });

    const ts = Date.UTC(2026, 11, 13, 10, 2, 15);
    engine.addTrade({
      id: 'tf_invariance',
      timestamp: ts,
      price: 90000,
      quantity: 500,
      notional: 45000000,
      side: 'buy',
      isBuyerMaker: false,
      dataQuality: 'verified_exchange_trade',
    });

    for (const tf of ['1m', '5m', '15m', '1h', '4h', '1d'] as const) {
      engine.setTimeframe(tf);
      const events = engine.getVisibleEvents(ts - 1000, ts + 1000);
      expect(events.length).toBe(1);
      expect(events[0].quantity).toBe(500);
      expect(events[0].timestamp).toBe(ts);
    }
  });

  it('8. Zoom-aware Volume Dots aggregate small fills independently of Big Trade threshold', () => {
    engine.updateSettings({
      ...DEFAULT_BIG_TRADES_SETTINGS,
      enabled: true,
      filterMode: 'manual',
      manualMinVolume: 50, // Huge Big Trade threshold
      volumeDotsEnabled: true,
      volumeDotsMinIndividualTradeSize: 0.1,
      volumeDotsMinAggregateVolume: 2.0,
    });

    const bucketBase = 1700000500000;
    // 10 small trades (0.3 BTC each) at same price bucket -> none is >= 50 BTC Big Trade,
    // but Volume Dot aggregates 3.0 BTC >= 2.0 BTC min dot volume!
    for (let i = 0; i < 10; i++) {
      engine.addTrade({
        id: `small_${i}`,
        timestamp: bucketBase + i * 500,
        price: 90000,
        quantity: 0.3,
        notional: 27000,
        side: i < 7 ? 'buy' : 'sell',
        isBuyerMaker: i >= 7,
        dataQuality: 'verified_exchange_trade',
      });
    }

    expect(engine.getVisibleEvents(bucketBase - 1000, bucketBase + 20000).length).toBe(0);

    const dots = engine.getVolumeDotBuckets(bucketBase - 1000, bucketBase + 20000, 60_000, 1.0);
    expect(dots.length).toBe(1);
    expect(dots[0].totalQty).toBeCloseTo(3.0, 6);
    expect(dots[0].buyQty).toBeCloseTo(2.1, 6);
    expect(dots[0].sellQty).toBeCloseTo(0.9, 6);
    expect(dots[0].dominantSide).toBe('buy');
    expect(dots[0].tradeCount).toBe(10);
  });

  it('9. Phase 9 Honesty: XAUUSD OANDA marks UNAVAILABLE & blocks quote ticks; GC COMEX labeled separately; NQ/MNQ isolated; MBO strictly gated', () => {
    // OANDA XAUUSD must report UNAVAILABLE and reject quote ticks
    const xauEngine = new BigTradesEngine({ ...DEFAULT_BIG_TRADES_SETTINGS, enabled: true, filterMode: 'manual', manualMinVolume: 0.1 });
    xauEngine.setInstrument('XAUUSD', 'binance', '1m', 0.01);
    const xauCap = xauEngine.getCapabilityInfo();
    expect(xauCap.status).toBe('UNAVAILABLE');
    expect(xauCap.supportsBigTrades).toBe(false);
    expect(xauCap.supportsMbo).toBe(false);

    const fakeXauTick = xauEngine.addTrade({
      id: 'xau_quote',
      timestamp: Date.now(),
      price: 2650.5,
      quantity: 10,
      notional: 26505,
      side: 'buy',
      symbol: 'XAUUSD',
      dataQuality: 'quote_tick_only',
    });
    expect(fakeXauTick).toBeNull();
    expect(xauEngine.getVisibleEvents(0, Date.now() + 10000).length).toBe(0);

    // COMEX GC Gold Futures is explicitly labeled COMEX Gold Futures Activity & accepts verified futures tape
    const gcEngine = new BigTradesEngine({ ...DEFAULT_BIG_TRADES_SETTINGS, enabled: true, filterMode: 'manual', manualMinVolume: 2 });
    gcEngine.setInstrument('GC', 'comex', '1m', 0.1);
    const gcCap = gcEngine.getCapabilityInfo();
    expect(gcCap.providerLabel).toContain('COMEX Gold Futures');
    expect(gcCap.supportsBigTrades).toBe(true);
    expect(gcCap.supportsMbo).toBe(false);

    const gcReal = gcEngine.addTrade({
      id: 'gc_real_1',
      timestamp: Date.now(),
      price: 2680.2,
      quantity: 12,
      notional: 32162.4,
      side: 'buy',
      isBuyerMaker: false,
      exchange: 'comex',
      symbol: 'GC',
      dataQuality: 'verified_exchange_trade',
    });
    expect(gcReal).not.toBeNull();
    expect(gcReal!.instrument).toBe('GC');

    // Offline synthetic COMEX fallback rejected
    const gcFakeFallback = gcEngine.addTrade({
      id: 'cme_trade_offline',
      timestamp: Date.now(),
      price: 2680.0,
      quantity: 5,
      notional: 13400,
      side: 'sell',
      exchange: 'comex',
      symbol: 'GC',
      dataQuality: 'unavailable',
    });
    expect(gcFakeFallback).toBeNull();

    // Cross-provider isolation: Bybit trade rejected while Binance active
    const crossProvider = engine.addTrade({
      id: 'bybit_cross',
      timestamp: Date.now(),
      price: 90000,
      quantity: 5,
      notional: 450000,
      side: 'buy',
      exchange: 'bybit',
      symbol: 'BTCUSDT',
      dataQuality: 'verified_exchange_trade',
    });
    expect(crossProvider).toBeNull();

    // NQ vs MNQ vs QQQ multipliers & separation
    const nqCap = resolveDataSourceCapability('NQ', 'comex');
    const mnqCap = resolveDataSourceCapability('MNQ', 'comex');
    const qqqCap = resolveDataSourceCapability('QQQ', 'binance');
    expect(nqCap.contractMultiplier).toBe(20);
    expect(mnqCap.contractMultiplier).toBe(2);
    expect(qqqCap.unitLabel).toBe('shares');
  });

  it('10. MBO mode creates square/diamond ONLY when genuine MBO order-level events are provided', () => {
    engine.updateSettings({
      ...DEFAULT_BIG_TRADES_SETTINGS,
      enabled: true,
      calculationMode: 'mbo',
      filterMode: 'manual',
      manualMinVolume: 1,
    });

    const passiveMbo = engine.addTrade({
      id: 'mbo_p1',
      timestamp: 1700000600000,
      price: 90200,
      quantity: 5,
      notional: 451000,
      side: 'buy',
      isBuyerMaker: false,
      isMbo: true,
      mboOrderId: 'ORD_991',
      mboAction: 'resting',
      dataQuality: 'mbo_order_level',
    });
    const aggressiveMbo = engine.addTrade({
      id: 'mbo_a1',
      timestamp: 1700000601000,
      price: 90210,
      quantity: 6,
      notional: 541260,
      side: 'sell',
      isBuyerMaker: true,
      isMbo: true,
      mboOrderId: 'ORD_992',
      mboAction: 'aggressive',
      dataQuality: 'mbo_order_level',
    });

    expect(passiveMbo!.markerShape).toBe('square');
    expect(passiveMbo!.mboOrderId).toBe('ORD_991');
    expect(aggressiveMbo!.markerShape).toBe('diamond');

    // Ordinary trade MUST NOT infer square/diamond even if huge!
    engine.setInstrument('ETHUSDT', 'binance', '1m', 0.01);
    const hugeOrdinary = engine.addTrade({
      id: 'ord_huge',
      timestamp: 1700000602000,
      price: 3200,
      quantity: 500,
      notional: 1600000,
      side: 'buy',
      isBuyerMaker: false,
      dataQuality: 'verified_exchange_trade',
    });
    expect(hugeOrdinary!.markerShape).toBe('filled_circle');
    expect(engine.getCapabilityInfo().supportsMbo).toBe(false);
  });

  it('11. Log & Sqrt bubble scaling, horizontal zones (Biggest Only), and AI integration with follow-through reaction', () => {
    engine.updateSettings({
      ...DEFAULT_BIG_TRADES_SETTINGS,
      enabled: true,
      calculationMode: 'separate',
      filterMode: 'manual',
      manualMinVolume: 2,
      scalingMode: 'log',
      zonesEnabled: true,
      zonesBiggestOnly: true,
    });

    const t0 = 1700000700000;
    engine.ingestHistoricalTrades([
      {
        id: 'h1',
        timestamp: t0,
        price: 90000,
        quantity: 4,
        notional: 360000,
        side: 'buy',
        isBuyerMaker: false,
        dataQuality: 'verified_exchange_trade',
      },
      {
        id: 'h2',
        timestamp: t0 + 60_000,
        price: 90500,
        quantity: 25,
        notional: 22625000,
        side: 'buy',
        isBuyerMaker: false,
        dataQuality: 'verified_exchange_trade',
      },
    ]);

    const visible = engine.getVisibleEvents(t0 - 1000, t0 + 200_000);
    expect(visible.length).toBe(2);
    expect(visible[0].isHistorical).toBe(true);

    const rSmall = engine.calculateBubbleRadiusPx(4, visible);
    const rBig = engine.calculateBubbleRadiusPx(25, visible);
    expect(rBig).toBeGreaterThan(rSmall);

    const zones = engine.getHorizontalZones(visible);
    expect(zones.length).toBe(1); // zonesBiggestOnly = true
    expect(zones[0].quantity).toBe(25);
    expect(zones[0].isBiggest).toBe(true);

    // Phase 11 AI Integration test: large buy followed by price drop -> POTENTIAL_ABSORPTION (never blindly bullish!)
    const candles = [
      { time: Math.floor(t0 / 1000) - 60, open: 89900, high: 90100, low: 89800, close: 90000, volume: 100 },
      { time: Math.floor(t0 / 1000), open: 90000, high: 90550, low: 89950, close: 90450, volume: 220 },
      { time: Math.floor(t0 / 1000) + 60, open: 90450, high: 90520, low: 89700, close: 89750, volume: 280 },
    ];
    const registry = new AIToolRegistry();
    registry.setContext({
      orderBook: new OrderBookManager(0.01),
      bigTradesEngine: engine,
    });
    const snapshot = registry.generateSnapshot('BTCUSDT', '1m', candles, 89750);
    expect(snapshot.bigTrades).toBeDefined();
    expect(snapshot.bigTrades!.recentSignificantBuys.length).toBe(2);
    expect(snapshot.bigTrades!.potentialAbsorptions.length).toBeGreaterThan(0);

    const intel = new MarketIntelligenceEngine();
    const prompt = intel.buildSystemPrompt(snapshot);
    expect(prompt).toContain('Big Trades');
    expect(prompt).toContain('POTENTIAL_ABSORPTION');
    expect(prompt).toContain('potential absorption');
  });
});
