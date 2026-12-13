/**
 * Institutional Big Trades & Bookmap-Style Volume Dots Canvas Overlay
 * Layered cleanly above candlesticks/footprint (zIndex: 6).
 * Features:
 * - Multi-timeframe exact coordinate mapping (preserves original trade time & volume)
 * - Logarithmic/Sqrt volume scaling + bounded collision avoidance
 * - Circular bubbles, hollow outlines, double-ring cumulative clusters, MBO Square/Diamond markers
 * - Optional horizontal execution price extension zones
 * - Independent zoom-aware Bookmap Volume Dots (Gradient / Split / Pie)
 * - Honest data-availability badge when instrument lacks verified execution tape
 */

import React, { useEffect, useRef, useCallback } from 'react';
import { IChartApi, ISeriesApi } from 'lightweight-charts';
import { BigTradesEngine } from '../../services/bigTrades/BigTradesEngine';
import {
  BigTradeEvent,
  BigTradeInstrumentSettings,
  VolumeDotBucket,
} from '../../types/bigTrades';
import { CandleTimeframe } from '../../types/market';
import { TIMEFRAME_SECONDS } from '../../utils/candleUtils';

export type BigTradesRenderHitItem =
  | { kind: 'event'; event: BigTradeEvent; cx: number; cy: number; radius: number }
  | { kind: 'volume_dot'; dot: VolumeDotBucket; cx: number; cy: number; radius: number };

interface BigTradesCanvasProps {
  chart: IChartApi | null;
  series: ISeriesApi<'Candlestick'> | null;
  engine: BigTradesEngine;
  timeframe: CandleTimeframe;
  enabled: boolean;
  showCandles: boolean;
  subscribeChartRender?: (cb: () => void) => () => void;
  onUpdateRenderCoords?: (coords: BigTradesRenderHitItem[]) => void;
  width: number;
  height: number;
}

function hexToRgba(hex: string, alpha: number): string {
  const clean = (hex || '#38bdf8').replace('#', '');
  if (clean.length === 3) {
    const r = parseInt(clean[0] + clean[0], 16);
    const g = parseInt(clean[1] + clean[1], 16);
    const b = parseInt(clean[2] + clean[2], 16);
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }
  if (clean.length === 6) {
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }
  return `rgba(56, 189, 248, ${alpha})`;
}

function formatCompactQty(qty: number): string {
  if (!Number.isFinite(qty) || qty <= 0) return '';
  if (qty >= 1_000_000) return `${(qty / 1_000_000).toFixed(1)}M`;
  if (qty >= 10_000) return `${Math.round(qty / 1000)}K`;
  if (qty >= 1000) return `${(qty / 1000).toFixed(1)}K`;
  if (qty >= 100) return Math.round(qty).toString();
  if (qty >= 10) return qty.toFixed(1).replace(/\.0$/, '');
  return qty.toFixed(2).replace(/\.?0+$/, '');
}

