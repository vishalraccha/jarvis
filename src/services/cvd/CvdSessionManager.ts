/**
 * CVD Session & Anchor Reset Boundary Calculator (Section 6)
 * Guarantees deterministic session keys across localhost & production
 * using explicit IANA timezones and per-instrument session schedules.
 */

import { CvdResetMode } from '../../types/cvd';
import { MarketSchedule } from '../market/MarketSessionService';

interface ZonedParts {
  year: number;
  month: number;
  day: number;
  weekday: number; // 0=Sun..6=Sat
  hour: number;
  minute: number;
}

const WEEKDAY_MAP: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

export class CvdSessionManager {
  private static formatterCache = new Map<string, Intl.DateTimeFormat>();

  private static getFormatter(tz: string): Intl.DateTimeFormat {
    const safeTz = tz || 'UTC';
    let fmt = this.formatterCache.get(safeTz);
    if (!fmt) {
      try {
        fmt = new Intl.DateTimeFormat('en-US', {
          timeZone: safeTz,
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
          weekday: 'short',
          hour: '2-digit',
          minute: '2-digit',
          hour12: false,
        });
      } catch {
        fmt = new Intl.DateTimeFormat('en-US', {
          timeZone: 'UTC',
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
          weekday: 'short',
          hour: '2-digit',
          minute: '2-digit',
          hour12: false,
        });
      }
      this.formatterCache.set(safeTz, fmt);
    }
    return fmt;
  }

  public static getZonedParts(timestampMs: number, timezone: string): ZonedParts {
    const parts = this.getFormatter(timezone).formatToParts(new Date(timestampMs));
    let year = 1970;
    let month = 1;
    let day = 1;
    let weekday = 0;
    let hour = 0;
    let minute = 0;

    for (const p of parts) {
      if (p.type === 'year') year = parseInt(p.value, 10);
      else if (p.type === 'month') month = parseInt(p.value, 10);
      else if (p.type === 'day') day = parseInt(p.value, 10);
      else if (p.type === 'weekday') weekday = WEEKDAY_MAP[p.value] ?? 0;
      else if (p.type === 'hour') hour = parseInt(p.value, 10) % 24;
      else if (p.type === 'minute') minute = parseInt(p.value, 10);
    }
    return { year, month, day, weekday, hour, minute };
  }

  private static parseHHMM(hhmm: string, fallbackMin: number): number {
    const m = /^(\d{1,2}):(\d{2})$/.exec((hhmm || '').trim());
    if (!m) return fallbackMin;
    const h = Math.min(23, Math.max(0, parseInt(m[1], 10)));
    const min = Math.min(59, Math.max(0, parseInt(m[2], 10)));
    return h * 60 + min;
  }

  /**
   * Computes deterministic anchor/reset bucket key for any event timestamp.
   * When an interval transitions to a different anchorKey, CVD resets cleanly to 0.
   */
  public static computeAnchorKey(
    timestampMs: number,
    options: {
      resetMode: CvdResetMode;
      timezone: string;
      sessionStartTime: string;
      sessionEndTime: string;
      marketSchedule: MarketSchedule;
      customAnchorTimestampMs: number | null;
      manualResetTimestampMs: number | null;
      visibleStartTimestampMs?: number | null;
    }
  ): string {
    const tz = options.timezone || 'UTC';
    const mode = options.resetMode;

    if (mode === 'continuous') {
      return 'continuous';
    }

    if (mode === 'custom_anchor') {
      const anchor = options.customAnchorTimestampMs || 0;
      if (anchor <= 0) return 'continuous';
      return timestampMs >= anchor ? `anchor_after_${anchor}` : `anchor_before_${anchor}`;
    }

    if (mode === 'manual') {
      const manual = options.manualResetTimestampMs || 0;
      if (manual <= 0) return 'continuous';
      return timestampMs >= manual ? `manual_after_${manual}` : `manual_before_${manual}`;
    }

    if (mode === 'visible_range') {
      const visStart = options.visibleStartTimestampMs || 0;
      if (visStart <= 0) return 'visible_all';
      return timestampMs >= visStart ? `vis_active_${visStart}` : `vis_prior_${visStart}`;
    }

    // Instrument-aware session day rollover
    const zp = this.getZonedParts(timestampMs, tz);
    const totalMin = zp.hour * 60 + zp.minute;

    if (mode === 'daily') {
      return `day_${zp.year}-${String(zp.month).padStart(2, '0')}-${String(zp.day).padStart(2, '0')}`;
    }

    if (mode === 'weekly') {
      // Shift back to Monday (or Sunday for CME) using local UTC midnight date math
      const approxLocalDay = Date.UTC(zp.year, zp.month - 1, zp.day);
      const daysSinceMon = (zp.weekday + 6) % 7;
      const monday = new Date(approxLocalDay - daysSinceMon * 86_400_000);
      return `week_${monday.getUTCFullYear()}-${String(monday.getUTCMonth() + 1).padStart(2, '0')}-${String(monday.getUTCDate()).padStart(2, '0')}`;
    }

    if (mode === 'monthly') {
      return `month_${zp.year}-${String(zp.month).padStart(2, '0')}`;
    }

    // 'session' or 'custom_session'
    let sessionStartMin = 0;
    if (mode === 'custom_session') {
      sessionStartMin = this.parseHHMM(options.sessionStartTime, 0);
    } else if (options.marketSchedule === 'cme_futures') {
      // CME Globex trading session opens at 18:00 America/New_York (23:00 UTC winter / 22:00 UTC summer)
      const cmeZp = this.getZonedParts(timestampMs, tz === 'UTC' ? 'America/New_York' : tz);
      const cmeMin = cmeZp.hour * 60 + cmeZp.minute;
      const tradeDayDate = new Date(Date.UTC(cmeZp.year, cmeZp.month - 1, cmeZp.day));
      if (cmeMin >= 18 * 60) {
        // Trade date advances to next calendar day after 18:00 ET Globex open
        tradeDayDate.setUTCDate(tradeDayDate.getUTCDate() + 1);
      }
      return `cme_sess_${tradeDayDate.toISOString().slice(0, 10)}`;
    } else if (options.marketSchedule === 'traditional_metals') {
      // Traditional FX / NY 17:00 rollover
      const nyZp = this.getZonedParts(timestampMs, tz === 'UTC' ? 'America/New_York' : tz);
      const nyMin = nyZp.hour * 60 + nyZp.minute;
      const fxDate = new Date(Date.UTC(nyZp.year, nyZp.month - 1, nyZp.day));
      if (nyMin >= 17 * 60) {
        fxDate.setUTCDate(fxDate.getUTCDate() + 1);
      }
      return `fx_sess_${fxDate.toISOString().slice(0, 10)}`;
    }

    // Custom session or default 24/7 session (using configured timezone + start time)
    const baseDate = new Date(Date.UTC(zp.year, zp.month - 1, zp.day));
    if (totalMin < sessionStartMin) {
      baseDate.setUTCDate(baseDate.getUTCDate() - 1);
    }
    return `sess_${baseDate.toISOString().slice(0, 10)}_${sessionStartMin}`;
  }
}
