/**
 * JARVIS News & Economic Calendar Provider Credential Manager (Backend Only)
 * Stores optional third-party provider keys encrypted at rest on the server (`data/news-keys.json`).
 * Never transmits plaintext secrets to the frontend or browser storage.
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type { CalendarProviderId } from '../../../src/types/news.js';

export type PaidNewsProviderKeyId = 'finnhub' | 'trading_economics' | 'fred';

interface StoredNewsConfig {
  activeProvider: CalendarProviderId;
  pollIntervalSec: number;
  keys: Partial<Record<PaidNewsProviderKeyId, string>>; // encrypted base64 blobs
  updatedAt: number;
}

export class NewsKeyManager {
  private readonly filePath: string;
  private readonly secret: Buffer;
  private state: StoredNewsConfig;

  constructor(customPath?: string) {
    this.filePath =
      customPath ||
      process.env.NEWS_CONFIG_PATH ||
      path.join(process.cwd(), 'data', 'news-keys.json');

    const rawSecret =
      process.env.JARVIS_KEY_SECRET ||
      process.env.PASSCODE_HASH ||
      'jarvis-institutional-macro-news-key-v1';
    this.secret = crypto.createHash('sha256').update(rawSecret).digest();

    this.state = {
      activeProvider: 'biquote',
      pollIntervalSec: 60,
      keys: {},
      updatedAt: Date.now(),
    };
    this.loadFromDisk();
  }

  private encrypt(plain: string): string {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', this.secret, iv);
    const enc = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return Buffer.concat([iv, tag, enc]).toString('base64');
  }

  private decrypt(blob: string): string {
    try {
      const buf = Buffer.from(blob, 'base64');
      if (buf.length < 28) return '';
      const iv = buf.subarray(0, 12);
      const tag = buf.subarray(12, 28);
      const enc = buf.subarray(28);
      const decipher = crypto.createDecipheriv('aes-256-gcm', this.secret, iv);
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(enc), decipher.final()]).toString('utf8');
    } catch {
      return '';
    }
  }

  private loadFromDisk(): void {
    try {
      if (!fs.existsSync(this.filePath)) return;
      const raw = fs.readFileSync(this.filePath, 'utf8');
      const parsed = JSON.parse(raw) as StoredNewsConfig;
      if (parsed && typeof parsed === 'object') {
        this.state = {
          activeProvider: parsed.activeProvider || 'biquote',
          pollIntervalSec: Math.max(30, Math.min(900, Number(parsed.pollIntervalSec) || 60)),
          keys: parsed.keys || {},
          updatedAt: parsed.updatedAt || Date.now(),
        };
      }
    } catch {
      // Ignore corrupt config on startup
    }
  }

  private saveToDisk(): void {
    try {
      const dir = path.dirname(this.filePath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      fs.writeFileSync(this.filePath, JSON.stringify(this.state, null, 2), { mode: 0o600 });
    } catch (err) {
      console.warn('[NewsKeyManager] Failed to persist config:', err);
    }
  }

  public getActiveProvider(): CalendarProviderId {
    return this.state.activeProvider;
  }

  public setActiveProvider(provider: CalendarProviderId): void {
    this.state.activeProvider = provider;
    this.state.updatedAt = Date.now();
    this.saveToDisk();
  }

  public getPollIntervalSec(): number {
    return this.state.pollIntervalSec;
  }

  public setPollIntervalSec(sec: number): void {
    this.state.pollIntervalSec = Math.max(30, Math.min(900, Math.round(sec)));
    this.state.updatedAt = Date.now();
    this.saveToDisk();
  }

  public setKey(provider: PaidNewsProviderKeyId, rawKey: string): void {
    const trimmed = rawKey.trim();
    if (!trimmed) {
      delete this.state.keys[provider];
    } else {
      this.state.keys[provider] = this.encrypt(trimmed);
    }
    this.state.updatedAt = Date.now();
    this.saveToDisk();
  }

  public removeKey(provider: PaidNewsProviderKeyId): void {
    delete this.state.keys[provider];
    this.state.updatedAt = Date.now();
    this.saveToDisk();
  }

  public getKey(provider: PaidNewsProviderKeyId): string {
    const encrypted = this.state.keys[provider];
    if (encrypted) {
      const dec = this.decrypt(encrypted);
      if (dec) return dec;
    }
    if (provider === 'finnhub') return process.env.FINNHUB_API_KEY || '';
    if (provider === 'trading_economics') return process.env.TRADING_ECONOMICS_KEY || '';
    if (provider === 'fred') return process.env.FRED_API_KEY || '';
    return '';
  }

  public getMaskedStatus(): {
    activeProvider: CalendarProviderId;
    pollIntervalSec: number;
    configuredKeys: Record<PaidNewsProviderKeyId, boolean>;
    maskedKeys: Record<PaidNewsProviderKeyId, string>;
  } {
    const mask = (s: string) => {
      if (!s) return '';
      if (s.length <= 6) return '***';
      return `${s.slice(0, 3)}***${s.slice(-3)}`;
    };
    const fh = this.getKey('finnhub');
    const te = this.getKey('trading_economics');
    const fr = this.getKey('fred');
    return {
      activeProvider: this.state.activeProvider,
      pollIntervalSec: this.state.pollIntervalSec,
      configuredKeys: {
        finnhub: Boolean(fh),
        trading_economics: Boolean(te),
        fred: Boolean(fr),
      },
      maskedKeys: {
        finnhub: mask(fh),
        trading_economics: mask(te),
        fred: mask(fr),
      },
    };
  }
}

export const newsKeyManager = new NewsKeyManager();