const BigTradesCanvasComponent: React.FC<BigTradesCanvasProps> = ({
  chart,
  series,
  engine,
  timeframe,
  enabled,
  subscribeChartRender,
  onUpdateRenderCoords,
  width,
  height,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const animFrameRef = useRef<number | null>(null);
  const isDirtyRef = useRef<boolean>(true);
  const capability = engine.getCapabilityInfo();

  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas || !chart || !series || width <= 0 || height <= 0) {
      return;
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2.0);
    if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
    }

    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, width, height);

    const activeSettings: BigTradeInstrumentSettings = engine.getActiveSettings();
    const isAnyActive = enabled && (activeSettings.enabled || activeSettings.volumeDotsEnabled);
    const cap = engine.getCapabilityInfo();

    if (!isAnyActive || !cap.supportsBigTrades) {
      onUpdateRenderCoords?.([]);
      ctx.restore();
      return;
    }

    const timeScale = chart.timeScale();
    const visibleRange = timeScale.getVisibleRange();
    let tFromSec = 0;
    let tToSec = 0;
    if (visibleRange) {
      tFromSec = typeof visibleRange.from === 'number'
        ? visibleRange.from
        : (visibleRange.from as any)?.timestamp || 0;
      tToSec = typeof visibleRange.to === 'number'
        ? visibleRange.to
        : (visibleRange.to as any)?.timestamp || 0;
    }
    if (!tFromSec || !tToSec || tToSec <= tFromSec) {
      const nowSec = Math.floor(Date.now() / 1000);
      tFromSec = nowSec - 3600;
      tToSec = nowSec + 300;
    }

    const tfSec = TIMEFRAME_SECONDS[timeframe] || 60;
    const barSpacing = Math.max(2, width / Math.max(10, (tToSec - tFromSec) / tfSec));

    const timeToX = (tsMs: number): number => {
      const tsSec = tsMs / 1000;
      const barSec = Math.floor(tsSec / tfSec) * tfSec;
      const direct = timeScale.timeToCoordinate(barSec as any);
      if (direct !== null) {
        // Place at exact intra-bar fraction when zoomed in for 1m executions visible inside 15m/1h bars
        if (barSpacing >= 14) {
          const frac = (tsSec - barSec) / tfSec - 0.5;
          return direct + frac * Math.min(barSpacing * 0.72, 24);
        }
        return direct;
      }
      const nextDirect = timeScale.timeToCoordinate((barSec + tfSec) as any);
      if (nextDirect !== null) {
        return nextDirect - barSpacing;
      }
      return ((tsSec - tFromSec) / Math.max(1, tToSec - tFromSec)) * width;
    };

    const priceToY = (price: number): number => {
      const coord = series.priceToCoordinate(price);
      return coord !== null ? coord : -9999;
    };

    const hitItems: BigTradesRenderHitItem[] = [];
    const padWindowMs = tfSec * 4000;
    const fromMs = tFromSec * 1000 - padWindowMs;
    const toMs = tToSec * 1000 + padWindowMs;

    // 1. Optional Bookmap-Style Zoom-Aware Volume Dots (drawn behind headline Big Trades bubbles)
    if (activeSettings.volumeDotsEnabled) {
      const visiblePriceTop = series.coordinateToPrice(0);
      const visiblePriceBottom = series.coordinateToPrice(height);
      const priceSpan =
        visiblePriceTop !== null && visiblePriceBottom !== null
          ? Math.abs(visiblePriceTop - visiblePriceBottom)
          : 100;

      // Zoom-aware bucket sizes tied directly to screen pixels
      const targetHorizontalPx = Math.max(18, Math.min(44, barSpacing * 1.15));
      const barsPerBucket = Math.max(1, Math.round(targetHorizontalPx / Math.max(2, barSpacing)));
      const timeBucketMs = tfSec * 1000 * barsPerBucket;
      const priceBucketSize = Math.max(0.0001, priceSpan / Math.max(12, Math.floor(height / 24)));

      const dots = engine.getVolumeDotBuckets(fromMs, toMs, timeBucketMs, priceBucketSize, activeSettings);
      let maxDotVol = 1;
      for (const d of dots) {
        if (d.totalQty > maxDotVol) maxDotVol = d.totalQty;
      }

      for (const dot of dots) {
        const cx = timeToX(dot.timestamp + timeBucketMs * 0.5);
        const cy = priceToY(dot.price);
        if (cx < -40 || cx > width + 40 || cy < -40 || cy > height + 40) continue;

        const norm = Math.sqrt(dot.totalQty / Math.max(0.0001, maxDotVol));
        const r = Math.max(4, Math.min(26, (5 + norm * 16) * activeSettings.volumeDotsSizeScale));
        const alpha = activeSettings.volumeDotsOpacity;

        ctx.save();
        if (activeSettings.volumeDotsDrawingType === 'split') {
          const buyFrac = dot.buyRatio;
          const sellFrac = dot.sellRatio;
          // Left: Sell (bid aggressor), Right: Buy (ask aggressor) proportional fill
          ctx.beginPath();
          ctx.arc(cx, cy, r, Math.PI * 0.5, Math.PI * 1.5);
          ctx.closePath();
          ctx.fillStyle = hexToRgba(activeSettings.bidColor, alpha * (0.4 + sellFrac * 0.55));
          ctx.fill();

          ctx.beginPath();
          ctx.arc(cx, cy, r, -Math.PI * 0.5, Math.PI * 0.5);
          ctx.closePath();
          ctx.fillStyle = hexToRgba(activeSettings.askColor, alpha * (0.4 + buyFrac * 0.55));
          ctx.fill();

          ctx.beginPath();
          ctx.arc(cx, cy, r, 0, Math.PI * 2);
          ctx.strokeStyle = dot.dominantSide === 'buy' ? activeSettings.askColor : activeSettings.bidColor;
          ctx.lineWidth = 1.25;
          ctx.stroke();
        } else if (activeSettings.volumeDotsDrawingType === 'pie') {
          const total = Math.max(1e-9, dot.buyQty + dot.sellQty + dot.unknownQty);
          let start = -Math.PI / 2;
          const slices = [
            { val: dot.buyQty, color: activeSettings.askColor },
            { val: dot.sellQty, color: activeSettings.bidColor },
            { val: dot.unknownQty, color: activeSettings.unknownColor },
          ];
          for (const sl of slices) {
            if (sl.val <= 0) continue;
            const angle = (sl.val / total) * Math.PI * 2;
            ctx.beginPath();
            ctx.moveTo(cx, cy);
            ctx.arc(cx, cy, r, start, start + angle);
            ctx.closePath();
            ctx.fillStyle = hexToRgba(sl.color, alpha);
            ctx.fill();
            start += angle;
          }
          ctx.beginPath();
          ctx.arc(cx, cy, r, 0, Math.PI * 2);
          ctx.strokeStyle = 'rgba(255,255,255,0.45)';
          ctx.lineWidth = 1;
          ctx.stroke();
        } else {
          // Gradient blend weighted by aggressor buy ratio
          const grad = ctx.createRadialGradient(cx - r * 0.25, cy - r * 0.25, r * 0.1, cx, cy, r);
          const col =
            dot.dominantSide === 'buy'
              ? activeSettings.askColor
              : dot.dominantSide === 'sell'
                ? activeSettings.bidColor
                : activeSettings.unknownColor;
          grad.addColorStop(0, hexToRgba('#ffffff', alpha * 0.65));
          grad.addColorStop(0.55, hexToRgba(col, alpha * 0.85));
          grad.addColorStop(1, hexToRgba(col, alpha * 0.25));
          ctx.beginPath();
          ctx.arc(cx, cy, r, 0, Math.PI * 2);
          ctx.fillStyle = grad;
          ctx.fill();
          ctx.strokeStyle = hexToRgba(col, Math.min(1, alpha + 0.15));
          ctx.lineWidth = 1.25;
          ctx.stroke();
        }

        if (r >= 10) {
          ctx.font = 'bold 9px Inter, monospace';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillStyle = '#f8fafc';
          ctx.fillText(formatCompactQty(dot.totalQty), cx, cy);
        }
        ctx.restore();

        hitItems.push({ kind: 'volume_dot', dot, cx, cy, radius: r });
      }
    }

    // 2. Qualifying Big Trade Events (no horizontal extension lines on chart)
    const events = activeSettings.enabled
      ? engine.getVisibleEvents(fromMs, toMs, activeSettings, {
          pixelsPerBar: barSpacing,
          candleIntervalMs: tfSec * 1000,
        })
      : [];

    // 2B. Collision-aware screen layout + render Big Trade bubbles/shapes
    const placed: Array<{ cx: number; cy: number; r: number }> = [];
    for (const ev of events) {
      const rawX = timeToX(ev.timestamp);
      const rawY = priceToY(ev.price);
      if (rawX < -50 || rawX > width + 50 || rawY < -50 || rawY > height + 50) continue;

      const r = engine.calculateBubbleRadiusPx(ev.quantity, events, activeSettings);

      // Gentle bounded visual collision nudging (max 10px offset; underlying event price & time remain exact)
      let cx = rawX;
      let cy = rawY;
      for (let attempt = 0; attempt < 3; attempt++) {
        let nudged = false;
        for (const p of placed) {
          const dx = cx - p.cx;
          const dy = cy - p.cy;
          const dist = Math.hypot(dx, dy);
          const minDist = (r + p.r) * 0.52;
          if (dist < minDist) {
            const angle = dist > 0.5 ? Math.atan2(dy, dx) : (attempt % 2 === 0 ? -Math.PI / 2 : Math.PI / 2);
            const step = Math.min(6, (minDist - dist) * 0.65);
            cx += Math.cos(angle) * step;
            cy += Math.sin(angle) * step;
            nudged = true;
          }
        }
        if (!nudged) break;
      }
      // Clamp visual nudge within 10px of exact event anchor
      const anchorDist = Math.hypot(cx - rawX, cy - rawY);
      if (anchorDist > 10) {
        const k = 10 / anchorDist;
        cx = rawX + (cx - rawX) * k;
        cy = rawY + (cy - rawY) * k;
      }
      placed.push({ cx, cy, r });

      const baseColor =
        ev.side === 'buy'
          ? activeSettings.askColor
          : ev.side === 'sell'
            ? activeSettings.bidColor
            : activeSettings.unknownColor;

      const shape =
        activeSettings.markerStyleMode === 'auto'
          ? ev.markerShape
          : activeSettings.markerStyleMode;

      ctx.save();
      if (anchorDist > 3.5) {
        // Hairline pin back to exact price/timestamp anchor
        ctx.beginPath();
        ctx.strokeStyle = hexToRgba(baseColor, 0.5);
        ctx.lineWidth = 1;
        ctx.moveTo(rawX, rawY);
        ctx.lineTo(cx, cy);
        ctx.stroke();
      }

      if (shape === 'square') {
        // MBO Passive Resting Order (only when genuine MBO feed exists)
        const s = r * 1.65;
        if (!activeSettings.hollowMarkers) {
          ctx.fillStyle = hexToRgba(baseColor, activeSettings.opacity * 0.68);
          ctx.fillRect(cx - s / 2, cy - s / 2, s, s);
        }
        ctx.strokeStyle = baseColor;
        ctx.lineWidth = Math.max(1.5, activeSettings.borderWidth);
        ctx.strokeRect(cx - s / 2, cy - s / 2, s, s);
      } else if (shape === 'diamond') {
        // MBO Aggressive Liquidity Consuming Order (only when genuine MBO feed exists)
        const d = r * 1.15;
        ctx.beginPath();
        ctx.moveTo(cx, cy - d);
        ctx.lineTo(cx + d, cy);
        ctx.lineTo(cx, cy + d);
        ctx.lineTo(cx - d, cy);
        ctx.closePath();
        if (!activeSettings.hollowMarkers) {
          ctx.fillStyle = hexToRgba(baseColor, activeSettings.opacity * 0.72);
          ctx.fill();
        }
        ctx.strokeStyle = baseColor;
        ctx.lineWidth = Math.max(1.5, activeSettings.borderWidth);
        ctx.stroke();
      } else {
        // Circular / Cumulative Big Trade bubble (Reference Images 1 & 2 look)
        if (!activeSettings.hollowMarkers) {
          const fillAlpha = shape === 'circle' ? activeSettings.opacity * 0.42 : activeSettings.opacity * 0.65;
          const grad = ctx.createRadialGradient(cx - r * 0.25, cy - r * 0.25, r * 0.1, cx, cy, r);
          grad.addColorStop(0, hexToRgba('#ffffff', Math.min(0.45, fillAlpha * 0.55)));
          grad.addColorStop(0.55, hexToRgba(baseColor, fillAlpha));
          grad.addColorStop(1, hexToRgba(baseColor, fillAlpha * 0.75));
          ctx.beginPath();
          ctx.arc(cx, cy, r, 0, Math.PI * 2);
          ctx.fillStyle = grad;
          ctx.fill();
        }

        // Crisp glowing outer ring
        ctx.shadowColor = baseColor;
        ctx.shadowBlur = activeSettings.hollowMarkers ? 8 : 5;
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.strokeStyle = hexToRgba(baseColor, activeSettings.hollowMarkers ? 0.96 : 0.9);
        ctx.lineWidth = Math.max(1.2, activeSettings.borderWidth);
        ctx.stroke();
        ctx.shadowBlur = 0;

        // Subtle inner ring cue for Cumulative aggregated executions
        if (shape === 'circle' && ev.executionCount > 1 && r >= 8) {
          ctx.beginPath();
          ctx.arc(cx, cy, Math.max(3, r - 3), 0, Math.PI * 2);
          ctx.strokeStyle = hexToRgba('#ffffff', 0.45);
          ctx.lineWidth = 0.85;
          ctx.stroke();
        }
      }

      // Numerical volume label
      if (activeSettings.showNumericalValues && r >= 9) {
        const label = formatCompactQty(ev.quantity);
        if (label) {
          const fontSize = Math.max(9, Math.min(12, Math.round(r * 0.66)));
          ctx.font = `700 ${fontSize}px Inter, -apple-system, monospace`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.strokeStyle = 'rgba(2, 6, 23, 0.85)';
          ctx.lineWidth = 2.5;
          ctx.strokeText(label, cx, cy);
          ctx.fillStyle = '#f8fafc';
          ctx.fillText(label, cx, cy);
        }
      }
      ctx.restore();

      hitItems.push({ kind: 'event', event: ev, cx, cy, radius: r });
    }

    onUpdateRenderCoords?.(hitItems);
    ctx.restore();
  }, [chart, series, engine, timeframe, enabled, width, height, onUpdateRenderCoords]);

  useEffect(() => {
    isDirtyRef.current = true;
    const unsubEngine = engine.subscribe(() => {
      isDirtyRef.current = true;
    });
    const unsubChart = subscribeChartRender
      ? subscribeChartRender(() => {
          isDirtyRef.current = true;
        })
      : undefined;

    let active = true;
    const loop = () => {
      if (!active) return;
      if (isDirtyRef.current) {
        isDirtyRef.current = false;
        draw();
      }
      animFrameRef.current = requestAnimationFrame(loop);
    };
    animFrameRef.current = requestAnimationFrame(loop);

    return () => {
      active = false;
      unsubEngine();
      unsubChart?.();
      if (animFrameRef.current !== null) cancelAnimationFrame(animFrameRef.current);
    };
  }, [engine, subscribeChartRender, draw]);

  const showUnavailableNotice = enabled && !capability.supportsBigTrades;

  return (
    <>
      <canvas
        ref={canvasRef}
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          width: `${width}px`,
          height: `${height}px`,
          pointerEvents: 'none',
          zIndex: 6,
        }}
      />
      {showUnavailableNotice && (
        <div
          style={{
            position: 'absolute',
            top: 44,
            left: 12,
            zIndex: 25,
            maxWidth: 360,
            padding: '7px 11px',
            borderRadius: 6,
            background: 'rgba(15, 23, 42, 0.9)',
            border: '1px solid rgba(251, 191, 36, 0.4)',
            color: '#fde68a',
            fontSize: 11,
            lineHeight: 1.4,
            pointerEvents: 'none',
            boxShadow: '0 4px 16px rgba(0,0,0,0.45)',
          }}
        >
          <div style={{ fontWeight: 700, letterSpacing: '0.03em', marginBottom: 2 }}>
            BIG TRADES: {capability.status} ({capability.canonicalSymbol})
          </div>
          <div style={{ color: '#cbd5e1', fontSize: 10.5 }}>{capability.reason}</div>
        </div>
      )}
    </>
  );
};

export const BigTradesCanvas = React.memo(BigTradesCanvasComponent);
