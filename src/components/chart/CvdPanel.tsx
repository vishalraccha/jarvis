/**
 * JARVIS Independent Cumulative Volume Delta (CVD) Bottom Chart Panel
 * Aligned 1:1 with main chart's timeScale().
 * Renders Line, Bars, and true CVD OHLC Candles, Split Buy/Sell modes,
 * Reference Levels, Divergence segments, Compact Stats HUD, and Hover Tooltip.
 */

import React, { useEffect, useRef, useState, useCallback } from 'react';
import { IChartApi } from 'lightweight-charts';
import {
  Activity,
  ChevronDown,
  ChevronUp,
  RotateCcw,
  Settings,
  X,
  AlertTriangle,
  TrendingUp,
  TrendingDown,
} from 'lucide-react';
import { CvdEngine } from '../../services/cvd/CvdEngine';
import {
  CvdDivergenceSignal,
  CvdIntervalBar,
  CvdSettings,
  CvdVisualizationMode,
} from '../../types/cvd';
import { formatQuantity, formatTimeShort } from '../../utils/formatters';

interface CvdPanelProps {
  chart: IChartApi | null;
  cvdEngine: CvdEngine;
  settings: CvdSettings;
  onUpdateSettings: (patch: Partial<CvdSettings>) => void;
  onOpenSettings?: () => void;
  onClose?: () => void;
  subscribeChartRender?: (cb: () => void) => () => void;
  width: number;
  bottomOffsetPx?: number;
}

function formatCvdVal(v: number, compact: boolean): string {
  if (!Number.isFinite(v)) return '0';
  const abs = Math.abs(v);
  const sign = v > 0 ? '+' : v < 0 ? '-' : '';
  if (compact || abs >= 1000) {
    if (abs >= 1_000_000) return `${sign}${(abs / 1_000_000).toFixed(2)}M`;
    if (abs >= 1_000) return `${sign}${(abs / 1_000).toFixed(1)}K`;
  }
  if (abs >= 100) return `${sign}${Math.round(abs)}`;
  if (abs >= 10) return `${sign}${abs.toFixed(1)}`;
  return `${sign}${abs.toFixed(2)}`;
}

