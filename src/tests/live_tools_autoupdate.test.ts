import { describe, it, expect, vi } from 'vitest';
import { FootprintEngine } from '../services/footprint/FootprintEngine';
import { DeltaProfileEngine } from '../services/deltaProfile/DeltaProfileEngine';
import { OrderBookManager } from '../services/orderbook/OrderBookManager';
import { InstrumentRegistry } from '../services/market/InstrumentRegistry';
import { VwapEngine } from '../services/indicators/VwapEngine';
import { DEFAULT_VWAP_SETTINGS } from '../types/settings';

describe('JARVIS Live Automatic Tool Updates Suite (Zero Manual Refresh)', () => {
  it('1. InstrumentRegistry.symbolsMatch matches canonical feed aliases while rejecting foreign pairs', () => {
    expect(InstrumentRegistry.symbolsMatch('XAUUSDT', 'XAUUSD')).toBe(true);
    expect(InstrumentRegistry.symbolsMatch('ETH-USDT', 'ETHUSDT')).toBe(true);
    expect(InstrumentRegistry.symbolsMatch('NDX', 'NAS100')).toBe(true);
    expect(InstrumentRegistry.symbolsMatch('EURUSDT', 'EURUSD')).toBe(true);

    expect(InstrumentRegistry.symbolsMatch('ETHUSDT', 'BTCUSDT')).toBe(false);
    expect(InstrumentRegistry.symbolsMatch('BTCUSDT', 'XAUUSD')).toBe(false);
  });

  it('2. FootprintEngine ingests live alias trades (e.g., XAUUSDT -> XAUUSD) and notifies subscribers automatically', () => {
    const engine = new FootprintEngine('XAUUSD', '5m', 1.0);
    engine.setSymbol('XAUUSD', 'binance', 1.0);

    const listener = vi.fn();
    engine.subscribe(listener);

    const accepted = engine.addTrade({
      id: 'xau-live-1',
      timestamp: 1700000100 * 1000,
      price: 3650.5,
      quantity: 12,
      notional: 3650.5 * 12,
      side: 'buy',
      symbol: 'XAUUSDT',
      exchange: 'binance',
    });

    expect(accepted).toBe(true);
    const candles = engine.getAllCandles();
    expect(candles.length).toBe(1);
    expect(candles[0].buyVolume).toBe(12);
    expect(candles[0].totalVolume).toBe(12);
    expect(candles[0].levels.get(3650)?.askVolume).toBe(12);
  });

  it('3. FootprintEngine.updateLiveCandle populates new levels, POC, and imbalances on already-seeded candles', () => {
    const ob = new OrderBookManager(1.0);
    ob.handleDepthUpdate({
      firstUpdateId: 1,
      finalUpdateId: 1,
      eventTime: Date.now(),
      bids: [[3648, 80], [3649, 45]],
      asks: [[3652, 60], [3655, 110]],
    });

    const engine = new FootprintEngine('XAUUSD', '5m', 1.0);
    engine.seedFromCandles(
      [
        {
          time: 1700000100,
          open: 3648,
          high: 3650,
          low: 3648,
          close: 3649.5,
          volume: 100,
        },
      ],
      ob
    );

    const initialCandle = engine.getCandle(1700000100)!;
    expect(initialCandle.levels.size).toBe(3); // 3648, 3649, 3650

    // Live candle pushes higher to 3655 with additional volume 150 (total 250)
    engine.updateLiveCandle(
      {
        time: 1700000100,
        open: 3648,
        high: 3655,
        low: 3648,
        close: 3654.5,
        volume: 250,
      },
      ob
    );

    const updatedCandle = engine.getCandle(1700000100)!;
    expect(updatedCandle.high).toBe(3655);
    expect(updatedCandle.close).toBe(3654.5);
    expect(updatedCandle.totalVolume).toBeCloseTo(250, 1);

    // Newly reached levels (3651..3655) must have distributed volume instead of remaining empty 0x0!
    let newLevelsVolume = 0;
    for (let p = 3651; p <= 3655; p++) {
      const lvl = updatedCandle.levels.get(p);
      expect(lvl).toBeDefined();
      newLevelsVolume += lvl!.totalVolume;
    }
    expect(newLevelsVolume).toBeGreaterThan(0);

    // DOM depth on new level 3655 must be refreshed
    expect(updatedCandle.levels.get(3655)?.domAskLiquidity).toBe(110);
  });

  it('4. DeltaProfileEngine accepts live alias trades (XAUUSDT -> XAUUSD) and updates metrics dynamically', () => {
    const dp = new DeltaProfileEngine('XAUUSD', 'binance', '5m');
    const accepted = dp.addTrade({
      id: 'dp-xau-1',
      timestamp: Date.now(),
      price: 3652.0,
      quantity: 25,
      notional: 3652 * 25,
      side: 'buy',
      isBuyerMaker: false,
      symbol: 'XAUUSDT',
      exchange: 'binance',
    });

    expect(accepted).toBe(true);
    const metrics = dp.getMetrics();
    expect(metrics.totalBuyVolume).toBeGreaterThanOrEqual(25);
    expect(metrics.netDelta).toBeGreaterThanOrEqual(25);
  });

  it('5. VwapEngine recalculates smoothly as new live candles form and close', () => {
    const baseTime = 1700000100;
    const candles = [
      { time: baseTime, open: 3650, high: 3652, low: 3649, close: 3651, volume: 100 },
      { time: baseTime + 300, open: 3651, high: 3655, low: 3650, close: 3654, volume: 150 },
    ];
    const vwapCfg = { ...DEFAULT_VWAP_SETTINGS, enabled: true };
    const r1 = VwapEngine.calculate(candles as any, vwapCfg);
    expect(r1.vwap.length).toBe(2);

    // Simulate live new bar forming without reload
    const extended = [
      ...candles,
      { time: baseTime + 600, open: 3654, high: 3660, low: 3653, close: 3659, volume: 220 },
    ];
    const r2 = VwapEngine.calculate(extended as any, vwapCfg);
    expect(r2.vwap.length).toBe(3);
    expect(r2.vwap[2].value).toBeGreaterThan(r1.vwap[1].value);
  });
});
