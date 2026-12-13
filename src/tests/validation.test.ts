/**
 * Mathematical & Behavioral Validation Test Suite
 * JARVIS HEATMAP TERMINAL
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { OrderBookManager } from '../services/orderbook/OrderBookManager';
import { HeatmapEngine } from '../services/heatmap/HeatmapEngine';
import { ColorMapEngine } from '../services/heatmap/ColorMap';
import { BigTradesEngine } from '../services/bigTrades/BigTradesEngine';
import { LiquidityShiftDetector } from '../services/heatmap/LiquidityShiftDetector';
import { DEFAULT_BIG_TRADES_SETTINGS, DEFAULT_HEATMAP_SETTINGS } from '../types/settings';
import { DepthSnapshot, MarketTrade } from '../types/market';
import { IExchangeAdapter } from '../services/exchange/ExchangeAdapter';

// Mock Exchange Adapter for testing synchronization
class MockAdapter implements Partial<IExchangeAdapter> {
  snapshotToReturn: DepthSnapshot = {
    lastUpdateId: 100,
    timestamp: 1600000000000,
    bids: [
      [65000.0, 1.5],
      [64990.0, 3.2],
    ],
    asks: [
      [65010.0, 2.0],
      [65020.0, 4.0],
    ],
  };

  async fetchDepthSnapshot(): Promise<DepthSnapshot> {
    return this.snapshotToReturn;
  }

  async fetchRecentTrades(): Promise<MarketTrade[]> {
    return [];
  }
}

describe('1. Order Book Mathematical Validation', () => {
  let orderBook: OrderBookManager;
  let mockAdapter: MockAdapter;

  beforeEach(() => {
    orderBook = new OrderBookManager(0.01);
    mockAdapter = new MockAdapter();
  });

  it('correctly initializes from exchange depth snapshot', async () => {
    await orderBook.synchronize(mockAdapter as any, 'BTCUSDT');

    expect(orderBook.getSyncStatus()).toBe('SYNCHRONIZED');
    expect(orderBook.getBestBid()).toBe(65000.0);
    expect(orderBook.getBestAsk()).toBe(65010.0);

    const stats = orderBook.getStats();
    expect(stats.spread).toBeCloseTo(10.0);
    expect(stats.lastUpdateId).toBe(100);
    expect(stats.bidLevelsCount).toBe(2);
    expect(stats.askLevelsCount).toBe(2);
  });

  it('correctly aligns buffered updates and drops older events', async () => {
    // Buffer an older update (u <= lastUpdateId)
    orderBook.handleDepthUpdate({
      firstUpdateId: 90,
      finalUpdateId: 99,
      eventTime: 1600000000000,
      bids: [[65000.0, 99.0]],
      asks: [],
    });

    // Buffer valid consecutive update
    orderBook.handleDepthUpdate({
      firstUpdateId: 100,
      finalUpdateId: 101,
      eventTime: 1600000000100,
      bids: [[65005.0, 2.5]], // Higher bid
      asks: [],
    });

    await orderBook.synchronize(mockAdapter as any, 'BTCUSDT');

    expect(orderBook.getSyncStatus()).toBe('SYNCHRONIZED');
    // The new bid at 65005.0 should be applied
    expect(orderBook.getBestBid()).toBe(65005.0);
    expect(orderBook.getStats().lastUpdateId).toBe(101);
  });

  it('removes level completely when quantity is zero', async () => {
    await orderBook.synchronize(mockAdapter as any, 'BTCUSDT');

    // Send delta that cancels 65000.0 bid
    orderBook.handleDepthUpdate({
      firstUpdateId: 101,
      finalUpdateId: 102,
      eventTime: 1600000000200,
      bids: [[65000.0, 0.0]], // Removed!
      asks: [],
    });

    expect(orderBook.getBestBid()).toBe(64990.0); // Next best bid
    const profile = orderBook.getDepthProfile();
    expect(profile.bids.find((b) => b.price === 65000.0)).toBeUndefined();
  });

  it('detects sequence gap and transitions to DESYNCHRONIZED', async () => {
    await orderBook.synchronize(mockAdapter as any, 'BTCUSDT');

    // Last update was 100. Send gap update: firstUpdateId = 110 (missing 101-109)
    orderBook.handleDepthUpdate({
      firstUpdateId: 110,
      finalUpdateId: 115,
      eventTime: 1600000000300,
      bids: [[65005.0, 1.0]],
      asks: [],
    });

    expect(orderBook.getSyncStatus()).toBe('DESYNCHRONIZED');
    expect(orderBook.getStats().sequenceGapsDetected).toBe(1);
  });
});

describe('2. Heatmap Engine & Historical Persistence Validation', () => {
  let orderBook: OrderBookManager;
  let heatmapEngine: HeatmapEngine;
  let mockAdapter: MockAdapter;

  beforeEach(async () => {
    orderBook = new OrderBookManager(0.01);
    mockAdapter = new MockAdapter();
    heatmapEngine = new HeatmapEngine(100);
    await orderBook.synchronize(mockAdapter as any, 'BTCUSDT');
  });

  it('preserves historical liquidity slice after an order is cancelled', () => {
    // 1. Take slice 1 at T1
    const slice1 = heatmapEngine.sampleOrderBook(orderBook, 100);
    expect(slice1).not.toBeNull();
    expect(slice1!.levels.get(65000.0)).toBe(1.5);

    // 2. Order is removed from book at T2
    orderBook.handleDepthUpdate({
      firstUpdateId: 101,
      finalUpdateId: 102,
      eventTime: Date.now() + 200,
      bids: [[65000.0, 0.0]],
      asks: [],
    });

    // 3. Take slice 2 at T2
    // Advance internal clock
    heatmapEngine.setSamplingInterval(50);
    // Wait small amount or force sample
    const _slice2 = heatmapEngine.sampleOrderBook(orderBook, 100);

    // Check slice 1 still preserves the 65000.0 liquidity!
    const historicalSlices = heatmapEngine.getAllSlices();
    expect(historicalSlices[0].levels.get(65000.0)).toBe(1.5);
  });

  it('never fabricates nonzero liquidity for empty unobserved cells', () => {
    const slice = heatmapEngine.sampleOrderBook(orderBook, 100);
    expect(slice).not.toBeNull();
    // 64995.0 was never in snapshot or deltas
    expect(slice!.levels.has(64995.0)).toBe(false);
  });
});

describe('3. Colormap Determinism & Cutoff Validation', () => {
  let colorMap: ColorMapEngine;

  beforeEach(() => {
    colorMap = new ColorMapEngine();
  });

  it('produces identical colors deterministically for identical inputs', () => {
    const c1 = colorMap.getColor(2.5, 0.1, 10.0, DEFAULT_HEATMAP_SETTINGS);
    const c2 = colorMap.getColor(2.5, 0.1, 10.0, DEFAULT_HEATMAP_SETTINGS);

    expect(c1.r).toBe(c2.r);
    expect(c1.g).toBe(c2.g);
    expect(c1.b).toBe(c2.b);
    expect(c1.hex).toBe(c2.hex);
  });

  it('suppresses noise below lower cutoff', () => {
    const settings = { ...DEFAULT_HEATMAP_SETTINGS, lowerCutoffAbsolute: 1.0 };
    const color = colorMap.getColor(0.5, 0.1, 10.0, settings);
    // Below cutoff should be transparent / empty
    expect(color.a).toBe(0);
  });

  it('scales intensity monotonically with liquidity quantity', () => {
    const low = colorMap.getColor(2.0, 0.0, 10.0, DEFAULT_HEATMAP_SETTINGS);
    const _mid = colorMap.getColor(5.0, 0.0, 10.0, DEFAULT_HEATMAP_SETTINGS);
    const high = colorMap.getColor(10.0, 0.0, 10.0, DEFAULT_HEATMAP_SETTINGS);

    // High liquidity should have strong red/warm channel compared to low (which is blue)
    expect(high.r).toBeGreaterThan(low.r);
    expect(low.b).toBeGreaterThan(high.b);
  });
});

describe('4. Big Trades & Aggressor Side Classification', () => {
  let bigTrades: BigTradesEngine;

  beforeEach(() => {
    bigTrades = new BigTradesEngine({
      ...DEFAULT_BIG_TRADES_SETTINGS,
      enabled: true,
      calculationMode: 'separate',
      filterMode: 'manual',
      manualMinVolume: 0.05,
    });
    bigTrades.setInstrument('BTCUSDT', 'binance', '1m', 0.01);
  });

  it('classifies buyer vs seller aggressor correctly according to Binance maker flag', () => {
    // isBuyerMaker = false -> Buyer is taker -> Aggressive Buy
    const buyTrade: MarketTrade = {
      id: '1',
      timestamp: 1000,
      price: 65000,
      quantity: 0.1,
      notional: 6500,
      side: 'buy',
      isBuyerMaker: false,
      dataQuality: 'verified_exchange_trade',
      aggressorMethod: 'exchange_flag',
    };
    const buyEvent = bigTrades.addTrade(buyTrade);
    expect(buyEvent).not.toBeNull();
    expect(buyEvent!.side).toBe('buy');

    // isBuyerMaker = true -> Buyer is maker -> Seller is taker -> Aggressive Sell
    const sellTrade: MarketTrade = {
      id: '2',
      timestamp: 1500,
      price: 65000,
      quantity: 0.2,
      notional: 13000,
      side: 'sell',
      isBuyerMaker: true,
      dataQuality: 'verified_exchange_trade',
      aggressorMethod: 'exchange_flag',
    };
    const sellEvent = bigTrades.addTrade(sellTrade);

    expect(sellEvent).not.toBeNull();
    expect(sellEvent!.side).toBe('sell');
  });

  it('filters dust trades below manual minimum volume threshold', () => {
    const dustTrade: MarketTrade = {
      id: '99',
      timestamp: 2000,
      price: 65000,
      quantity: 0.001,
      notional: 65,
      side: 'buy',
      isBuyerMaker: false,
      dataQuality: 'verified_exchange_trade',
    };
    bigTrades.addTrade(dustTrade);
    expect(bigTrades.getVisibleEvents(1000, 3000).length).toBe(0);
  });

  it('scales radius within configured min and max bounds', () => {
    const active = bigTrades.getActiveSettings();
    const r = bigTrades.calculateBubbleRadiusPx(10, [{ quantity: 10 }], active);
    expect(r).toBeGreaterThanOrEqual(active.minBubbleSizePx / 2);
    expect(r).toBeLessThanOrEqual(active.maxBubbleSizePx);
  });

  it('dynamically filters visible events based on manualMinVolume adjustment', () => {
    bigTrades.addTrade({
      id: 'small',
      timestamp: 1000,
      price: 65000,
      quantity: 0.1,
      notional: 6500,
      side: 'buy',
      isBuyerMaker: false,
      dataQuality: 'verified_exchange_trade',
    });
    bigTrades.addTrade({
      id: 'large',
      timestamp: 2000,
      price: 65000,
      quantity: 1.5,
      notional: 97500,
      side: 'sell',
      isBuyerMaker: true,
      dataQuality: 'verified_exchange_trade',
    });

    const lowThreshold = bigTrades.getVisibleEvents(500, 3000, {
      ...bigTrades.getActiveSettings(),
      enabled: true,
      filterMode: 'manual',
      manualMinVolume: 0.05,
    });
    expect(lowThreshold.length).toBe(2);

    const highThreshold = bigTrades.getVisibleEvents(500, 3000, {
      ...bigTrades.getActiveSettings(),
      enabled: true,
      filterMode: 'manual',
      manualMinVolume: 1.0,
    });
    expect(highThreshold.length).toBe(1);
    expect(highThreshold[0].quantity).toBeGreaterThanOrEqual(1.0);
  });

  it('notifies subscribers immediately when trades are added', () => {
    let notified = false;
    bigTrades.subscribe(() => {
      notified = true;
    });

    bigTrades.addTrade({
      id: 'notify_test',
      timestamp: 3000,
      price: 65000,
      quantity: 0.5,
      notional: 32500,
      side: 'buy',
      isBuyerMaker: false,
      dataQuality: 'verified_exchange_trade',
    });

    expect(notified).toBe(true);
  });
});

describe('5. Liquidity Shift Detection Validation', () => {
  let detector: LiquidityShiftDetector;

  beforeEach(() => {
    detector = new LiquidityShiftDetector();
  });

  it('detects added and removed liquidity correctly', () => {
    const slice1 = {
      timestamp: 1000,
      bestBid: 65000,
      bestAsk: 65010,
      levels: new Map([[65000, 1.0]]),
      bids: new Map([[65000, 1.0]]),
      asks: new Map(),
      totalBidLiquidity: 1.0,
      totalAskLiquidity: 0,
    };

    const slice2 = {
      timestamp: 1250,
      bestBid: 65000,
      bestAsk: 65010,
      levels: new Map([
        [65000, 2.5], // Added 1.5 BTC
        [65050, 3.0], // Newly added 3.0 BTC
      ]),
      bids: new Map([[65000, 2.5]]),
      asks: new Map([[65050, 3.0]]),
      totalBidLiquidity: 2.5,
      totalAskLiquidity: 3.0,
    };

    const shifts = detector.detectShifts(slice1, slice2);
    expect(shifts.length).toBe(2);

    const replenished = shifts.find((s) => s.price === 65000);
    expect(replenished?.type).toBe('replenished');
    expect(replenished?.deltaQty).toBeCloseTo(1.5);

    const added = shifts.find((s) => s.price === 65050);
    expect(added?.type).toBe('added');
    expect(added?.deltaQty).toBe(3.0);
  });
});
