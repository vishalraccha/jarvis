import { describe, it, expect, beforeEach } from 'vitest';
import { OrderBookManager } from '../services/orderbook/OrderBookManager';
import { aiToolRegistry, CandleLike } from '../services/ai/AIToolRegistry';
import { marketIntelligenceEngine } from '../services/ai/MarketIntelligenceEngine';

describe('JARVIS High-Probability Trade Prediction & Directional Confluence Suite', () => {
  let orderBook: OrderBookManager;

  beforeEach(() => {
    orderBook = new OrderBookManager(0.01);
  });

  it('1. DOWNTREND TRAP PROTECTION: Waterfall drop below VWAP with huge bid wall (+72% skew) must NOT trigger a LONG', () => {
    // Recreate exact scenario from screenshot 1:
    // Gold crashing from 3664 to 3654 with consecutive red bars below VWAP (3663.6).
    // Massive resting bid wall of 120 lots sits at 3654 (+72.1% bid depth skew).
    orderBook.applyIncrementalUpdate({
      firstUpdateId: 1,
      lastUpdateId: 1,
      timestamp: Date.now(),
      bids: [
        [3654.31, 120.0], // Huge resting bid wall
        [3650.0, 200.0],
        [3645.0, 150.0],
      ],
      asks: [
        [3655.0, 10.0],
        [3656.0, 15.0],
        [3658.0, 20.0],
      ],
    });

    aiToolRegistry.setContext({
      orderBook,
      footprintEngine: null,
      absorptionEngine: null,
      heatmapEngine: null,
      bigTradesEngine: null,
    });

    // Waterfall drop candles (3665 down to 3654)
    const waterfallCandles: CandleLike[] = [
      { time: 1700000000, open: 3665, high: 3666, low: 3662, close: 3663, volume: 100 },
      { time: 1700000060, open: 3663, high: 3664, low: 3658, close: 3659, volume: 150 },
      { time: 1700000120, open: 3659, high: 3660, low: 3655, close: 3656, volume: 200 },
      { time: 1700000180, open: 3656, high: 3657, low: 3653, close: 3654.31, volume: 250 },
    ];

    const snapshot = aiToolRegistry.generateSnapshot('XAUUSD', '1m', waterfallCandles, 3654.31);

    // Structure must recognize the severe downtrend
    expect(snapshot.structure.trend).toBe('DOWNTREND');
    expect(snapshot.bias).toBe('BEARISH');
    expect(snapshot.orderBook.depthImbalancePercent).toBeGreaterThan(50); // Heavily bid skewed

    // Generate Trade Setup
    const setup = marketIntelligenceEngine.generateTradeSetup(snapshot);

    // CRITICAL MANDATE: Under no circumstances may JARVIS issue a LONG here!
    expect(setup.direction).not.toBe('LONG');
    expect(setup.direction).toBe('SHORT');
    expect(setup.marketMovementPrediction?.predictedDirection).toBe('BEARISH');

    // The resting bid wall at 3654 must be treated as a downside target (TP) or breakdown level, not a buy zone
    expect(setup.stopLoss).toBeGreaterThan(setup.entryPrice);
  });

  it('2. BOTTOM CHASING PROTECTION: Oversold extension prevents immediate sell at the low, requires pullback', () => {
    // Recreate scenario from screenshot 2:
    // Gold plummeted from 3664 to 3642 (22 pts down).
    // Now at 3647 (overextended below VWAP ~3660).
    orderBook.applyIncrementalUpdate({
      firstUpdateId: 2,
      lastUpdateId: 2,
      timestamp: Date.now(),
      bids: [
        [3646.0, 15.0],
        [3644.0, 20.0],
      ],
      asks: [
        [3652.0, 90.0], // Ask resistance above
        [3655.0, 110.0],
      ],
    });

    aiToolRegistry.setContext({
      orderBook,
      footprintEngine: null,
      absorptionEngine: null,
      heatmapEngine: null,
      bigTradesEngine: null,
    });

    const extendedCandles: CandleLike[] = [
      { time: 1700000000, open: 3664, high: 3665, low: 3655, close: 3658, volume: 200 },
      { time: 1700000060, open: 3658, high: 3658, low: 3648, close: 3650, volume: 250 },
      { time: 1700000120, open: 3650, high: 3651, low: 3642, close: 3644, volume: 300 },
      { time: 1700000180, open: 3644, high: 3648, low: 3643, close: 3647.1, volume: 180 },
    ];

    const snapshot = aiToolRegistry.generateSnapshot('XAUUSD', '1m', extendedCandles, 3647.1);
    const setup = marketIntelligenceEngine.generateTradeSetup(snapshot);

    // Direction must be SHORT
    expect(setup.direction).toBe('SHORT');

    // Must NOT be an immediate market sell at 3647 low (chasing the bottom)
    // Must be WAIT_FOR_LEVEL with entry at overhead resistance
    expect(setup.actionType).toBe('WAIT_FOR_LEVEL');
    expect(setup.entryPrice).toBeGreaterThan(3647.1);
    expect(setup.setupName).toMatch(/WAIT FOR (PULLBACK|RETEST)/);
  });

  it('3. UPTREND ALIGNMENT: Strong rally above VWAP generates high-probability LONG', () => {
    orderBook.applyIncrementalUpdate({
      firstUpdateId: 3,
      lastUpdateId: 3,
      timestamp: Date.now(),
      bids: [
        [3658.8, 15.0],
        [3658.0, 120.0], // Resting bid support
        [3656.0, 80.0],
      ],
      asks: [
        [3659.2, 12.0],
        [3668.0, 150.0], // Overhead target ask wall
        [3675.0, 200.0],
      ],
    });

    aiToolRegistry.setContext({
      orderBook,
      footprintEngine: null,
      absorptionEngine: null,
      heatmapEngine: null,
      bigTradesEngine: null,
    });

    const rallyCandles: CandleLike[] = [
      { time: 1700000000, open: 3645, high: 3650, low: 3644, close: 3649, volume: 120 },
      { time: 1700000060, open: 3649, high: 3655, low: 3648, close: 3654, volume: 160 },
      { time: 1700000120, open: 3654, high: 3660, low: 3653, close: 3659, volume: 190 },
    ];

    const snapshot = aiToolRegistry.generateSnapshot('XAUUSD', '1m', rallyCandles, 3659.0);
    expect(snapshot.structure.trend).toBe('UPTREND');

    const setup = marketIntelligenceEngine.generateTradeSetup(snapshot);
    expect(setup.direction).toBe('LONG');
    expect(setup.marketMovementPrediction?.predictedDirection).toBe('BULLISH');
    expect(setup.stopLoss).toBeLessThan(setup.entryPrice);
    expect(setup.takeProfit1).toBeGreaterThan(setup.entryPrice);
    expect(setup.confidenceScore).toBeGreaterThanOrEqual(70);
  });
});