const CvdPanelComponent: React.FC<CvdPanelProps> = ({
  chart,
  cvdEngine,
  settings,
  onUpdateSettings,
  onOpenSettings,
  onClose,
  subscribeChartRender,
  width,
  bottomOffsetPx = 0,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const isDirtyRef = useRef<boolean>(true);
  const isResizingRef = useRef<boolean>(false);
  const resizeStartYRef = useRef<number>(0);
  const resizeStartHRef = useRef<number>(settings.panelHeightPx || 165);
  const renderedBarsRef = useRef<Array<{ bar: CvdIntervalBar; cx: number }>>([]);
  const [hoveredBarInfo, setHoveredBarInfo] = useState<{
    bar: CvdIntervalBar;
    x: number;
    y: number;
  } | null>(null);
  const [, setStatsVersion] = useState(0);

  const isMinimized = Boolean(settings.panelMinimized);
  const panelHeight = isMinimized ? 34 : Math.max(115, Math.min(340, settings.panelHeightPx || 165));
  const headerHeight = 34;
  const drawHeight = Math.max(40, panelHeight - headerHeight);

  useEffect(() => {
    isDirtyRef.current = true;
  }, [chart, cvdEngine, settings, isMinimized, panelHeight, width]);

  useEffect(() => {
    const unsubEngine = cvdEngine.subscribe(() => {
      isDirtyRef.current = true;
      setStatsVersion((v) => (v + 1) % 10000);
    });
    const unsubChart = subscribeChartRender
      ? subscribeChartRender(() => {
          isDirtyRef.current = true;
        })
      : undefined;

    return () => {
      unsubEngine();
      unsubChart?.();
    };
  }, [cvdEngine, subscribeChartRender]);

  useEffect(() => {
    if (!chart) return;
    const markDirty = () => {
      isDirtyRef.current = true;
      const range = chart.timeScale().getVisibleRange();
      if (range && typeof range.from === 'number') {
        cvdEngine.setVisibleRangeStart(range.from);
      }
    };
    chart.timeScale().subscribeVisibleLogicalRangeChange(markDirty);
    chart.timeScale().subscribeVisibleTimeRangeChange(markDirty);
    return () => {
      chart.timeScale().unsubscribeVisibleLogicalRangeChange(markDirty);
      chart.timeScale().unsubscribeVisibleTimeRangeChange(markDirty);
    };
  }, [chart, cvdEngine]);

  // Drag-resize panel height smoothly
  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      if (!isResizingRef.current) return;
      const dy = resizeStartYRef.current - e.clientY;
      const nextH = Math.max(115, Math.min(340, Math.round(resizeStartHRef.current + dy)));
      onUpdateSettings({ panelHeightPx: nextH });
    };
    const onUp = () => {
      isResizingRef.current = false;
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [onUpdateSettings]);

  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas || !chart || width <= 0 || isMinimized) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2.0);
    if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(drawHeight * dpr)) {
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(drawHeight * dpr);
    }

    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, width, drawHeight);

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

    const cap = cvdEngine.getCapabilityInfo();
    if (cap.classificationMethod === 'unavailable') {
      renderedBarsRef.current = [];
      ctx.restore();
      return;
    }

    const allBars = cvdEngine.getBars();
    if (allBars.length === 0) {
      renderedBarsRef.current = [];
      ctx.restore();
      return;
    }

    const visBars =
      tFromSec > 0 && tToSec > tFromSec
        ? allBars.filter((b) => b.timeSec >= tFromSec - 3600 && b.timeSec <= tToSec + 3600)
        : allBars;

    const plotBars = visBars.length > 0 ? visBars : allBars.slice(-80);
    const axisReservePx = 62;
    const plotWidth = Math.max(60, width - axisReservePx);
    const timeSpan = Math.max(60, (tToSec > tFromSec ? tToSec - tFromSec : plotBars[plotBars.length - 1].timeSec - plotBars[0].timeSec + 60));

    const timeToX = (tSec: number): number => {
      const c = timeScale.timeToCoordinate(tSec as any);
      if (c !== null) return c;
      const startSec = tFromSec > 0 ? tFromSec : plotBars[0].timeSec;
      return ((tSec - startSec) / timeSpan) * plotWidth;
    };

    // Precompute QuantAlgo-style detrended Oscillator + Signal EMA for Line mode
    const nBars = plotBars.length;
    const oscValues = new Array<number>(nBars).fill(0);
    const sigValues = new Array<number>(nBars).fill(0);
    {
      const basePeriod = Math.max(10, Math.min(34, (settings.smoothingPeriod || 6) * 3));
      const baseK = 2 / (basePeriod + 1);
      const sigPeriod = Math.max(3, Math.min(12, settings.smoothingPeriod || 6));
      const sigK = 2 / (sigPeriod + 1);
      let emaBase = plotBars[0].cvdClose;
      let emaSig = 0;
      for (let i = 0; i < nBars; i++) {
        const b = plotBars[i];
        if (i === 0 || b.resetOccurred) {
          emaBase = b.cvdClose;
          oscValues[i] = b.delta;
          emaSig = oscValues[i] * 0.5;
          sigValues[i] = emaSig;
        } else {
          emaBase = b.cvdClose * baseK + emaBase * (1 - baseK);
          oscValues[i] = b.cvdClose - emaBase;
          emaSig = oscValues[i] * sigK + emaSig * (1 - sigK);
          sigValues[i] = emaSig;
        }
      }
    }

    // Determine Y-range across active display mode
    let yMin = Infinity;
    let yMax = -Infinity;
    const isSplit = settings.splitMode !== 'combined';

    for (let i = 0; i < nBars; i++) {
      const b = plotBars[i];
      if (isSplit) {
        yMin = Math.min(yMin, 0, b.cumBuyVolume, -b.cumSellVolume, b.cvdClose);
        yMax = Math.max(yMax, 0, b.cumBuyVolume, -b.cumSellVolume, b.cvdClose);
      } else if (settings.visualizationMode === 'candles') {
        yMin = Math.min(yMin, b.cvdLow);
        yMax = Math.max(yMax, b.cvdHigh);
      } else if (settings.visualizationMode === 'bars') {
        yMin = Math.min(yMin, 0, b.delta);
        yMax = Math.max(yMax, 0, b.delta);
      } else {
        yMin = Math.min(yMin, 0, oscValues[i], sigValues[i]);
        yMax = Math.max(yMax, 0, oscValues[i], sigValues[i]);
      }
    }

    if (settings.includeZero || settings.visualizationMode !== 'candles') {
      yMin = Math.min(yMin, 0);
      yMax = Math.max(yMax, 0);
    }
    if (settings.showReferenceLevels && settings.visualizationMode === 'candles' && settings.customReferenceLevel !== null) {
      yMin = Math.min(yMin, settings.customReferenceLevel);
      yMax = Math.max(yMax, settings.customReferenceLevel);
    }
    if (settings.symmetricalScale) {
      const m = Math.max(Math.abs(yMin), Math.abs(yMax), 1e-6);
      yMin = -m;
      yMax = m;
    }

    if (!Number.isFinite(yMin) || !Number.isFinite(yMax) || yMax === yMin) {
      yMin = -1;
      yMax = 1;
    }
    const pad = (yMax - yMin) * 0.14;
    yMin -= pad;
    yMax += pad;

    const topPad = 10;
    const botPad = 24; // leave clean breathing room at bottom-center for HIGH/LOW directional readout
    const plotH = Math.max(20, drawHeight - topPad - botPad);
    const valToY = (v: number): number => topPad + ((yMax - v) / Math.max(1e-9, yMax - yMin)) * plotH;

    // 1. Grid + Zero Line
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.08)';
    ctx.lineWidth = 1;
    for (let g = 0; g <= 2; g++) {
      const gy = topPad + (g / 2) * plotH;
      ctx.beginPath();
      ctx.moveTo(0, gy);
      ctx.lineTo(plotWidth, gy);
      ctx.stroke();
    }

    if (settings.showZeroLine && yMin <= 0 && yMax >= 0) {
      const y0 = valToY(0);
      ctx.save();
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.48)';
      ctx.beginPath();
      ctx.moveTo(0, y0);
      ctx.lineTo(plotWidth, y0);
      ctx.stroke();
      ctx.restore();
    }

    // 2. Reference Levels (Session Hi / Lo / Prev Session Close / Custom - only meaningful in Candles/Cumulative scale)
    const summary = cvdEngine.getAnalyticsSummary();
    if (settings.showReferenceLevels && settings.visualizationMode === 'candles') {
      const drawRefLine = (val: number | null, color: string, label: string) => {
        if (val === null || val < yMin || val > yMax) return;
        const ry = valToY(val);
        ctx.save();
        ctx.setLineDash([2, 4]);
        ctx.strokeStyle = color;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(0, ry);
        ctx.lineTo(plotWidth, ry);
        ctx.stroke();
        ctx.fillStyle = color;
        ctx.font = '600 9px Inter, monospace';
        ctx.textAlign = 'left';
        ctx.fillText(`${label}: ${formatCvdVal(val, settings.compactScale)}`, 6, Math.max(10, ry - 3));
        ctx.restore();
      };
      drawRefLine(summary.sessionCvdHigh, 'rgba(16, 185, 129, 0.45)', 'Sess Hi');
      drawRefLine(summary.sessionCvdLow, 'rgba(244, 63, 94, 0.45)', 'Sess Lo');
      drawRefLine(summary.previousSessionCvdClose, 'rgba(250, 204, 21, 0.5)', 'Prev Close');
      if (settings.customReferenceLevel !== null) {
        drawRefLine(settings.customReferenceLevel, 'rgba(56, 189, 248, 0.65)', 'Level');
      }
    }

    // Clip chart area
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, plotWidth, drawHeight);
    ctx.clip();

    const hitList: Array<{ bar: CvdIntervalBar; cx: number }> = [];
    const points: Array<{ x: number; yClose: number; yOsc: number; ySig: number; yDelta: number; osc: number; b: CvdIntervalBar }> = [];
    for (let i = 0; i < plotBars.length; i++) {
      const b = plotBars[i];
      const cx = timeToX(b.timeSec);
      const yClose = valToY(b.cvdClose);
      const yOsc = valToY(oscValues[i]);
      const ySig = valToY(sigValues[i]);
      const yDelta = valToY(b.delta);
      points.push({ x: cx, yClose, yOsc, ySig, yDelta, osc: oscValues[i], b });
      hitList.push({ bar: b, cx });

      // Session reset vertical dashed marker
      if (b.resetOccurred && cx >= 0 && cx <= plotWidth) {
        ctx.save();
        ctx.setLineDash([3, 3]);
        ctx.strokeStyle = 'rgba(56, 189, 248, 0.38)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(cx, 0);
        ctx.lineTo(cx, drawHeight);
        ctx.stroke();
        ctx.restore();
      }
    }
    renderedBarsRef.current = hitList;

    const estBarW =
      points.length >= 2
        ? Math.max(2, Math.min(18, Math.abs(points[1].x - points[0].x) * 0.65))
        : 6;
    const barW = settings.barWidthPx > 0 ? settings.barWidthPx : estBarW;

    // 3. Optional Split Buyers / Sellers Visualization
    if (settings.splitMode === 'split_lines') {
      // Cumulative Buy Line (Emerald)
      ctx.beginPath();
      ctx.strokeStyle = '#10b981';
      ctx.lineWidth = Math.max(1.2, settings.lineWidth * 0.85);
      points.forEach((p, i) => {
        const py = valToY(p.b.cumBuyVolume);
        if (i === 0) ctx.moveTo(p.x, py);
        else ctx.lineTo(p.x, py);
      });
      ctx.stroke();

      // Negative Cumulative Sell Line (Rose)
      ctx.beginPath();
      ctx.strokeStyle = '#f43f5e';
      ctx.lineWidth = Math.max(1.2, settings.lineWidth * 0.85);
      points.forEach((p, i) => {
        const py = valToY(-p.b.cumSellVolume);
        if (i === 0) ctx.moveTo(p.x, py);
        else ctx.lineTo(p.x, py);
      });
      ctx.stroke();
    } else if (settings.splitMode === 'split_histogram') {
      const y0 = valToY(0);
      for (const p of points) {
        const yBuy = valToY(p.b.cumBuyVolume);
        const ySell = valToY(-p.b.cumSellVolume);
        ctx.fillStyle = 'rgba(16, 185, 129, 0.45)';
        ctx.fillRect(p.x - barW / 2, yBuy, barW, Math.max(1, y0 - yBuy));
        ctx.fillStyle = 'rgba(244, 63, 94, 0.45)';
        ctx.fillRect(p.x - barW / 2, y0, barW, Math.max(1, ySell - y0));
      }
    }

    // 4. Main Visualization Mode (Line / Bars / Candles)
    if (settings.visualizationMode === 'candles') {
      for (const p of points) {
        const yO = valToY(p.b.cvdOpen);
        const yC = valToY(p.b.cvdClose);
        const yH = valToY(p.b.cvdHigh);
        const yL = valToY(p.b.cvdLow);
        const isUp = p.b.cvdClose >= p.b.cvdOpen;
        const col = p.b.cvdClose === p.b.cvdOpen
          ? settings.neutralColor
          : isUp
            ? settings.positiveColor
            : settings.negativeColor;

        // Wick
        ctx.strokeStyle = col;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(p.x, yH);
        ctx.lineTo(p.x, yL);
        ctx.stroke();

        // Body
        const bodyTop = Math.min(yO, yC);
        const bodyH = Math.max(1.5, Math.abs(yC - yO));
        ctx.fillStyle = col;
        ctx.fillRect(p.x - barW / 2, bodyTop, barW, bodyH);
      }
    } else if (settings.visualizationMode === 'bars') {
      // INTERVAL DELTA HISTOGRAM (Positive green UP from 0.0, Negative crimson DOWN from 0.0)
      const y0 = valToY(0);
      const histW = Math.max(1.8, Math.min(10, barW * 0.72));
      for (let i = 0; i < points.length; i++) {
        const p = points[i];
        const col =
          p.b.delta > 0
            ? '#00d98b'
            : p.b.delta < 0
              ? '#ef4444'
              : settings.neutralColor;
        const barTop = p.b.delta >= 0 ? p.yDelta : y0;
        const barH = p.b.delta === 0 ? 1 : Math.max(1.5, Math.abs(y0 - p.yDelta));
        ctx.fillStyle = col;
        ctx.fillRect(p.x - histW / 2, barTop, histW, barH);
      }
    } else {
      // QUANTALGO-STYLE CVD OSCILLATOR LINE + SIGNAL RIBBON CLOUD
      if (points.length >= 2) {
        // 1) Translucent cloud fill between Oscillator and Signal EMA
        for (let i = 1; i < points.length; i++) {
          const p0 = points[i - 1];
          const p1 = points[i];
          if (p1.b.resetOccurred) continue;
          const isBull = p1.osc >= sigValues[i];
          ctx.beginPath();
          ctx.moveTo(p0.x, p0.yOsc);
          ctx.lineTo(p1.x, p1.yOsc);
          ctx.lineTo(p1.x, p1.ySig);
          ctx.lineTo(p0.x, p0.ySig);
          ctx.closePath();
          ctx.fillStyle = isBull ? 'rgba(0, 217, 139, 0.28)' : 'rgba(239, 68, 68, 0.30)';
          ctx.fill();
        }

        // 2) Thin silver Signal EMA boundary curve
        ctx.save();
        ctx.beginPath();
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.58)';
        ctx.lineWidth = 1.1;
        for (let i = 0; i < points.length; i++) {
          if (i === 0 || points[i].b.resetOccurred) ctx.moveTo(points[i].x, points[i].ySig);
          else ctx.lineTo(points[i].x, points[i].ySig);
        }
        ctx.stroke();
        ctx.restore();

        // 3) Crisp Oscillator main line (emerald above/rising, crimson below/falling)
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.lineWidth = Math.max(1.6, settings.lineWidth);
        for (let i = 1; i < points.length; i++) {
          const p0 = points[i - 1];
          const p1 = points[i];
          if (p1.b.resetOccurred) continue;
          const isBull = p1.osc >= sigValues[i];
          const col =
            p1.osc === 0 && p0.osc === 0
              ? settings.neutralColor
              : isBull
                ? '#00e5a0'
                : '#ef4444';
          ctx.beginPath();
          ctx.strokeStyle = col;
          ctx.moveTo(p0.x, p0.yOsc);
          ctx.lineTo(p1.x, p1.yOsc);
          ctx.stroke();
        }
      }
    }

    // 5. Render Non-Repainting Divergence Segments & Labels (mapped to active mode Y-coordinates)
    if (settings.divergenceEnabled) {
      const findNearestY = (tSec: number, rawCvd: number): number => {
        if (settings.visualizationMode === 'candles' || isSplit) return valToY(rawCvd);
        let bestIdx = 0;
        let bestDiff = Infinity;
        for (let i = 0; i < points.length; i++) {
          const d = Math.abs(points[i].b.timeSec - tSec);
          if (d < bestDiff) {
            bestDiff = d;
            bestIdx = i;
          }
        }
        return settings.visualizationMode === 'bars'
          ? points[bestIdx].yDelta
          : points[bestIdx].yOsc;
      };

      const divs: CvdDivergenceSignal[] = cvdEngine.getDivergences();
      for (const sig of divs) {
        const x1 = timeToX(sig.swing1TimeSec);
        const x2 = timeToX(sig.swing2TimeSec);
        if (x2 < -30 || x1 > plotWidth + 30) continue;
        const y1 = findNearestY(sig.swing1TimeSec, sig.cvd1);
        const y2 = findNearestY(sig.swing2TimeSec, sig.cvd2);
        const isBull = sig.type.includes('bullish');
        const col = isBull ? '#22c55e' : '#ef4444';

        ctx.save();
        if (sig.status === 'DEVELOPING') {
          ctx.setLineDash([4, 3]);
        }
        ctx.strokeStyle = col;
        ctx.lineWidth = 1.75;
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();
        ctx.setLineDash([]);

        // Swing anchor circles
        for (const [px, py] of [[x1, y1], [x2, y2]]) {
          ctx.beginPath();
          ctx.arc(px, py, 3.2, 0, Math.PI * 2);
          ctx.fillStyle = col;
          ctx.fill();
        }

        const badge = sig.status === 'DEVELOPING'
          ? `${isBull ? 'BULL DIV' : 'BEAR DIV'} (DEVELOPING)`
          : isBull
            ? 'POTENTIAL BULLISH DIV'
            : 'POTENTIAL BEARISH DIV';
        ctx.font = 'bold 9.5px Inter, sans-serif';
        ctx.fillStyle = col;
        ctx.textAlign = 'center';
        ctx.fillText(badge, Math.max(60, Math.min(plotWidth - 60, x2)), isBull ? Math.min(drawHeight - 26, y2 + 12) : Math.max(11, y2 - 6));
        ctx.restore();
      }
    }

    ctx.restore(); // unclip plot area

    // 6. Right-Side Scale Strip aligned with Main Chart Price Axis
    ctx.fillStyle = 'rgba(10, 14, 24, 0.92)';
    ctx.fillRect(plotWidth, 0, axisReservePx, drawHeight);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
    ctx.beginPath();
    ctx.moveTo(plotWidth, 0);
    ctx.lineTo(plotWidth, drawHeight);
    ctx.stroke();

    ctx.font = '10px Inter, monospace';
    ctx.fillStyle = '#94a3b8';
    ctx.textAlign = 'left';
    const midV = (yMin + yMax) / 2;
    ctx.fillText(formatCvdVal(yMax - pad, settings.compactScale), plotWidth + 5, 13);
    ctx.fillText(formatCvdVal(midV, settings.compactScale), plotWidth + 5, drawHeight / 2 + 3);
    ctx.fillText(formatCvdVal(yMin + pad, settings.compactScale), plotWidth + 5, drawHeight - 5);

    // Current live value badge on Y-axis (matches active visualization mode!)
    const latestVal =
      settings.visualizationMode === 'bars'
        ? plotBars[plotBars.length - 1].delta
        : settings.visualizationMode === 'line'
          ? oscValues[oscValues.length - 1]
          : plotBars[plotBars.length - 1].cvdClose;
    const latestY = Math.max(10, Math.min(drawHeight - 10, valToY(latestVal)));
    const badgeColor = latestVal >= 0 ? '#00d98b' : '#ef4444';
    ctx.fillStyle = badgeColor;
    ctx.fillRect(plotWidth + 2, latestY - 8, axisReservePx - 4, 16);
    ctx.fillStyle = '#020617';
    ctx.font = 'bold 9.5px Inter, monospace';
    ctx.fillText(formatCvdVal(latestVal, settings.compactScale), plotWidth + 5, latestY + 3);

    ctx.restore();
  }, [chart, cvdEngine, settings, isMinimized, width, drawHeight]);

  useEffect(() => {
    let active = true;
    let rafId = 0;
    const loop = () => {
      if (!active) return;
      if (isDirtyRef.current) {
        isDirtyRef.current = false;
        draw();
      }
      rafId = requestAnimationFrame(loop);
    };
    rafId = requestAnimationFrame(loop);
    return () => {
      active = false;
      cancelAnimationFrame(rafId);
    };
  }, [draw]);

  const handleCanvasMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas || renderedBarsRef.current.length === 0) return;
    const rect = canvas.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    let closest: { bar: CvdIntervalBar; dist: number } | null = null;
    for (const item of renderedBarsRef.current) {
      const dist = Math.abs(item.cx - mx);
      if (dist <= 24 && (!closest || dist < closest.dist)) {
        closest = { bar: item.bar, dist };
      }
    }
    if (closest) {
      setHoveredBarInfo({ bar: closest.bar, x: e.clientX, y: e.clientY });
    } else if (hoveredBarInfo) {
      setHoveredBarInfo(null);
    }
  };

  const cap = cvdEngine.getCapabilityInfo();
  const summary = cvdEngine.getAnalyticsSummary();
  const outlook = cvdEngine.getDirectionalOutlook();
  const divergences = cvdEngine.getDivergences();
  const latestDiv = divergences.length > 0 ? divergences[divergences.length - 1] : null;
  const isUnavailable = cap.classificationMethod === 'unavailable';
  const qualityColor =
    cap.dataQualityLabel === 'ACTUAL AGGRESSOR DATA'
      ? '#34d399'
      : cap.dataQualityLabel === 'UNAVAILABLE'
        ? '#f87171'
        : '#fbbf24';

  return (
    <div
      style={{
        position: 'absolute',
        left: 0,
        right: 0,
        bottom: bottomOffsetPx,
        height: panelHeight,
        zIndex: 14,
        background: 'rgba(8, 12, 22, 0.96)',
        borderTop: '1px solid rgba(56, 189, 248, 0.28)',
        display: 'flex',
        flexDirection: 'column',
        userSelect: 'none',
      }}
    >
      {/* Top Drag Resize Handle */}
      {!isMinimized && (
        <div
          onMouseDown={(e) => {
            isResizingRef.current = true;
            resizeStartYRef.current = e.clientY;
            resizeStartHRef.current = panelHeight;
          }}
          style={{
            position: 'absolute',
            top: -3,
            left: 0,
            right: 0,
            height: 6,
            cursor: 'ns-resize',
            zIndex: 2,
          }}
        />
      )}

      {/* Header + Compact Analytics HUD */}
      <div
        style={{
          height: headerHeight,
          padding: '0 10px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 10,
          borderBottom: isMinimized ? 'none' : '1px solid rgba(255,255,255,0.06)',
          background: 'rgba(15, 23, 42, 0.72)',
          overflowX: 'auto',
          whiteSpace: 'nowrap',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 11 }}>
          <Activity size={13} style={{ color: '#38bdf8' }} />
          <strong style={{ color: '#f8fafc', letterSpacing: '0.03em' }}>CVD</strong>

          <span
            style={{
              fontSize: 9.5,
              fontWeight: 700,
              padding: '1px 6px',
              borderRadius: 3,
              background: `${qualityColor}1a`,
              color: qualityColor,
              border: `1px solid ${qualityColor}44`,
            }}
            title={cap.reason}
          >
            {cap.dataQualityLabel}
          </span>

          <span style={{ color: '#94a3b8', fontSize: 10.5 }}>
            {cap.providerLabel} • {settings.resetMode.toUpperCase()} ({settings.lowerTimeframeResolution})
          </span>

          {!isUnavailable && (
            <>
              <span style={{ color: '#475569' }}>|</span>
              <span style={{ color: summary.currentCvd >= 0 ? '#10b981' : '#f43f5e', fontWeight: 700 }}>
                CVD: {formatCvdVal(summary.currentCvd, settings.compactScale)}
              </span>
              <span style={{ color: summary.currentIntervalDelta >= 0 ? '#34d399' : '#fb7185' }}>
                Δ: {formatCvdVal(summary.currentIntervalDelta, settings.compactScale)} ({summary.deltaPercent >= 0 ? '+' : ''}{summary.deltaPercent}%)
              </span>
              <span style={{ color: '#94a3b8' }}>
                Buy <strong style={{ color: '#10b981' }}>{formatQuantity(summary.totalBuyVolume, 2)}</strong> / Sell <strong style={{ color: '#f43f5e' }}>{formatQuantity(summary.totalSellVolume, 2)}</strong>
              </span>
              <span
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 4,
                  fontSize: 10,
                  fontWeight: 800,
                  padding: '2px 7px',
                  borderRadius: 4,
                  background:
                    outlook.bias === 'LIKELY_HIGH'
                      ? 'rgba(0, 217, 139, 0.16)'
                      : outlook.bias === 'LIKELY_LOW'
                        ? 'rgba(239, 68, 68, 0.16)'
                        : 'rgba(148, 163, 184, 0.12)',
                  color:
                    outlook.bias === 'LIKELY_HIGH'
                      ? '#34d399'
                      : outlook.bias === 'LIKELY_LOW'
                        ? '#f87171'
                        : '#cbd5e1',
                  border:
                    outlook.bias === 'LIKELY_HIGH'
                      ? '1px solid rgba(52, 211, 153, 0.4)'
                      : outlook.bias === 'LIKELY_LOW'
                        ? '1px solid rgba(248, 113, 113, 0.4)'
                        : '1px solid rgba(148, 163, 184, 0.25)',
                }}
                title={outlook.reason}
              >
                {outlook.bias === 'LIKELY_HIGH' ? (
                  <TrendingUp size={11} />
                ) : outlook.bias === 'LIKELY_LOW' ? (
                  <TrendingDown size={11} />
                ) : null}
                {outlook.headline}
              </span>
              {latestDiv && (
                <span
                  style={{
                    fontSize: 9.5,
                    fontWeight: 700,
                    padding: '1px 6px',
                    borderRadius: 3,
                    background: latestDiv.type.includes('bullish') ? 'rgba(34,197,94,0.16)' : 'rgba(239,68,68,0.16)',
                    color: latestDiv.type.includes('bullish') ? '#4ade80' : '#f87171',
                  }}
                >
                  {latestDiv.label} {latestDiv.status === 'DEVELOPING' ? '(DEV)' : ''}
                </span>
              )}
            </>
          )}
        </div>

        {/* Quick Actions */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexShrink: 0 }}>
          {(['line', 'bars', 'candles'] as CvdVisualizationMode[]).map((m) => (
            <button
              key={m}
              onClick={() => onUpdateSettings({ visualizationMode: m })}
              style={{
                padding: '2px 7px',
                fontSize: 10,
                fontWeight: 600,
                borderRadius: 3,
                border: settings.visualizationMode === m ? '1px solid #38bdf8' : '1px solid rgba(255,255,255,0.1)',
                background: settings.visualizationMode === m ? 'rgba(56,189,248,0.16)' : 'transparent',
                color: settings.visualizationMode === m ? '#38bdf8' : '#94a3b8',
                cursor: 'pointer',
                textTransform: 'capitalize',
              }}
            >
              {m}
            </button>
          ))}

          <button
            onClick={() => cvdEngine.triggerManualReset(Date.now())}
            title="Reset CVD from current timestamp"
            style={{ background: 'rgba(255,255,255,0.05)', border: '1px solid rgba(255,255,255,0.1)', color: '#cbd5e1', borderRadius: 3, padding: '2px 6px', fontSize: 10, display: 'flex', alignItems: 'center', gap: 3, cursor: 'pointer' }}
          >
            <RotateCcw size={10} />
            Reset
          </button>

          {onOpenSettings && (
            <button
              onClick={onOpenSettings}
              title="CVD Settings"
              style={{ background: 'none', border: 'none', color: '#94a3b8', cursor: 'pointer', padding: 3 }}
            >
              <Settings size={13} />
            </button>
          )}
          <button
            onClick={() => onUpdateSettings({ panelMinimized: !isMinimized })}
            title={isMinimized ? 'Expand CVD' : 'Minimize CVD'}
            style={{ background: 'none', border: 'none', color: '#94a3b8', cursor: 'pointer', padding: 3 }}
          >
            {isMinimized ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
          </button>
          {onClose && (
            <button
              onClick={onClose}
              title="Hide CVD Panel"
              style={{ background: 'none', border: 'none', color: '#94a3b8', cursor: 'pointer', padding: 3 }}
            >
              <X size={14} />
            </button>
          )}
        </div>
      </div>

      {/* Canvas or Honest Unavailable State */}
      {!isMinimized && (
        <div style={{ flex: 1, position: 'relative', overflow: 'hidden' }}>
          {isUnavailable ? (
            <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
              <div style={{ maxWidth: 640, display: 'flex', alignItems: 'center', gap: 12, padding: '10px 14px', borderRadius: 6, background: 'rgba(248, 113, 113, 0.08)', border: '1px solid rgba(248, 113, 113, 0.28)' }}>
                <AlertTriangle size={18} style={{ color: '#f87171', flexShrink: 0 }} />
                <div style={{ fontSize: 11.5, color: '#e2e8f0', lineHeight: 1.45 }}>
                  <strong style={{ color: '#fca5a5' }}>GENUINE CVD UNAVAILABLE ({cap.canonicalSymbol}): </strong>
                  {cap.reason}
                </div>
                {cap.supportsIntrabarApprox && (
                  <button
                    onClick={() => onUpdateSettings({ preferredMethod: 'intrabar_approximation' })}
                    style={{
                      flexShrink: 0,
                      padding: '5px 10px',
                      fontSize: 10.5,
                      fontWeight: 700,
                      borderRadius: 4,
                      border: '1px solid #fbbf24',
                      background: 'rgba(251, 191, 36, 0.15)',
                      color: '#fde68a',
                      cursor: 'pointer',
                    }}
                  >
                    Enable Approximated Intrabar Delta
                  </button>
                )}
              </div>
            </div>
          ) : (
            <>
              <canvas
                ref={canvasRef}
                onMouseMove={handleCanvasMouseMove}
                onMouseLeave={() => setHoveredBarInfo(null)}
                style={{ width: `${width}px`, height: `${drawHeight}px`, display: 'block', cursor: 'crosshair' }}
              />
              {/* Bottom-Center Directional Prediction Message Bar */}
              <div
                style={{
                  position: 'absolute',
                  bottom: 4,
                  left: '50%',
                  transform: 'translateX(-50%)',
                  maxWidth: 'calc(100% - 88px)',
                  pointerEvents: 'none',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  padding: '3px 10px',
                  borderRadius: 4,
                  background: 'rgba(8, 12, 22, 0.86)',
                  border:
                    outlook.bias === 'LIKELY_HIGH'
                      ? '1px solid rgba(52, 211, 153, 0.35)'
                      : outlook.bias === 'LIKELY_LOW'
                        ? '1px solid rgba(248, 113, 113, 0.35)'
                        : '1px solid rgba(148, 163, 184, 0.2)',
                  fontSize: 10.5,
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                }}
              >
                <span style={{ color: '#94a3b8', fontWeight: 600 }}>
                  {settings.visualizationMode === 'line'
                    ? 'Oscillator'
                    : settings.visualizationMode === 'bars'
                      ? 'Histogram'
                      : 'Candles'}
                  :
                </span>
                <strong
                  style={{
                    color:
                      outlook.bias === 'LIKELY_HIGH'
                        ? '#34d399'
                        : outlook.bias === 'LIKELY_LOW'
                          ? '#f87171'
                          : '#cbd5e1',
                  }}
                >
                  {outlook.headline}
                </strong>
                <span style={{ color: '#cbd5e1', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  — {outlook.reason}
                </span>
              </div>
            </>
          )}
        </div>
      )}

      {/* Hover Tooltip */}
      {hoveredBarInfo && (
        <div
          style={{
            position: 'fixed',
            left: Math.max(10, Math.min((typeof window !== 'undefined' ? window.innerWidth : 1200) - 250, hoveredBarInfo.x + 14)),
            top: Math.max(10, hoveredBarInfo.y - 175),
            width: 235,
            zIndex: 70,
            pointerEvents: 'none',
            background: 'rgba(10, 15, 28, 0.96)',
            border: '1px solid rgba(56, 189, 248, 0.4)',
            borderRadius: 6,
            padding: '8px 10px',
            fontSize: 11,
            color: '#e2e8f0',
            boxShadow: '0 8px 24px rgba(0,0,0,0.65)',
          }}
        >
          <div style={{ fontWeight: 700, color: '#38bdf8', marginBottom: 4 }}>
            {cap.canonicalSymbol} • {formatTimeShort(hoveredBarInfo.bar.timeSec * 1000)}
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between' }}>
            <span style={{ color: '#94a3b8' }}>CVD O / H / L / C:</span>
            <span style={{ fontFamily: 'monospace' }}>
              {formatCvdVal(hoveredBarInfo.bar.cvdOpen, true)} / {formatCvdVal(hoveredBarInfo.bar.cvdHigh, true)} / {formatCvdVal(hoveredBarInfo.bar.cvdLow, true)} / {formatCvdVal(hoveredBarInfo.bar.cvdClose, true)}
            </span>
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between' }}>
            <span style={{ color: '#94a3b8' }}>Interval Delta:</span>
            <strong style={{ color: hoveredBarInfo.bar.delta >= 0 ? '#10b981' : '#f43f5e' }}>
              {formatCvdVal(hoveredBarInfo.bar.delta, settings.compactScale)} ({hoveredBarInfo.bar.deltaPercent >= 0 ? '+' : ''}{hoveredBarInfo.bar.deltaPercent}%)
            </strong>
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between' }}>
            <span style={{ color: '#10b981' }}>Buy: {formatQuantity(hoveredBarInfo.bar.buyVolume, 2)}</span>
            <span style={{ color: '#f43f5e' }}>Sell: {formatQuantity(hoveredBarInfo.bar.sellVolume, 2)}</span>
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 3, fontSize: 10, color: '#94a3b8' }}>
            <span>Events: {hoveredBarInfo.bar.eventCount}</span>
            <span>{hoveredBarInfo.bar.dataQualityLabel}</span>
          </div>
        </div>
      )}
    </div>
  );
};

export const CvdPanel = React.memo(CvdPanelComponent);
