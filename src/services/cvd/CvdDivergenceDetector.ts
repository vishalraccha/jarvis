/**
 * Non-Repainting CVD Divergence Engine (Section 11)
 * Uses confirmed pivot highs and lows across Price vs CVD (with optional
 * DEVELOPING indicator for unconfirmed trailing pivots and optional Hidden divergence).
 * Confirmed divergences are cached by (type, swing1TimeSec, swing2TimeSec) so they
 * NEVER repaint or disappear as subsequent bars form.
 */

import {
  CvdDivergenceSignal,
  CvdDivergenceType,
  CvdIntervalBar,
  CvdSettings,
} from '../../types/cvd';

interface SwingPoint {
  index: number;
  timeSec: number;
  priceVal: number;
  cvdVal: number;
  confirmed: boolean;
}

export class CvdDivergenceDetector {
  private confirmedRegistry: Map<string, CvdDivergenceSignal> = new Map();

  public reset(): void {
    this.confirmedRegistry.clear();
  }

  public detectDivergences(
    bars: CvdIntervalBar[],
    settings: CvdSettings
  ): {
    signals: CvdDivergenceSignal[];
    latestSwingHighCvd: number | null;
    latestSwingLowCvd: number | null;
  } {
    if (!settings.divergenceEnabled || bars.length < Math.max(5, settings.swingLookback * 2 + 2)) {
      return { signals: Array.from(this.confirmedRegistry.values()), latestSwingHighCvd: null, latestSwingLowCvd: null };
    }

    const L = Math.max(2, Math.min(12, settings.swingLookback));
    const minDur = Math.max(2, settings.minDivergenceDurationBars);
    const maxDur = Math.max(minDur + 1, settings.maxDivergenceDurationBars);
    const minPricePct = Math.max(0, settings.minPriceDiffPct);
    const minCvdDiff = Math.max(0, settings.minCvdDiff);
    const expiryBars = Math.max(5, settings.signalExpiryBars);

    const swingHighs: SwingPoint[] = [];
    const swingLows: SwingPoint[] = [];

    // 1. Identify confirmed fractal pivots (index <= len - 1 - L)
    const lastConfirmable = bars.length - 1 - L;
    for (let i = L; i <= lastConfirmable; i++) {
      const b = bars[i];
      if (b.priceHigh <= 0 || b.priceLow <= 0) continue;

      let isHigh = true;
      let isLow = true;
      for (let k = i - L; k <= i + L; k++) {
        if (k === i) continue;
        if (bars[k].priceHigh >= b.priceHigh) isHigh = false;
        if (bars[k].priceLow <= b.priceLow) isLow = false;
        if (!isHigh && !isLow) break;
      }

      if (isHigh) {
        swingHighs.push({
          index: i,
          timeSec: b.timeSec,
          priceVal: b.priceHigh,
          cvdVal: Math.max(b.cvdHigh, b.cvdClose),
          confirmed: true,
        });
      }
      if (isLow) {
        swingLows.push({
          index: i,
          timeSec: b.timeSec,
          priceVal: b.priceLow,
          cvdVal: Math.min(b.cvdLow, b.cvdClose),
          confirmed: true,
        });
      }
    }

    // 2. Check for trailing DEVELOPING extreme in last L bars
    const trailingStart = Math.max(L, lastConfirmable + 1);
    let devHigh: SwingPoint | null = null;
    let devLow: SwingPoint | null = null;
    if (!settings.requireConfirmation || bars.length > trailingStart) {
      let bestHighIdx = -1;
      let bestLowIdx = -1;
      for (let i = trailingStart; i < bars.length; i++) {
        if (bars[i].priceHigh > 0 && (bestHighIdx === -1 || bars[i].priceHigh > bars[bestHighIdx].priceHigh)) {
          bestHighIdx = i;
        }
        if (bars[i].priceLow > 0 && (bestLowIdx === -1 || bars[i].priceLow < bars[bestLowIdx].priceLow)) {
          bestLowIdx = i;
        }
      }
      if (bestHighIdx >= 0) {
        let higherLeft = true;
        for (let k = Math.max(0, bestHighIdx - L); k < bestHighIdx; k++) {
          if (bars[k].priceHigh >= bars[bestHighIdx].priceHigh) {
            higherLeft = false;
            break;
          }
        }
        if (higherLeft) {
          const b = bars[bestHighIdx];
          devHigh = {
            index: bestHighIdx,
            timeSec: b.timeSec,
            priceVal: b.priceHigh,
            cvdVal: Math.max(b.cvdHigh, b.cvdClose),
            confirmed: false,
          };
        }
      }
      if (bestLowIdx >= 0) {
        let lowerLeft = true;
        for (let k = Math.max(0, bestLowIdx - L); k < bestLowIdx; k++) {
          if (bars[k].priceLow <= bars[bestLowIdx].priceLow) {
            lowerLeft = false;
            break;
          }
        }
        if (lowerLeft) {
          const b = bars[bestLowIdx];
          devLow = {
            index: bestLowIdx,
            timeSec: b.timeSec,
            priceVal: b.priceLow,
            cvdVal: Math.min(b.cvdLow, b.cvdClose),
            confirmed: false,
          };
        }
      }
    }

    const tryRegister = (
      s1: SwingPoint,
      s2: SwingPoint,
      type: CvdDivergenceType
    ): CvdDivergenceSignal | null => {
      const dur = s2.index - s1.index;
      if (dur < minDur || dur > maxDur) return null;

      // Ensure no reset barrier invalidated comparisons across anchor resets
      for (let idx = s1.index + 1; idx <= s2.index; idx++) {
        if (bars[idx].resetOccurred) return null;
      }

      const priceDiffPct = Math.abs((s2.priceVal - s1.priceVal) / Math.max(1e-9, s1.priceVal)) * 100;
      const cvdDiff = Math.abs(s2.cvdVal - s1.cvdVal);
      if (priceDiffPct < minPricePct || cvdDiff < minCvdDiff) return null;

      let matched = false;
      if (type === 'regular_bullish') {
        matched = s2.priceVal < s1.priceVal && s2.cvdVal > s1.cvdVal;
      } else if (type === 'regular_bearish') {
        matched = s2.priceVal > s1.priceVal && s2.cvdVal < s1.cvdVal;
      } else if (type === 'hidden_bullish') {
        matched = s2.priceVal > s1.priceVal && s2.cvdVal < s1.cvdVal;
      } else if (type === 'hidden_bearish') {
        matched = s2.priceVal < s1.priceVal && s2.cvdVal > s1.cvdVal;
      }
      if (!matched) return null;

      const labelMap: Record<CvdDivergenceType, CvdDivergenceSignal['label']> = {
        regular_bullish: 'POTENTIAL BULLISH CVD DIVERGENCE',
        regular_bearish: 'POTENTIAL BEARISH CVD DIVERGENCE',
        hidden_bullish: 'POTENTIAL HIDDEN BULLISH CVD DIVERGENCE',
        hidden_bearish: 'POTENTIAL HIDDEN BEARISH CVD DIVERGENCE',
      };

      const key = `${type}_${s1.timeSec}_${s2.timeSec}`;
      const signal: CvdDivergenceSignal = {
        id: key,
        type,
        label: labelMap[type],
        status: s2.confirmed ? 'CONFIRMED' : 'DEVELOPING',
        swing1TimeSec: s1.timeSec,
        swing2TimeSec: s2.timeSec,
        swing1Index: s1.index,
        swing2Index: s2.index,
        price1: s1.priceVal,
        price2: s2.priceVal,
        cvd1: s1.cvdVal,
        cvd2: s2.cvdVal,
        priceDiff: s2.priceVal - s1.priceVal,
        cvdDiff: s2.cvdVal - s1.cvdVal,
        durationBars: dur,
        expiresAtIndex: s2.index + expiryBars,
      };

      if (s2.confirmed && !this.confirmedRegistry.has(key)) {
        this.confirmedRegistry.set(key, signal);
      }
      return signal;
    };

    const developingSignals: CvdDivergenceSignal[] = [];

    // 3. Evaluate Confirmed Swing Lows (Regular Bullish & Hidden Bullish)
    for (let i = 1; i < swingLows.length; i++) {
      const prev = swingLows[i - 1];
      const cur = swingLows[i];
      tryRegister(prev, cur, 'regular_bullish');
      if (settings.detectHiddenDivergence) {
        tryRegister(prev, cur, 'hidden_bullish');
      }
    }
    if (devLow && swingLows.length > 0 && !settings.requireConfirmation) {
      const prev = swingLows[swingLows.length - 1];
      const reg = tryRegister(prev, devLow, 'regular_bullish');
      if (reg) developingSignals.push(reg);
      if (settings.detectHiddenDivergence) {
        const hid = tryRegister(prev, devLow, 'hidden_bullish');
        if (hid) developingSignals.push(hid);
      }
    } else if (devLow && swingLows.length > 0) {
      // Even when confirmation required for final signal, expose trailing developing alert label
      const prev = swingLows[swingLows.length - 1];
      const devSig = tryRegister(prev, devLow, 'regular_bullish');
      if (devSig) developingSignals.push(devSig);
    }

    // 4. Evaluate Confirmed Swing Highs (Regular Bearish & Hidden Bearish)
    for (let i = 1; i < swingHighs.length; i++) {
      const prev = swingHighs[i - 1];
      const cur = swingHighs[i];
      tryRegister(prev, cur, 'regular_bearish');
      if (settings.detectHiddenDivergence) {
        tryRegister(prev, cur, 'hidden_bearish');
      }
    }
    if (devHigh && swingHighs.length > 0) {
      const prev = swingHighs[swingHighs.length - 1];
      const reg = tryRegister(prev, devHigh, 'regular_bearish');
      if (reg) developingSignals.push(reg);
      if (settings.detectHiddenDivergence) {
        const hid = tryRegister(prev, devHigh, 'hidden_bearish');
        if (hid) developingSignals.push(hid);
      }
    }

    const lastIdx = bars.length - 1;
    const activeConfirmed = Array.from(this.confirmedRegistry.values()).filter(
      (s) => s.expiresAtIndex >= lastIdx
    );

    const combined = [...activeConfirmed, ...developingSignals].sort(
      (a, b) => a.swing2TimeSec - b.swing2TimeSec
    );

    const latestSwingHighCvd =
      swingHighs.length > 0 ? swingHighs[swingHighs.length - 1].cvdVal : null;
    const latestSwingLowCvd =
      swingLows.length > 0 ? swingLows[swingLows.length - 1].cvdVal : null;

    return {
      signals: combined,
      latestSwingHighCvd,
      latestSwingLowCvd,
    };
  }
}
