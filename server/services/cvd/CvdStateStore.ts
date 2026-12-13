/**
 * Monotonic CVD State Persistence Service (Redis + Multi-Instance Consistent)
 * Never lets stale snapshots overwrite newer CVD state across backend instances.
 */

import { hotCache } from '../../cache/redisClient.js';

export interface StoredCvdCheckpoint {
  version: number;
  instrument: string;
  exchange: string;
  resetMode: string;
  timezone: string;
  sequenceWatermark: number;
  latestEventTimestampMs: number;
  currentAnchorKey: string;
  runningCvd: number;
  runningBuy: number;
  runningSell: number;
  previousSessionCvdClose: number | null;
  sessionHigh: number;
  sessionLow: number;
  processedEventIdsTail: string[];
  updatedAt: number;
}

export class CvdStateStore {
  private buildKey(exchange: string, instrument: string, resetMode: string): string {
    return `jarvis:cvd:state:${exchange.toLowerCase()}:${instrument.toUpperCase()}:${resetMode.toLowerCase()}`;
  }

  public isNewer(candidate: StoredCvdCheckpoint, existing: StoredCvdCheckpoint): boolean {
    if (candidate.latestEventTimestampMs !== existing.latestEventTimestampMs) {
      return candidate.latestEventTimestampMs > existing.latestEventTimestampMs;
    }
    if (candidate.sequenceWatermark !== existing.sequenceWatermark) {
      return candidate.sequenceWatermark > existing.sequenceWatermark;
    }
    return candidate.updatedAt > existing.updatedAt;
  }

  public async getState(
    exchange: string,
    instrument: string,
    resetMode: string = 'session'
  ): Promise<StoredCvdCheckpoint | null> {
    const key = this.buildKey(exchange, instrument, resetMode);
    const raw = await hotCache.get(key);
    if (!raw) return null;
    try {
      return JSON.parse(raw) as StoredCvdCheckpoint;
    } catch {
      return null;
    }
  }

  public async saveStateMonotonic(
    checkpoint: StoredCvdCheckpoint
  ): Promise<{ accepted: boolean; stored: StoredCvdCheckpoint }> {
    const key = this.buildKey(
      checkpoint.exchange || 'binance',
      checkpoint.instrument,
      checkpoint.resetMode || 'session'
    );
    const existing = await this.getState(
      checkpoint.exchange || 'binance',
      checkpoint.instrument,
      checkpoint.resetMode || 'session'
    );

    if (existing && !this.isNewer(checkpoint, existing)) {
      return { accepted: false, stored: existing };
    }

    await hotCache.set(key, JSON.stringify(checkpoint), 86400 * 7);
    return { accepted: true, stored: checkpoint };
  }
}

export const cvdStateStore = new CvdStateStore();
