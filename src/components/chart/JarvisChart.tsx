/**
 * Core Jarvis Terminal Chart Component
 * Pairs Lightweight Charts (for candlesticks & scales) with high-speed Canvas overlays
 * JARVIS HEATMAP TERMINAL
 */

import React, { useEffect, useRef, useState, useCallback, useImperativeHandle, forwardRef } from 'react';
import {
  createChart,
  IChartApi,
  ISeriesApi,
  ColorType,
  CrosshairMode,
  CandlestickData,
  UTCTimestamp,
  CandlestickSeries,
  LineSeries,
  LineStyle,
} from 'lightweight-charts';
import { VwapEngine } from '../../services/indicators/VwapEngine';
import { HeatmapCanvas } from './HeatmapCanvas';
import { BigTradesCanvas, BigTradesRenderHitItem } from './BigTradesCanvas';
import { BigTradesPopup } from './BigTradesPopup';
import { DepthProfileCanvas } from './DepthProfileCanvas';
import { DeltaProfileCanvas } from './DeltaProfileCanvas';
import { CvdPanel } from './CvdPanel';
import { GexProfileCanvas } from './GexProfileCanvas';
import { FootprintCanvas } from './FootprintCanvas';
import { BottomVolumeDeltaPanel } from './BottomVolumeDeltaPanel';
import { SideVolumeProfileCanvas } from './SideVolumeProfileCanvas';
import { CrosshairOverlay } from './CrosshairOverlay';
import { CandleCountdownMarker } from './CandleCountdownMarker';
import { HeatmapEngine } from '../../services/heatmap/HeatmapEngine';
import { OrderBookManager } from '../../services/orderbook/OrderBookManager';
import { BigTradesEngine } from '../../services/bigTrades/BigTradesEngine';
import { CvdEngine } from '../../services/cvd/CvdEngine';
import { BigTradeEvent, VolumeDotBucket } from '../../types/bigTrades';
import { InstrumentIdentityService } from '../../services/market/InstrumentIdentity';
import { LiquidityShiftDetector } from '../../services/heatmap/LiquidityShiftDetector';
import { ColorMapEngine } from '../../services/heatmap/ColorMap';
import { FootprintEngine } from '../../services/footprint/FootprintEngine';
import { DeltaProfileEngine } from '../../services/deltaProfile/DeltaProfileEngine';
import { AbsorptionEngine } from '../../services/absorption/AbsorptionEngine';
import { AbsorptionOverlay } from './AbsorptionOverlay';
import { AbsorptionEvent } from '../../types/absorption';
import { Candle } from '../../types/market';
import { TerminalPreferences } from '../../types/settings';
import { LiquidityZone } from '../../types/heatmap';
import { FootprintDebugInfo } from '../../types/footprint';
import { PositionDrawingOverlay } from './PositionDrawingOverlay';
import { PositionType } from '../../types/position';
import { GexChartOverlay } from './GexChartOverlay';
import { NewsChartOverlay } from './NewsChartOverlay';
import { GexMetrics } from '../../types/gex';

export interface JarvisChartHandles {
  zoomIn: () => void;
  zoomOut: () => void;
  resetView: () => void;
  jumpToLatest: () => void;
  clearChart: () => void;
  updateCandles: (candles: Candle[]) => void;
  prependOlderCandles: (candles: Candle[]) => void;
  incrementalUpdateCandles: (candles: Candle[]) => void;
  updateLiveCandle: (candle: Candle) => void;
  updateTickPrice: (price: number, timestamp?: number) => void;
}

const TIMEFRAME_SECONDS: Record<string, number> = {
  '1m': 60,
  '3m': 180,
  '5m': 300,
  '15m': 900,
  '30m': 1800,
  '1h': 3600,
  '2h': 7200,
  '4h': 14400,
  '1d': 86400,
};

interface JarvisChartProps {
  candles?: Candle[];
  preferences: TerminalPreferences;
  orderBook: OrderBookManager;
  heatmapEngine: HeatmapEngine;
  bigTradesEngine: BigTradesEngine;
  shiftDetector: LiquidityShiftDetector;
  colorMapEngine: ColorMapEngine;
  footprintEngine: FootprintEngine;
  absorptionEngine?: AbsorptionEngine;
  onUpdatePreferences?: (patch: Partial<TerminalPreferences>) => void;
  connectionState?: string;
  lastQuoteTime?: number;
  onLoadMoreHistory?: () => void;
  activeDrawingTool?: PositionType | null;
  onClearDrawingTool?: () => void;
  gexMetrics?: GexMetrics | null;
  onOpenGexSettings?: () => void;
  deltaProfileEngine?: DeltaProfileEngine;
  onOpenDeltaProfileSettings?: () => void;
  cvdEngine?: CvdEngine;
  onOpenCvdSettings?: () => void;
  onOpenNewsTerminal?: (eventId?: string) => void;
}

const JarvisChartComponent = forwardRef<JarvisChartHandles, JarvisChartProps>(
  (
    {
      candles,
      preferences,
      orderBook,
      heatmapEngine,
      bigTradesEngine,
      shiftDetector,
      colorMapEngine,
      footprintEngine,
      absorptionEngine,
      onUpdatePreferences,
      connectionState,
      lastQuoteTime,
      onLoadMoreHistory,
      activeDrawingTool,
      onClearDrawingTool,
      gexMetrics,
      onOpenGexSettings,
      deltaProfileEngine,
      onOpenDeltaProfileSettings,
      cvdEngine,
      onOpenCvdSettings,
      onOpenNewsTerminal,
    },
    ref
  ) => {
    const onLoadMoreHistoryRef = useRef(onLoadMoreHistory);
    useEffect(() => {
      onLoadMoreHistoryRef.current = onLoadMoreHistory;
    }, [onLoadMoreHistory]);

    const containerRef = useRef<HTMLDivElement | null>(null);
    const chartHostRef = useRef<HTMLDivElement | null>(null);
    const [chart, setChart] = useState<IChartApi | null>(null);
    const [series, setSeries] = useState<ISeriesApi<'Candlestick'> | null>(null);
    const chartRef = useRef<IChartApi | null>(null);
    const seriesRef = useRef<ISeriesApi<'Candlestick'> | null>(null);
    const pendingCandlesRef = useRef<Candle[] | null>(null);

    const [dimensions, setDimensions] = useState<{ width: number; height: number }>({ width: 0, height: 0 });
    const [hoveredCandle, setHoveredCandle] = useState<Candle | null>(null);
    const [hoveredBigTrade, setHoveredBigTrade] = useState<{
      event: BigTradeEvent | null;
      dot: VolumeDotBucket | null;
      x: number;
      y: number;
    }>({ event: null, dot: null, x: 0, y: 0 });
    const [pinnedBigTrade, setPinnedBigTrade] = useState<{
      event: BigTradeEvent | null;
      dot: VolumeDotBucket | null;
      x: number;
      y: number;
    } | null>(null);
    const [hoveredZone, setHoveredZone] = useState<{ zone: LiquidityZone | null; x: number; y: number }>({
      zone: null,
      x: 0,
      y: 0,
    });
    const [hoveredFootprintDebug, setHoveredFootprintDebug] = useState<{
      debug: FootprintDebugInfo | null;
      x: number;
      y: number;
    }>({
      debug: null,
      x: 0,
      y: 0,
    });
    const [hoveredAbsorption, setHoveredAbsorption] = useState<{
      event: AbsorptionEvent | null;
      x: number;
      y: number;
    }>({
      event: null,
      x: 0,
      y: 0,
    });
    const visibleAbsorptionCoordsRef = useRef<
      Array<{ event: AbsorptionEvent; cx: number; cy: number; radius: number }>
    >([]);

    const currentCandleRef = useRef<CandlestickData | null>(null);
    const prevSymbolRef = useRef<string>(preferences.symbol);
    const prevTimeframeRef = useRef<string>(preferences.timeframe);

    useEffect(() => {
      if (
        prevSymbolRef.current !== preferences.symbol ||
        prevTimeframeRef.current !== preferences.timeframe
      ) {
        prevSymbolRef.current = preferences.symbol;
        prevTimeframeRef.current = preferences.timeframe;
        currentCandleRef.current = null;
        setPinnedBigTrade(null);
        setHoveredBigTrade({ event: null, dot: null, x: 0, y: 0 });
      }
    }, [preferences.symbol, preferences.timeframe]);

    const allCandlesRef = useRef<Candle[]>([]);
    const lastAppliedCandlesKeyRef = useRef<string>('');
    const visibleBigTradeCoordsRef = useRef<BigTradesRenderHitItem[]>([]);

    const vwapSeriesRef = useRef<ISeriesApi<'Line'> | null>(null);
    const upper1SeriesRef = useRef<ISeriesApi<'Line'> | null>(null);
    const lower1SeriesRef = useRef<ISeriesApi<'Line'> | null>(null);
    const upper2SeriesRef = useRef<ISeriesApi<'Line'> | null>(null);
    const lower2SeriesRef = useRef<ISeriesApi<'Line'> | null>(null);
    const hoveredCandleTimeRef = useRef<number | null>(null);

    // 1. Initialize Lightweight Chart
    useEffect(() => {
      if (!chartHostRef.current || !containerRef.current) return;

      const clientWidth = chartHostRef.current.clientWidth || containerRef.current?.clientWidth || 0;
      const clientHeight = chartHostRef.current.clientHeight || containerRef.current?.clientHeight || 0;
      setDimensions({ width: clientWidth, height: clientHeight });

      const tvChart = createChart(chartHostRef.current, {
        width: clientWidth,
        height: clientHeight,
        layout: {
          background: { type: ColorType.Solid, color: 'transparent' },
          textColor: '#787b86',
          fontSize: 11,
          fontFamily: "'JetBrains Mono', 'Inter', -apple-system, sans-serif",
        },
        localization: {
          priceFormatter: (price: number) => price.toFixed(2),
          dateFormat: 'dd/MM/yyyy',
          timeFormatter: (timestamp: number) => {
            const date = new Date(timestamp * 1000);
            return (
              new Intl.DateTimeFormat('en-IN', {
                timeZone: 'Asia/Kolkata',
                weekday: 'short',
                day: '2-digit',
                month: 'short',
                year: 'numeric',
                hour: '2-digit',
                minute: '2-digit',
                second: '2-digit',
                hour12: false,
              }).format(date) + ' IST'
            );
          },
        },
        grid: {
          vertLines: { color: 'rgba(255, 255, 255, 0.025)' },
          horzLines: { color: 'rgba(255, 255, 255, 0.025)' },
        },
        crosshair: {
          mode: CrosshairMode.Normal,
          vertLine: {
            color: 'rgba(203, 213, 225, 0.35)',
            width: 1,
            style: 2, // dashed
            visible: true,
            labelVisible: true,
            labelBackgroundColor: '#121316',
          },
          horzLine: {
            color: 'rgba(203, 213, 225, 0.35)',
            width: 1,
            style: 2, // dashed
            visible: true,
            labelVisible: true,
            labelBackgroundColor: '#121316',
          },
        },
        rightPriceScale: {
          borderColor: 'rgba(255, 255, 255, 0.07)',
          scaleMargins: {
            top: 0.12,
            bottom: 0.12,
          },
          autoScale: true,
          minimumWidth: clientWidth < 600 ? 50 : 65,
        },
        timeScale: {
          borderColor: 'rgba(255, 255, 255, 0.07)',
          timeVisible: true,
          secondsVisible: false,
          shiftVisibleRangeOnNewBar: true,
          minBarSpacing: 0.5,
          tickMarkFormatter: (time: any) => {
            const sec = typeof time === 'number' ? time : (time.timestamp || time);
            const date = new Date(sec * 1000);
            return new Intl.DateTimeFormat('en-IN', {
              timeZone: 'Asia/Kolkata',
              hour: '2-digit',
              minute: '2-digit',
              hour12: false,
            }).format(date);
          },
        },
        handleScroll: {
          mouseWheel: true,
          pressedMouseMove: true,
          horzTouchDrag: true,
          vertTouchDrag: true,
        },
        handleScale: {
          axisPressedMouseMove: {
            time: true,
            price: true,
          },
          axisDoubleClickReset: {
            time: true,
            price: true,
          },
          mouseWheel: true,
          pinch: true,
        },
      });

      const candleSeries = tvChart.addSeries(CandlestickSeries, {
        upColor: '#00e676',
        downColor: '#ff2d55',
        borderVisible: true,
        borderUpColor: '#00c853',
        borderDownColor: '#d50000',
        wickUpColor: '#00e676',
        wickDownColor: '#ff2d55',
        visible: preferences.showCandles,
        priceLineVisible: preferences.showCurrentPriceLine,
        lastValueVisible: true,
      });

      // VWAP Center Line and Standard Deviation Bands (SD 1 and SD 2)
      const vwapCfg = preferences.vwap;
      const isVwapActive = preferences.showVwap && vwapCfg?.enabled !== false;
      const bandStyle = VwapEngine.getLineStyle(vwapCfg?.bandsStyle);

      const vwapSeries = tvChart.addSeries(LineSeries, {
        color: vwapCfg?.vwapColor || '#ff9f1c',
        lineWidth: (vwapCfg?.lineWidth || 2) as any,
        priceLineVisible: false,
        lastValueVisible: false,
        crosshairMarkerVisible: true,
        title: 'VWAP',
        visible: isVwapActive,
      });

      const upper1Series = tvChart.addSeries(LineSeries, {
        color: vwapCfg?.band1Color || '#38bdf8',
        lineWidth: 1,
        lineStyle: bandStyle,
        priceLineVisible: false,
        lastValueVisible: false,
        crosshairMarkerVisible: false,
        title: 'VWAP +1σ',
        visible: isVwapActive && vwapCfg?.showBands1 !== false,
      });

      const lower1Series = tvChart.addSeries(LineSeries, {
        color: vwapCfg?.band1Color || '#38bdf8',
        lineWidth: 1,
        lineStyle: bandStyle,
        priceLineVisible: false,
        lastValueVisible: false,
        crosshairMarkerVisible: false,
        title: 'VWAP -1σ',
        visible: isVwapActive && vwapCfg?.showBands1 !== false,
      });

      const upper2Series = tvChart.addSeries(LineSeries, {
        color: vwapCfg?.band2Color || '#a855f7',
        lineWidth: 1,
        lineStyle: LineStyle.Dotted,
        priceLineVisible: false,
        lastValueVisible: false,
        crosshairMarkerVisible: false,
        title: 'VWAP +2σ',
        visible: isVwapActive && vwapCfg?.showBands2 !== false,
      });

      const lower2Series = tvChart.addSeries(LineSeries, {
        color: vwapCfg?.band2Color || '#a855f7',
        lineWidth: 1,
        lineStyle: LineStyle.Dotted,
        priceLineVisible: false,
        lastValueVisible: false,
        crosshairMarkerVisible: false,
        title: 'VWAP -2σ',
        visible: isVwapActive && vwapCfg?.showBands2 !== false,
      });

      vwapSeriesRef.current = vwapSeries;
      upper1SeriesRef.current = upper1Series;
      lower1SeriesRef.current = lower1Series;
      upper2SeriesRef.current = upper2Series;
      lower2SeriesRef.current = lower2Series;

      chartRef.current = tvChart;
      seriesRef.current = candleSeries;
      setChart(tvChart);
      setSeries(candleSeries);

      // Immediately render any pending candles that arrived before the chart was mounted
      if (pendingCandlesRef.current && pendingCandlesRef.current.length > 0) {
        applyCandles(pendingCandlesRef.current, candleSeries, tvChart);
      }

      // Resize Observer on container for instant responsive layout when side panels toggle or window resizes
      const resizeObserver = new ResizeObserver((entries) => {
        if (!entries || entries.length === 0) return;
        const entry = entries[0];
        const w = entry.contentRect.width || containerRef.current?.clientWidth || 0;
        const h = entry.contentRect.height || containerRef.current?.clientHeight || 0;
        if (w > 0 && h > 0) {
          tvChart.applyOptions({
            width: w,
            height: h,
            rightPriceScale: {
              minimumWidth: w < 600 ? 50 : 65,
            },
          });
          setDimensions({ width: w, height: h });
        }
      });
      if (containerRef.current) {
        resizeObserver.observe(containerRef.current);
      }
      const handleWindowResize = () => {
        if (containerRef.current) {
          const w = containerRef.current.clientWidth;
          const h = containerRef.current.clientHeight;
          if (w > 0 && h > 0) {
            tvChart.applyOptions({
              width: w,
              height: h,
              rightPriceScale: {
                minimumWidth: w < 600 ? 50 : 65,
              },
            });
            setDimensions({ width: w, height: h });
          }
        }
      };
      window.addEventListener('resize', handleWindowResize);

      // Infinite reverse scroll & range tracker: keeps track of user zoom & scroll offset
      let lastRequestedTime = 0;
      const handleLogicalRangeChange = (range: { from: number; to: number } | null) => {
        if (!range) return;
        userLogicalRangeRef.current = range;
        if (!onLoadMoreHistoryRef.current) return;

        const totalBars = allCandlesRef.current.length;
        // Guard against infinite fetch loop when user simply zooms out to view the live edge:
        // Only trigger reverse-history pagination if user has actively scrolled away from current live market
        // (range.to is away from live edge) AND reached the leftmost boundary (range.from < 5)
        const isViewingLiveOrZoomedOut = totalBars > 30 && range.to >= (totalBars - 10);
        if (!isViewingLiveOrZoomedOut && range.from < 5 && Date.now() - lastRequestedTime > 2500) {
          lastRequestedTime = Date.now();
          onLoadMoreHistoryRef.current();
        }
      };
      tvChart.timeScale().subscribeVisibleLogicalRangeChange(handleLogicalRangeChange);
      // Crosshair move listener to inspect candle day, time, and OHLC with silky smooth 120 FPS performance
      const handleCrosshairMove = (param: any) => {
        if (!param || !param.time) {
          if (hoveredCandleTimeRef.current !== null) {
            hoveredCandleTimeRef.current = null;
            setHoveredCandle(null);
          }
          return;
        }

        const t = typeof param.time === 'number' ? param.time : (param.time.timestamp || param.time);
        if (hoveredCandleTimeRef.current === t) {
          // Same candle: bypass React component re-rendering to keep crosshair moving at 120 FPS
          return;
        }
        hoveredCandleTimeRef.current = t;

        const data = param.seriesData?.get(candleSeries);
        if (data && typeof data.close === 'number') {
          setHoveredCandle({
            time: t,
            open: data.open,
            high: data.high,
            low: data.low,
            close: data.close,
            volume: data.volume || 0,
          });
        } else {
          const found = allCandlesRef.current.find((c) => c.time === t);
          if (found) {
            setHoveredCandle(found);
          } else {
            setHoveredCandle(null);
          }
        }
      };
      tvChart.subscribeCrosshairMove(handleCrosshairMove);

      return () => {
        tvChart.unsubscribeCrosshairMove(handleCrosshairMove);
        tvChart.timeScale().unsubscribeVisibleLogicalRangeChange(handleLogicalRangeChange);
        resizeObserver.disconnect();
        window.removeEventListener('resize', handleWindowResize);
        vwapSeriesRef.current = null;
        upper1SeriesRef.current = null;
        lower1SeriesRef.current = null;
        upper2SeriesRef.current = null;
        lower2SeriesRef.current = null;
        chartRef.current = null;
        seriesRef.current = null;
        tvChart.remove();
      };
    }, []);

    const isFootprintActive = preferences.showFootprint && preferences.footprint?.enabled !== false;

    const hasInitializedViewRef = useRef<boolean>(false);
    const userLogicalRangeRef = useRef<{ from: number; to: number } | null>(null);
    const lastSymbolTimeframeRef = useRef<string>(`${preferences.symbol}_${preferences.timeframe}`);

    useEffect(() => {
      const key = `${preferences.symbol}_${preferences.timeframe}`;
      if (lastSymbolTimeframeRef.current !== key) {
        lastSymbolTimeframeRef.current = key;
        hasInitializedViewRef.current = false;
        userLogicalRangeRef.current = null;
        allCandlesRef.current = [];
        currentCandleRef.current = null;
        if (series) {
          try {
            series.setData([]);
          } catch {}
        }
        vwapSeriesRef.current?.setData([]);
        upper1SeriesRef.current?.setData([]);
        lower1SeriesRef.current?.setData([]);
        upper2SeriesRef.current?.setData([]);
        lower2SeriesRef.current?.setData([]);
      }
    }, [preferences.symbol, preferences.timeframe, series]);

    // Dynamic bar spacing & right margin: 72px for Footprint bid x ask stack, 18px for standard candlesticks
    const prevFootprintActiveRef = useRef<boolean>(isFootprintActive);
    const prevRightOffsetRef = useRef<number>(-1);
    useEffect(() => {
      if (!chart) return;
      const targetSpacing = isFootprintActive ? 72 : 18;
      const isCob = preferences.showDepthProfile && preferences.depthProfile?.enabled !== false;
      const baseCobW = preferences.depthProfile?.widthPx || 210;
      const cobW = isCob ? (dimensions.width > 0 && dimensions.width < 600 ? Math.min(baseCobW, 145) : baseCobW) : 0;
      const isDelta = Boolean(preferences.showDeltaProfile && preferences.deltaProfile?.enabled !== false);
      const baseDeltaW = preferences.deltaProfile?.widthPx || 220;
      const deltaW = isDelta ? (dimensions.width > 0 && dimensions.width < 640 ? Math.min(baseDeltaW, 150) : baseDeltaW) : 0;
      const isGex = Boolean(
        preferences.showGexProfile &&
        preferences.gex?.showProfileLadder !== false &&
        gexMetrics &&
        gexMetrics.strikes &&
        gexMetrics.strikes.length > 0
      );
      const baseGexW = preferences.gex?.profileWidthPx || 260;
      const gexW = isGex ? (dimensions.width > 0 && dimensions.width < 640 ? Math.min(baseGexW, 180) : baseGexW) : 0;

      const totalSideW = cobW + deltaW + gexW;
      const rightOffset = totalSideW > 0 ? Math.ceil(totalSideW / targetSpacing) + 2 : (isFootprintActive ? 3 : 6);

      // Only re-apply barSpacing & reset framing when footprint mode actually toggles
      if (prevFootprintActiveRef.current !== isFootprintActive) {
        prevFootprintActiveRef.current = isFootprintActive;
        prevRightOffsetRef.current = rightOffset;
        chart.timeScale().applyOptions({
          barSpacing: targetSpacing,
          minBarSpacing: 0.5,
          rightOffset,
        });
        const totalBars = allCandlesRef.current.length;
        if (totalBars > 0) {
          const isMobileW = dimensions.width > 0 && dimensions.width < 600;
          const isTabletW = dimensions.width >= 600 && dimensions.width < 1024;
          const visibleCount = isFootprintActive
            ? (isMobileW ? 8 : 16)
            : (isMobileW ? 32 : isTabletW ? 50 : 75);
          chart.timeScale().setVisibleLogicalRange({
            from: Math.max(0, totalBars - visibleCount),
            to: totalBars + (isFootprintActive ? 2 : rightOffset),
          });
        }
      } else {
        // Mode unchanged: preserve user's zoom (barSpacing) and only adjust layout offset if it changed
        if (prevRightOffsetRef.current !== rightOffset) {
          prevRightOffsetRef.current = rightOffset;
          chart.timeScale().applyOptions({
            rightOffset,
            minBarSpacing: 0.5,
          });
        }
      }
    }, [
      chart,
      isFootprintActive,
      preferences.showDepthProfile,
      preferences.depthProfile?.widthPx,
      preferences.depthProfile?.enabled,
      preferences.showDeltaProfile,
      preferences.deltaProfile?.widthPx,
      preferences.deltaProfile?.enabled,
      preferences.showGexProfile,
      preferences.gex?.showProfileLadder,
      preferences.gex?.profileWidthPx,
      gexMetrics?.strikes?.length,
      dimensions.width,
    ]);

    const lastPriceLineColorRef = useRef<string>('#00e676');
    const tickRafRef = useRef<number | null>(null);
    const pendingTickBarRef = useRef<CandlestickData | null>(null);

    useEffect(() => {
      return () => {
        if (tickRafRef.current !== null) {
          cancelAnimationFrame(tickRafRef.current);
        }
      };
    }, []);

    const syncPriceLineColor = useCallback((color: string) => {
      const activeSeries = seriesRef.current || series;
      if (!activeSeries || lastPriceLineColorRef.current === color) return;
      lastPriceLineColorRef.current = color;
      activeSeries.applyOptions({ priceLineColor: color });
    }, [series]);

    // 2. Sync visibility options with preferences (keep series active so price scale & coordinate conversions never break)
    useEffect(() => {
      const activeSeries = seriesRef.current || series;
      if (activeSeries) {
        const curColor = lastPriceLineColorRef.current || '#00e676';
        const isDedicatedFootprint = preferences.chartMode === 'footprint' || isFootprintActive;
        if (isDedicatedFootprint) {
          // When Footprint is active, FootprintCanvas renders custom crisp wicks & outlines with internal bid x ask ladder
          activeSeries.applyOptions({
            visible: true,
            upColor: 'transparent',
            downColor: 'transparent',
            borderVisible: false,
            borderUpColor: 'transparent',
            borderDownColor: 'transparent',
            wickUpColor: 'transparent',
            wickDownColor: 'transparent',
            priceLineVisible: preferences.showCurrentPriceLine !== false,
            priceLineColor: curColor,
            priceLineWidth: 1,
            priceLineStyle: 2,
            lastValueVisible: true,
          });
        } else {
          // Standard candlestick mode (Works universally for Candles, Heatmap, Bubbles, and DOM)
          const candlesVisible = preferences.showCandles !== false;
          activeSeries.applyOptions({
            visible: candlesVisible,
            upColor: '#00e676',
            downColor: '#ff2d55',
            borderVisible: true,
            borderUpColor: '#00c853',
            borderDownColor: '#d50000',
            wickUpColor: '#00e676',
            wickDownColor: '#ff2d55',
            priceLineVisible: preferences.showCurrentPriceLine !== false,
            priceLineColor: curColor,
            priceLineWidth: 1,
            priceLineStyle: 2,
            lastValueVisible: true,
          });
        }
      }
    }, [series, preferences.showCandles, preferences.showCurrentPriceLine, preferences.chartMode, isFootprintActive]);

    // Reset current candle on timeframe or symbol change
    useEffect(() => {
      currentCandleRef.current = null;
    }, [preferences.timeframe, preferences.symbol]);

    // 2.5. Synchronize Volume-Weighted Average Price (VWAP) and SD 1 & SD 2 Bands
    const refreshVwap = useCallback((candles: Candle[]) => {
      const vSeries = vwapSeriesRef.current;
      const u1Series = upper1SeriesRef.current;
      const l1Series = lower1SeriesRef.current;
      const u2Series = upper2SeriesRef.current;
      const l2Series = lower2SeriesRef.current;
      if (!vSeries || !u1Series || !l1Series || !u2Series || !l2Series) return;

      const isVwapActive = preferences.showVwap && preferences.vwap?.enabled !== false;
      if (!isVwapActive || !candles || candles.length === 0) {
        vSeries.applyOptions({ visible: false });
        u1Series.applyOptions({ visible: false });
        l1Series.applyOptions({ visible: false });
        u2Series.applyOptions({ visible: false });
        l2Series.applyOptions({ visible: false });
        return;
      }

      const vwapCfg = preferences.vwap;
      const bandStyle = VwapEngine.getLineStyle(vwapCfg.bandsStyle);

      vSeries.applyOptions({
        visible: true,
        color: vwapCfg.vwapColor || '#ff9f1c',
        lineWidth: (vwapCfg.lineWidth || 2) as any,
      });

      const showBands1 = vwapCfg.showBands1 !== false;
      u1Series.applyOptions({
        visible: showBands1,
        color: vwapCfg.band1Color || '#38bdf8',
        lineStyle: bandStyle,
      });
      l1Series.applyOptions({
        visible: showBands1,
        color: vwapCfg.band1Color || '#38bdf8',
        lineStyle: bandStyle,
      });

      const showBands2 = vwapCfg.showBands2 !== false;
      u2Series.applyOptions({
        visible: showBands2,
        color: vwapCfg.band2Color || '#a855f7',
        lineStyle: LineStyle.Dotted,
      });
      l2Series.applyOptions({
        visible: showBands2,
        color: vwapCfg.band2Color || '#a855f7',
        lineStyle: LineStyle.Dotted,
      });

      const vwapResult = VwapEngine.calculate(candles, vwapCfg);
      try {
        vSeries.setData(vwapResult.vwap);
      } catch (err) {
        console.warn('[JarvisChart] vSeries.setData error:', err);
      }
      if (showBands1) {
        try { u1Series.setData(vwapResult.upper1); } catch {}
        try { l1Series.setData(vwapResult.lower1); } catch {}
      } else {
        try { u1Series.setData([]); } catch {}
        try { l1Series.setData([]); } catch {}
      }
      if (showBands2) {
        try { u2Series.setData(vwapResult.upper2); } catch {}
        try { l2Series.setData(vwapResult.lower2); } catch {}
      } else {
        try { u2Series.setData([]); } catch {}
        try { l2Series.setData([]); } catch {}
      }
    }, [preferences.showVwap, preferences.vwap]);

    useEffect(() => {
      refreshVwap(allCandlesRef.current);
    }, [refreshVwap]);

    // Real-time VWAP throttled refresh for live candles/ticks
    const lastVwapRefreshRef = useRef<number>(0);
    const vwapTimerRef = useRef<number | null>(null);
    const scheduleVwapRefresh = useCallback((immediate: boolean = false) => {
      if (allCandlesRef.current.length === 0) return;
      const now = performance.now();
      if (immediate || now - lastVwapRefreshRef.current >= 180) {
        if (vwapTimerRef.current !== null) {
          window.clearTimeout(vwapTimerRef.current);
          vwapTimerRef.current = null;
        }
        lastVwapRefreshRef.current = now;
        refreshVwap(allCandlesRef.current);
      } else if (vwapTimerRef.current === null) {
        vwapTimerRef.current = window.setTimeout(() => {
          vwapTimerRef.current = null;
          lastVwapRefreshRef.current = performance.now();
          refreshVwap(allCandlesRef.current);
        }, 180);
      }
    }, [refreshVwap]);

    useEffect(() => {
      return () => {
        if (vwapTimerRef.current !== null) {
          window.clearTimeout(vwapTimerRef.current);
        }
      };
    }, []);

    // Zero-allocation chart overlay synchronization bus (fires on every candle update / Y-axis scale shift)
    const chartRenderListenersRef = useRef<Set<() => void>>(new Set());
    const subscribeChartRender = useCallback((cb: () => void) => {
      chartRenderListenersRef.current.add(cb);
      return () => {
        chartRenderListenersRef.current.delete(cb);
      };
    }, []);
    const notifyChartRender = useCallback(() => {
      for (const cb of chartRenderListenersRef.current) {
        try {
          cb();
        } catch {}
      }
    }, []);

    // Core robust candle application logic
    const applyCandles = useCallback(
      (candlesToApply: Candle[], targetSeries?: ISeriesApi<'Candlestick'> | null, targetChart?: IChartApi | null) => {
        const activeSeries = targetSeries || seriesRef.current || series;
        const activeChart = targetChart || chartRef.current || chart;

        if (!candlesToApply || candlesToApply.length === 0) {
          allCandlesRef.current = [];
          pendingCandlesRef.current = null;
          currentCandleRef.current = null;
          if (activeSeries) {
            try {
              activeSeries.setData([]);
            } catch {}
          }
          refreshVwap([]);
          return;
        }

        allCandlesRef.current = candlesToApply;
        pendingCandlesRef.current = candlesToApply;

        if (!activeSeries) {
          // Series not mounted yet: will be rendered as soon as useEffect finishes
          return;
        }

        const tfSec = TIMEFRAME_SECONDS[preferences.timeframe] || 60;

        // Clean out any contaminated, zero, negative, or outlier candles, aligning to timeframe grid
        let cleanCandles: Candle[] = [];
        if (candlesToApply && candlesToApply.length > 0) {
          const valid = candlesToApply
            .filter((c) =>
              Number.isFinite(c.time) && c.time > 0 &&
              Number.isFinite(c.open) && c.open > 0 &&
              Number.isFinite(c.high) && c.high > 0 &&
              Number.isFinite(c.low) && c.low > 0 &&
              Number.isFinite(c.close) && c.close > 0 &&
              c.low <= c.high
            )
            .map((c) => ({
              ...c,
              time: (Math.floor(c.time / tfSec) * tfSec) as any,
            }));
          if (valid.length > 0) {
            const sample = valid.slice(-50).map((c) => c.close).sort((a, b) => a - b);
            const medianPrice = sample[Math.floor(sample.length / 2)];
            if (medianPrice > 0) {
              cleanCandles = valid.filter((c) =>
                c.close >= medianPrice * 0.5 && c.close <= medianPrice * 2.0 &&
                c.low >= medianPrice * 0.5 && c.high <= medianPrice * 2.0 &&
                c.open >= medianPrice * 0.5 && c.open <= medianPrice * 2.0
              );
            }
          }
        }

        // Deduplicate and ensure strict ascending order by timestamp
        const sorted = [...cleanCandles].sort((a, b) => a.time - b.time);
        const tvData: CandlestickData[] = [];
        const dedupedCandles: Candle[] = [];

        for (const c of sorted) {
          const t = c.time as UTCTimestamp;
          if (tvData.length === 0 || t > (tvData[tvData.length - 1].time as number)) {
            tvData.push({
              time: t,
              open: c.open,
              high: c.high,
              low: c.low,
              close: c.close,
            });
            dedupedCandles.push({ ...c });
          } else {
            const lastTv = tvData[tvData.length - 1];
            lastTv.high = Math.max(lastTv.high, c.high);
            lastTv.low = Math.min(lastTv.low, c.low);
            lastTv.close = c.close;

            const lastDeduped = dedupedCandles[dedupedCandles.length - 1];
            lastDeduped.high = lastTv.high;
            lastDeduped.low = lastTv.low;
            lastDeduped.close = c.close;
            lastDeduped.volume = (lastDeduped.volume || 0) + (c.volume || 0);
          }
        }

        const previousBarsCount = allCandlesRef.current.length;
        if (activeChart) {
          try {
            const currentRange = activeChart.timeScale().getVisibleLogicalRange();
            if (currentRange) {
              userLogicalRangeRef.current = currentRange;
            }
          } catch {}
        }

        allCandlesRef.current = dedupedCandles;
        pendingCandlesRef.current = dedupedCandles;

        try {
          activeSeries.setData(tvData);
          if (!hasInitializedViewRef.current) {
            activeSeries.priceScale().applyOptions({ autoScale: true });
          }
        } catch (err) {
          console.warn('[JarvisChart] setData error, recovering:', err);
        }

        if (tvData.length > 0) {
          const latest = tvData[tvData.length - 1];
          // Preserve live tick price expansion if active bar is currently ticking
          if (currentCandleRef.current && currentCandleRef.current.time === latest.time) {
            latest.high = Math.max(latest.high, currentCandleRef.current.high);
            latest.low = Math.min(latest.low, currentCandleRef.current.low);
            latest.close = currentCandleRef.current.close;
          }
          currentCandleRef.current = latest;
          const isUp = latest.close >= (latest.open ?? latest.close);
          syncPriceLineColor(isUp ? '#00e676' : '#ff2d55');

          if (activeChart) {
            const isCob = preferences.showDepthProfile && preferences.depthProfile?.enabled !== false;
            const baseCobW = preferences.depthProfile?.widthPx || 220;
            const cobW = isCob ? (dimensions.width > 0 && dimensions.width < 600 ? Math.min(baseCobW, 140) : baseCobW) : 0;
            const isDelta = preferences.showDeltaProfile && preferences.deltaProfile?.enabled !== false;
            const baseDeltaW = preferences.deltaProfile?.widthPx || 220;
            const deltaW = isDelta ? (dimensions.width > 0 && dimensions.width < 600 ? Math.min(baseDeltaW, 140) : baseDeltaW) : 0;
            const isFp = isFootprintActive;
            const targetSpacing = isFp ? 72 : 18;
            const totalRightW = cobW + deltaW;
            const rightOffset = totalRightW > 0 ? Math.ceil(totalRightW / targetSpacing) + 2 : (isFp ? 3 : 6);

            if (!hasInitializedViewRef.current) {
              activeChart.timeScale().applyOptions({
                rightOffset,
                barSpacing: targetSpacing,
                minBarSpacing: 2.5,
              });
              const isMobileW = dimensions.width > 0 && dimensions.width < 600;
              const isTabletW = dimensions.width >= 600 && dimensions.width < 1024;
              const visibleCount = isFp
                ? (isMobileW ? 8 : 16)
                : (isMobileW ? 32 : isTabletW ? 50 : 75);
              activeChart.timeScale().setVisibleLogicalRange({
                from: Math.max(0, tvData.length - visibleCount),
                to: tvData.length + rightOffset,
              });
              hasInitializedViewRef.current = true;
              if (preferences.autoScrollToLatest) {
                activeChart.timeScale().scrollToRealTime();
              }
            } else {
              // Crucial: Only update layout options (rightOffset) if changed, NEVER overwrite barSpacing!
              if (prevRightOffsetRef.current !== rightOffset) {
                prevRightOffsetRef.current = rightOffset;
                activeChart.timeScale().applyOptions({ rightOffset });
              }

              // Preserve user's exact zoom & scroll position across setData updates
              const prevRange = userLogicalRangeRef.current;
              if (prevRange) {
                const deltaBars = tvData.length - previousBarsCount;
                if (deltaBars > 0 && preferences.autoScrollToLatest) {
                  activeChart.timeScale().setVisibleLogicalRange({
                    from: prevRange.from + deltaBars,
                    to: prevRange.to + deltaBars,
                  });
                } else {
                  // User zoomed in/out or panned: preserve exact visible range and bar zoom
                  activeChart.timeScale().setVisibleLogicalRange(prevRange);
                }
              }
            }
          }
        }

        refreshVwap(dedupedCandles);
        notifyChartRender();
      },
      [
        chart,
        series,
        preferences.timeframe,
        preferences.showDepthProfile,
        preferences.depthProfile?.widthPx,
        preferences.depthProfile?.enabled,
        preferences.autoScrollToLatest,
        isFootprintActive,
        syncPriceLineColor,
        refreshVwap,
        notifyChartRender,
        dimensions.width,
      ]
    );

    // Synchronize candles when passed directly via prop (ONLY if the dataset has actually changed)
    useEffect(() => {
      if (!candles || candles.length === 0) return;
      const firstT = candles[0]?.time ?? 0;
      const lastT = candles[candles.length - 1]?.time ?? 0;
      const key = `${preferences.exchange}_${preferences.symbol}_${preferences.timeframe}_${candles.length}_${firstT}_${lastT}`;
      if (lastAppliedCandlesKeyRef.current === key) {
        return;
      }
      lastAppliedCandlesKeyRef.current = key;
      applyCandles(candles);
    }, [candles, preferences.exchange, preferences.symbol, preferences.timeframe, applyCandles]);

    // 3. Expose chart manipulation methods to parent
    useImperativeHandle(ref, () => ({
      zoomIn: () => {
        const activeChart = chartRef.current || chart;
        if (!activeChart) return;
        const logicalRange = activeChart.timeScale().getVisibleLogicalRange();
        if (logicalRange) {
          const delta = (logicalRange.to - logicalRange.from) * 0.2;
          activeChart.timeScale().setVisibleLogicalRange({
            from: logicalRange.from + delta,
            to: logicalRange.to - delta,
          });
        }
      },
      zoomOut: () => {
        const activeChart = chartRef.current || chart;
        if (!activeChart) return;
        const logicalRange = activeChart.timeScale().getVisibleLogicalRange();
        if (logicalRange) {
          const delta = (logicalRange.to - logicalRange.from) * 0.25;
          activeChart.timeScale().setVisibleLogicalRange({
            from: logicalRange.from - delta,
            to: logicalRange.to + delta,
          });
        }
      },
      resetView: () => {
        const activeChart = chartRef.current || chart;
        const activeSeries = seriesRef.current || series;
        if (!activeChart) return;
        userLogicalRangeRef.current = null;
        hasInitializedViewRef.current = false;
        if (activeSeries) {
          activeSeries.priceScale().applyOptions({ autoScale: true });
        }
        activeChart.timeScale().fitContent();
      },
      jumpToLatest: () => {
        const activeChart = chartRef.current || chart;
        if (!activeChart) return;
        const isCob = preferences.showDepthProfile && preferences.depthProfile?.enabled !== false;
        const baseCobW = preferences.depthProfile?.widthPx || 220;
        const cobW = isCob ? (dimensions.width > 0 && dimensions.width < 600 ? Math.min(baseCobW, 140) : baseCobW) : 0;
        const isDelta = preferences.showDeltaProfile && preferences.deltaProfile?.enabled !== false;
        const baseDeltaW = preferences.deltaProfile?.widthPx || 220;
        const deltaW = isDelta ? (dimensions.width > 0 && dimensions.width < 600 ? Math.min(baseDeltaW, 140) : baseDeltaW) : 0;
        const isFp = isFootprintActive;
        const targetSpacing = isFp ? 72 : 14;
        const totalRightW = cobW + deltaW;
        const rightOffset = totalRightW > 0 ? Math.ceil(totalRightW / targetSpacing) + 2 : (isFp ? 3 : 6);
        activeChart.timeScale().applyOptions({ rightOffset, minBarSpacing: 0.5 });
        activeChart.timeScale().scrollToRealTime();
      },
      clearChart: () => {
        allCandlesRef.current = [];
        pendingCandlesRef.current = null;
        currentCandleRef.current = null;
        lastAppliedCandlesKeyRef.current = '';
        hasInitializedViewRef.current = false;
        userLogicalRangeRef.current = null;
        const activeSeries = seriesRef.current || series;
        if (activeSeries) {
          try {
            activeSeries.setData([]);
          } catch {}
        }
        vwapSeriesRef.current?.setData([]);
        upper1SeriesRef.current?.setData([]);
        lower1SeriesRef.current?.setData([]);
        upper2SeriesRef.current?.setData([]);
        lower2SeriesRef.current?.setData([]);
      },
      updateCandles: (candlesToUpdate: Candle[]) => {
        if (candlesToUpdate && candlesToUpdate.length > 0) {
          const firstT = candlesToUpdate[0]?.time ?? 0;
          const lastT = candlesToUpdate[candlesToUpdate.length - 1]?.time ?? 0;
          lastAppliedCandlesKeyRef.current = `${preferences.exchange}_${preferences.symbol}_${preferences.timeframe}_${candlesToUpdate.length}_${firstT}_${lastT}`;
        }
        applyCandles(candlesToUpdate);
      },
      prependOlderCandles: (olderCandles: Candle[]) => {
        const activeSeries = seriesRef.current || series;
        const activeChart = chartRef.current || chart;
        if (!activeSeries || !activeChart || !olderCandles || olderCandles.length === 0) return;

        const currentBars = allCandlesRef.current;
        const oldestExistingTime = currentBars.length > 0 ? currentBars[0].time : Infinity;

        // Filter out any candles that overlap with existing data or are invalid
        const strictlyOlder = olderCandles.filter(
          (c) => Number.isFinite(c.time) && c.time < oldestExistingTime && Number.isFinite(c.close) && c.close > 0
        );

        if (strictlyOlder.length === 0) return;

        // Capture visible logical range before updating data
        const visibleRange = activeChart.timeScale().getVisibleLogicalRange();

        // Merge: older first, then current with strict ascending sort & deduplication
        const tfSec = TIMEFRAME_SECONDS[preferences.timeframe] || 60;
        const allBars = [...strictlyOlder, ...currentBars]
          .filter((c) => Number.isFinite(c.time) && c.time > 0 && Number.isFinite(c.close) && c.close > 0)
          .map((c) => ({
            ...c,
            time: (Math.floor(c.time / tfSec) * tfSec) as any,
          }))
          .sort((a, b) => a.time - b.time);

        const tvData: CandlestickData[] = [];
        const mergedCandles: Candle[] = [];

        for (const c of allBars) {
          const t = c.time as UTCTimestamp;
          if (tvData.length === 0 || (t as number) > (tvData[tvData.length - 1].time as number)) {
            tvData.push({
              time: t,
              open: c.open,
              high: c.high,
              low: c.low,
              close: c.close,
            });
            mergedCandles.push(c);
          } else {
            const lastTv = tvData[tvData.length - 1];
            const lastMerged = mergedCandles[mergedCandles.length - 1];
            lastTv.high = Math.max(lastTv.high, c.high);
            lastTv.low = Math.min(lastTv.low, c.low);
            lastTv.close = c.close;
            lastMerged.high = lastTv.high;
            lastMerged.low = lastTv.low;
            lastMerged.close = c.close;
          }
        }

        allCandlesRef.current = mergedCandles;

        try {
          activeSeries.setData(tvData);
        } catch (e) {
          console.warn('[JarvisChart] prepend setData error:', e);
        }

        // Restore view offset so user feels zero jump
        if (visibleRange) {
          const shift = strictlyOlder.length;
          const newRange = {
            from: visibleRange.from + shift,
            to: visibleRange.to + shift,
          };
          userLogicalRangeRef.current = newRange;
          activeChart.timeScale().setVisibleLogicalRange(newRange);
        }

        // Cache the updated dataset key so useEffect([candles]) knows the prepended dataset
        // was already applied and avoids triggering a redundant full applyCandles() wipe!
        if (mergedCandles.length > 0) {
          const firstT = mergedCandles[0]?.time ?? 0;
          const lastT = mergedCandles[mergedCandles.length - 1]?.time ?? 0;
          lastAppliedCandlesKeyRef.current = `${preferences.exchange}_${preferences.symbol}_${preferences.timeframe}_${mergedCandles.length}_${firstT}_${lastT}`;
        }

        refreshVwap(mergedCandles);
        notifyChartRender();
      },
      incrementalUpdateCandles: (candlesToUpdate: Candle[]) => {
        const activeSeries = seriesRef.current || series;
        if (!activeSeries || !candlesToUpdate || candlesToUpdate.length === 0) return;
        const tfSec = TIMEFRAME_SECONDS[preferences.timeframe] || 60;
        let hadNewBar = false;

        for (const c of candlesToUpdate) {
          if (!Number.isFinite(c.close) || c.close <= 0) continue;
          const barTime = (Math.floor(c.time / tfSec) * tfSec) as UTCTimestamp;
          let cur = currentCandleRef.current;

          const close = c.close;
          const open = Number.isFinite(c.open) && c.open > 0 ? c.open : close;
          const high = Number.isFinite(c.high) && c.high > 0 ? Math.max(c.high, open, close) : Math.max(open, close);
          const low = Number.isFinite(c.low) && c.low > 0 ? Math.min(c.low, open, close) : Math.min(open, close);

          // If this is a closed historical bar, update it with authoritative exchange data
          if (cur && barTime < (cur.time as number)) {
            const historicalBar: CandlestickData = { time: barTime, open, high, low, close };
            try {
              activeSeries.update(historicalBar);
            } catch {}
            if (allCandlesRef.current.length > 0) {
              const idx = allCandlesRef.current.findIndex((k) => k.time === barTime);
              if (idx !== -1) {
                allCandlesRef.current[idx] = { time: barTime, open, high, low, close, volume: c.volume || 0 };
              }
            }
            continue;
          }

          if (!cur || barTime > (cur.time as number)) {
            hadNewBar = true;
            const barOpen = (Number.isFinite(open) && open > 0) ? open : (cur && cur.close > 0 ? cur.close : close);
            const kHigh = Math.max(high, barOpen, close);
            const kLow = Math.min(low, barOpen, close);
            const newBar: CandlestickData = { time: barTime, open: barOpen, high: kHigh, low: kLow, close };
            currentCandleRef.current = newBar;
            if (allCandlesRef.current.length > 0) {
              const lastCandle = allCandlesRef.current[allCandlesRef.current.length - 1];
              if (lastCandle.time === barTime) {
                lastCandle.high = Math.max(lastCandle.high, kHigh);
                lastCandle.low = Math.min(lastCandle.low, kLow);
                lastCandle.close = close;
                if (c.volume) lastCandle.volume = c.volume;
              } else if (lastCandle.time < barTime) {
                allCandlesRef.current.push({ time: barTime, open: barOpen, high: kHigh, low: kLow, close, volume: c.volume || 0 });
              }
            }
            const isUp = close >= barOpen;
            syncPriceLineColor(isUp ? '#00e676' : '#ff2d55');
            try {
              activeSeries.update(newBar);
            } catch (e) {
              console.warn('[JarvisChart] incrementalUpdateCandles newBar error:', e);
            }
          } else {
            // Authoritative candle from exchange: update forming bar with exact OHLC
            const barOpen = (Number.isFinite(open) && open > 0) ? open : (cur && cur.open > 0 ? cur.open : close);
            const kHigh = Math.max(high, barOpen, close);
            const kLow = Math.min(low, barOpen, close);
            const bar: CandlestickData = { time: cur.time, open: barOpen, high: kHigh, low: kLow, close };
            currentCandleRef.current = bar;
            if (allCandlesRef.current.length > 0) {
              const lastCandle = allCandlesRef.current[allCandlesRef.current.length - 1];
              if (lastCandle.time === cur.time) {
                lastCandle.open = barOpen;
                lastCandle.high = kHigh;
                lastCandle.low = kLow;
                lastCandle.close = close;
                if (c.volume) lastCandle.volume = c.volume;
              }
            }
            const isUp = close >= barOpen;
            syncPriceLineColor(isUp ? '#00e676' : '#ff2d55');
            try {
              activeSeries.update(bar);
            } catch (e) {
              console.warn('[JarvisChart] incrementalUpdateCandles update error:', e);
            }
          }
        }
        scheduleVwapRefresh(hadNewBar);
        notifyChartRender();
      },
      updateLiveCandle: (candle: Candle) => {
        const activeSeries = seriesRef.current || series;
        if (!activeSeries || !candle) return;
        if (!Number.isFinite(candle.close) || candle.close <= 0) return;

        const tfSec = TIMEFRAME_SECONDS[preferences.timeframe] || 60;
        const barTime = (Math.floor(candle.time / tfSec) * tfSec) as UTCTimestamp;
        let cur = currentCandleRef.current;

        if (!cur && allCandlesRef.current.length > 0) {
          const lastC = allCandlesRef.current[allCandlesRef.current.length - 1];
          cur = {
            time: lastC.time as UTCTimestamp,
            open: lastC.open,
            high: lastC.high,
            low: lastC.low,
            close: lastC.close,
          };
          currentCandleRef.current = cur;
        }

        const close = candle.close;
        const open = Number.isFinite(candle.open) && candle.open > 0 ? candle.open : close;
        let high = Number.isFinite(candle.high) && candle.high > 0 ? Math.max(candle.high, open, close) : Math.max(open, close);
        let low = Number.isFinite(candle.low) && candle.low > 0 ? Math.min(candle.low, open, close) : Math.min(open, close);

        // Stale timestamp guard: only ignore past klines that are genuinely older than 2 full bars
        if (cur && barTime < (cur.time as number) - 2 * tfSec) {
          return;
        }

        // Discard rogue outlier ticks from wrong stream or cross-symbol contamination (> 15% deviation)
        if (cur && cur.close > 0) {
          const ratio = close / cur.close;
          if (ratio > 1.15 || ratio < 0.85) {
            return;
          }
        }

        if (!cur || barTime > (cur.time as number)) {
          const barOpen = (Number.isFinite(open) && open > 0) ? open : (cur && cur.close > 0 ? cur.close : close);
          const barHigh = Math.max(high, barOpen, close);
          const barLow = Math.min(low, barOpen, close);
          const newBar: CandlestickData = {
            time: barTime,
            open: barOpen,
            high: barHigh,
            low: barLow,
            close,
          };
          currentCandleRef.current = newBar;
          if (allCandlesRef.current.length > 0) {
            const lastCandle = allCandlesRef.current[allCandlesRef.current.length - 1];
            if (lastCandle.time === barTime) {
              lastCandle.high = Math.max(lastCandle.high, barHigh);
              lastCandle.low = Math.min(lastCandle.low, barLow);
              lastCandle.close = close;
            } else if (lastCandle.time < barTime) {
              allCandlesRef.current.push({
                time: barTime,
                open: barOpen,
                high: barHigh,
                low: barLow,
                close,
                volume: candle.volume || 0,
              });
            }
          }
          const isUp = close >= barOpen;
          syncPriceLineColor(isUp ? '#00e676' : '#ff2d55');
          try {
            activeSeries.update(newBar);
          } catch (e) {
            console.warn('[JarvisChart] updateLiveCandle newBar error:', e);
          }
          scheduleVwapRefresh(true);
          notifyChartRender();
        } else {
          // Authoritative candle from exchange: update bar with authentic OHLC
          // Preserve the authentic candle open! Do not allow mid-candle ticks or 1m klines to overwrite the larger bar open!
          const barOpen = (cur && cur.open > 0)
            ? cur.open
            : (Number.isFinite(open) && open > 0 ? open : close);
          const barHigh = Math.max(cur ? cur.high : 0, high, barOpen, close);
          const barLow = Math.min(cur && cur.low > 0 ? cur.low : low, low, barOpen, close);
          const bar: CandlestickData = {
            time: cur.time,
            open: barOpen,
            high: barHigh,
            low: barLow,
            close,
          };
          currentCandleRef.current = bar;
          if (allCandlesRef.current.length > 0) {
            const lastCandle = allCandlesRef.current[allCandlesRef.current.length - 1];
            if (lastCandle.time === cur.time) {
              lastCandle.open = barOpen;
              lastCandle.high = barHigh;
              lastCandle.low = barLow;
              lastCandle.close = close;
              if (candle.volume && candle.volume > (lastCandle.volume || 0)) {
                lastCandle.volume = candle.volume;
              }
            }
          }
          const isUp = close >= barOpen;
          syncPriceLineColor(isUp ? '#00e676' : '#ff2d55');
          try {
            activeSeries.update(bar);
          } catch (e) {
            console.warn('[JarvisChart] updateLiveCandle update error:', e);
          }
          scheduleVwapRefresh(false);
          notifyChartRender();
        }
      },
      updateTickPrice: (price: number, timestamp?: number) => {
        const activeSeries = seriesRef.current || series;
        const _activeChart = chartRef.current || chart;
        if (!activeSeries || !Number.isFinite(price) || price <= 0) return;
        const tfSec = TIMEFRAME_SECONDS[preferences.timeframe] || 60;
        let cur = currentCandleRef.current;

        // Discard previous candle if it belonged to a different timeframe
        if (cur && (cur.time as number) % tfSec !== 0) {
          cur = null;
          currentCandleRef.current = null;
        }

        if (!cur && allCandlesRef.current.length > 0) {
          const lastC = allCandlesRef.current[allCandlesRef.current.length - 1];
          cur = {
            time: lastC.time as UTCTimestamp,
            open: lastC.open,
            high: lastC.high,
            low: lastC.low,
            close: lastC.close,
          };
          currentCandleRef.current = cur;
        }

        // Discard rogue outlier ticks from wrong stream or cross-symbol contamination (> 15% deviation)
        if (cur && cur.close > 0) {
          const ratio = price / cur.close;
          if (ratio > 1.15 || ratio < 0.85) {
            return;
          }
        }

        const effectiveTimestamp = timestamp && timestamp > 1e11 ? timestamp : (timestamp && timestamp > 1e8 ? timestamp * 1000 : Date.now());
        const tradeSec = Math.floor(effectiveTimestamp / 1000);
        const barTime = (Math.floor(tradeSec / tfSec) * tfSec) as UTCTimestamp;

        // Stale timestamp guard: only ignore ticks that are genuinely older than 2 full bars
        if (cur && barTime < (cur.time as number) - 2 * tfSec) {
          return;
        }

        if (!cur || barTime > (cur.time as number)) {
          // A new candle boundary has elapsed! Open the new bar at the executed trade price
          const openPrice = price;
          const newBar: CandlestickData = {
            time: barTime,
            open: openPrice,
            high: Math.max(openPrice, price),
            low: Math.min(openPrice, price),
            close: price,
          };
          const isUp = price >= openPrice;
          currentCandleRef.current = newBar;
          if (allCandlesRef.current.length > 0) {
            const lastCandle = allCandlesRef.current[allCandlesRef.current.length - 1];
            if (lastCandle.time === barTime) {
              lastCandle.high = Math.max(lastCandle.high, price);
              lastCandle.low = Math.min(lastCandle.low, price);
              lastCandle.close = price;
            } else if (lastCandle.time < barTime) {
              allCandlesRef.current.push({
                time: barTime,
                open: openPrice,
                high: Math.max(openPrice, price),
                low: Math.min(openPrice, price),
                close: price,
                volume: 0,
              });
            }
          }
          syncPriceLineColor(isUp ? '#00e676' : '#ff2d55');
          try {
            activeSeries.update(newBar);
          } catch (e) {
            console.warn('[JarvisChart] updateTickPrice newBar error:', e);
          }
          if (orderBook) {
            const side: 'buy' | 'sell' = isUp ? 'buy' : 'sell';
            orderBook.setLastTradedPrice(price, side);
            orderBook.consumeLiquidity(price, 1.0, side);
          }
          scheduleVwapRefresh(true);
          notifyChartRender();
        } else {
          // Tick within active candle: High can only expand, Low can only decrease
          const prevClose = cur.close > 0 ? cur.close : price;
          const barOpen = cur.open > 0 ? cur.open : price;
          const high = Math.max(cur.high, price, barOpen);
          const low = Math.min(cur.low, price, barOpen);
          const close = price;

          const updatedBar: CandlestickData = {
            time: cur.time,
            open: barOpen,
            high,
            low,
            close,
          };
          currentCandleRef.current = updatedBar;
          if (allCandlesRef.current.length > 0) {
            const lastCandle = allCandlesRef.current[allCandlesRef.current.length - 1];
            if (lastCandle.time === cur.time) {
              lastCandle.open = barOpen;
              lastCandle.high = high;
              lastCandle.low = low;
              lastCandle.close = close;
            }
          }
          const isUp = price > prevClose ? true : price < prevClose ? false : (close >= barOpen);
          syncPriceLineColor(isUp ? '#00e676' : '#ff2d55');
          if (orderBook) {
            const side: 'buy' | 'sell' = isUp ? 'buy' : 'sell';
            orderBook.setLastTradedPrice(price, side);
            orderBook.consumeLiquidity(price, 1.0, side);
          }
          // Batch high-frequency DOM canvas redraws to requestAnimationFrame for 60fps/120fps smoothness
          pendingTickBarRef.current = updatedBar;
          if (tickRafRef.current === null) {
            tickRafRef.current = requestAnimationFrame(() => {
              tickRafRef.current = null;
              if (pendingTickBarRef.current && activeSeries) {
                try {
                  activeSeries.update(pendingTickBarRef.current);
                } catch (e) {
                  console.warn('[JarvisChart] updateTickPrice activeBar error:', e);
                }
                scheduleVwapRefresh(false);
                notifyChartRender();
              }
            });
          }
        }
      },
    }));

    const mouseRafRef = useRef<number | null>(null);
    const lastMousePosRef = useRef<{ clientX: number; clientY: number } | null>(null);

    const handleHoverBigTrade = useCallback(
      (hit: BigTradesRenderHitItem | null, x: number, y: number) => {
        setHoveredBigTrade((prev) => {
          const nextEvent = hit && hit.kind === 'event' ? hit.event : null;
          const nextDot = hit && hit.kind === 'volume_dot' ? hit.dot : null;
          if (
            prev.event === nextEvent &&
            prev.dot === nextDot &&
            Math.abs(prev.x - x) < 8 &&
            Math.abs(prev.y - y) < 8
          ) {
            return prev;
          }
          return { event: nextEvent, dot: nextDot, x, y };
        });
      },
      []
    );

    const handleHoverZone = useCallback((zone: LiquidityZone | null, x: number, y: number) => {
      setHoveredZone((prev) => {
        if (prev.zone === zone && Math.abs(prev.x - x) < 8 && Math.abs(prev.y - y) < 8) return prev;
        return { zone, x, y };
      });
    }, []);

    const handleHoverFootprintDebug = useCallback((debug: FootprintDebugInfo | null, x: number, y: number) => {
      setHoveredFootprintDebug((prev) => {
        if (prev.debug === debug && Math.abs(prev.x - x) < 8 && Math.abs(prev.y - y) < 8) return prev;
        return { debug, x, y };
      });
    }, []);

    const handleUpdateBigTradeCoords = useCallback((coords: BigTradesRenderHitItem[]) => {
      visibleBigTradeCoordsRef.current = coords;
    }, []);

    const handleUpdateAbsorptionCoords = useCallback((coords: Array<{ event: AbsorptionEvent; cx: number; cy: number; radius: number }>) => {
      visibleAbsorptionCoordsRef.current = coords;
    }, []);

    const handleUpdateFootprintSettings = useCallback((updated: Partial<import('../../types/footprint').FootprintSettings>) => {
      if (onUpdatePreferences) {
        onUpdatePreferences({
          footprint: { ...preferences.footprint, ...updated },
        });
      }
    }, [onUpdatePreferences, preferences.footprint]);

    const processMouseMove = useCallback(() => {
      mouseRafRef.current = null;
      const coords = lastMousePosRef.current;
      if (!coords || !containerRef.current) return;

      const rect = containerRef.current.getBoundingClientRect();
      const mouseX = coords.clientX - rect.left;
      const mouseY = coords.clientY - rect.top;

      // Absorption bubble hit-test
      if (absorptionEngine && preferences.showAbsorption) {
        const absHit = absorptionEngine.hitTest(mouseX, mouseY, visibleAbsorptionCoordsRef.current);
        if (absHit) {
          setHoveredAbsorption({ event: absHit, x: coords.clientX, y: coords.clientY });
          handleHoverBigTrade(null, 0, 0);
          handleHoverZone(null, 0, 0);
          handleHoverFootprintDebug(null, 0, 0);
          return;
        }
      }
      setHoveredAbsorption((prev) => (prev.event ? { event: null, x: 0, y: 0 } : prev));

      if (preferences.showBigTrades || preferences.bigTrades?.volumeDotsEnabled) {
        const hit = bigTradesEngine.hitTest(mouseX, mouseY, visibleBigTradeCoordsRef.current);
        if (hit) {
          handleHoverBigTrade(hit, coords.clientX, coords.clientY);
          handleHoverZone(null, 0, 0);
          handleHoverFootprintDebug(null, 0, 0);
          return;
        }
      }

      handleHoverBigTrade(null, 0, 0);

      // Section 13: Hover Hit-Test for Liquidity Zones
      let zoneHit = false;
      if (series && chart) {
        const mousePrice = series.coordinateToPrice(mouseY);
        const mouseTime = chart.timeScale().coordinateToTime(mouseX);
        const mouseTimeSec = typeof mouseTime === 'number' ? mouseTime : (mouseTime as any)?.timestamp;

        if (mousePrice !== null && mouseTimeSec !== undefined) {
          const hitZone = heatmapEngine.getZoneEngine().hitTest(mousePrice, mouseTimeSec * 1000);
          if (hitZone) {
            zoneHit = true;
            handleHoverZone(hitZone, coords.clientX, coords.clientY);
            handleHoverFootprintDebug(null, 0, 0);
          } else {
            handleHoverZone(null, 0, 0);
          }

          // Section 14: Footprint Debug Inspection Tooltip
          if (!zoneHit && isFootprintActive && preferences.footprint.showDebugInspection) {
            const candle = footprintEngine.getCandleAtTime(mouseTimeSec);
            const bucketSize = footprintEngine.getBucketSize();
            if (candle && mousePrice >= (candle.low - bucketSize) && mousePrice <= (candle.high + bucketSize * 2)) {
              const level = footprintEngine.getLevelAtPrice(candle, mousePrice);
              if (level) {
                const yTop = series.priceToCoordinate(level.price + bucketSize);
                const yBottom = series.priceToCoordinate(level.price);
                if (yTop !== null && yBottom !== null) {
                  const yCenter = (yTop + yBottom) / 2;
                  const debugInfo: FootprintDebugInfo = {
                    candleStart: candle.candleStart,
                    candleEnd: candle.candleEnd,
                    timeframe: candle.timeframe,
                    bucketPrice: level.price,
                    bucketSize,
                    bucketMin: level.price,
                    bucketMax: level.price + bucketSize,
                    mouseScreenY: mouseY,
                    calcScreenYTop: yTop,
                    calcScreenYBottom: yBottom,
                    calcScreenYCenter: yCenter,
                    yDisplacementDelta: mouseY - yCenter,
                    bidVolume: level.bidVolume,
                    askVolume: level.askVolume,
                    totalVolume: level.totalVolume,
                    delta: level.delta,
                    isPoc: !!level.isPoc,
                    pocPrice: candle.pocPrice,
                    isAskImbalance: !!level.isAskImbalance,
                    isBidImbalance: !!level.isBidImbalance,
                    sourceDataValidity: candle.isComplete ? 'Historical / Complete' : 'Live / Forming',
                  };
                  handleHoverFootprintDebug(debugInfo, coords.clientX, coords.clientY);
                } else {
                  handleHoverFootprintDebug(null, 0, 0);
                }
              } else {
                handleHoverFootprintDebug(null, 0, 0);
              }
            } else {
              handleHoverFootprintDebug(null, 0, 0);
            }
          } else if (!zoneHit) {
            handleHoverFootprintDebug(null, 0, 0);
          }
        } else {
          handleHoverZone(null, 0, 0);
          handleHoverFootprintDebug(null, 0, 0);
        }
      }
    }, [bigTradesEngine, preferences.showBigTrades, preferences.bigTrades?.volumeDotsEnabled, series, chart, heatmapEngine, isFootprintActive, preferences.footprint.showDebugInspection, footprintEngine, handleHoverBigTrade, handleHoverZone, handleHoverFootprintDebug, preferences.showAbsorption, absorptionEngine]);

    const handleContainerClick = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
      if (!containerRef.current) return;
      if (!(preferences.showBigTrades || preferences.bigTrades?.volumeDotsEnabled)) {
        if (pinnedBigTrade) setPinnedBigTrade(null);
        return;
      }
      const rect = containerRef.current.getBoundingClientRect();
      const mouseX = e.clientX - rect.left;
      const mouseY = e.clientY - rect.top;
      const hit = bigTradesEngine.hitTest(mouseX, mouseY, visibleBigTradeCoordsRef.current);
      if (hit) {
        setPinnedBigTrade({
          event: hit.kind === 'event' ? hit.event : null,
          dot: hit.kind === 'volume_dot' ? hit.dot : null,
          x: e.clientX,
          y: e.clientY,
        });
      } else if (pinnedBigTrade) {
        setPinnedBigTrade(null);
      }
    }, [bigTradesEngine, pinnedBigTrade, preferences.showBigTrades, preferences.bigTrades?.volumeDotsEnabled]);

    const handleContainerMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
      // If mouse button is pressed (dragging/panning the chart), bypass hover hit-testing completely
      // to keep drag interactions buttery smooth at 120 FPS without React re-render lag
      if (e.buttons !== 0) {
        if (mouseRafRef.current !== null) {
          cancelAnimationFrame(mouseRafRef.current);
          mouseRafRef.current = null;
        }
        handleHoverZone(null, 0, 0);
        handleHoverBigTrade(null, 0, 0);
        handleHoverFootprintDebug(null, 0, 0);
        return;
      }

      lastMousePosRef.current = { clientX: e.clientX, clientY: e.clientY };
      if (mouseRafRef.current === null) {
        mouseRafRef.current = requestAnimationFrame(processMouseMove);
      }
    };

    useEffect(() => {
      return () => {
        if (mouseRafRef.current !== null) {
          cancelAnimationFrame(mouseRafRef.current);
          mouseRafRef.current = null;
        }
      };
    }, []);

    return (
      <div
        ref={containerRef}
        className="jarvis-chart-container"
        style={{
          position: 'relative',
          width: '100%',
          height: '100%',
          overflow: 'hidden',
          background: '#050507',
          cursor: 'crosshair',
          touchAction: 'none',
        }}
        onMouseMove={handleContainerMouseMove}
        onClick={handleContainerClick}
        onMouseLeave={() => {
          handleHoverBigTrade(null, 0, 0);
          setHoveredZone({ zone: null, x: 0, y: 0 });
          setHoveredFootprintDebug({ debug: null, x: 0, y: 0 });
        }}
        onDoubleClick={() => {
          if (series) {
            series.priceScale().applyOptions({ autoScale: true });
          }
          if (chart) {
            chart.timeScale().scrollToRealTime();
          }
        }}
      >
        {/* Layer 1: Heatmap Canvas in the background (zIndex: 1) */}
        {chart && series && dimensions.width > 0 && (preferences.showHeatmap || preferences.showBestBidAskLines) && (
          <HeatmapCanvas
            chart={chart}
            series={series}
            orderBook={orderBook}
            heatmapEngine={heatmapEngine}
            shiftDetector={shiftDetector}
            colorMapEngine={colorMapEngine}
            heatmapSettings={preferences.heatmap}
            showHeatmap={preferences.showHeatmap}
            showBestBidAsk={preferences.showBestBidAskLines}
            showDepthProfile={preferences.showDepthProfile && preferences.depthProfile?.enabled !== false}
            depthProfileWidth={dimensions.width > 0 && dimensions.width < 600 ? Math.min(preferences.depthProfile?.widthPx || 210, 145) : (preferences.depthProfile?.widthPx || 210)}
            showDeltaProfile={preferences.showDeltaProfile && preferences.deltaProfile?.enabled !== false}
            deltaProfileWidth={dimensions.width > 0 && dimensions.width < 600 ? Math.min(preferences.deltaProfile?.widthPx || 220, 145) : (preferences.deltaProfile?.widthPx || 220)}
            showGexProfile={Boolean(preferences.showGexProfile && preferences.gex?.showProfileLadder !== false && gexMetrics && gexMetrics.strikes && gexMetrics.strikes.length > 0)}
            gexProfileWidth={dimensions.width > 0 && dimensions.width < 640 ? Math.min(preferences.gex?.profileWidthPx || 260, 180) : (preferences.gex?.profileWidthPx || 260)}
            showCandles={preferences.showCandles}
            isFootprintActive={isFootprintActive}
            subscribeChartRender={subscribeChartRender}
            width={dimensions.width}
            height={dimensions.height}
          />
        )}

        {/* Layer 2: Candlestick Chart (Lightweight Charts) with transparent background (zIndex: 2) */}
        <div
          ref={chartHostRef}
          style={{
            position: 'absolute',
            top: 0,
            left: 0,
            width: '100%',
            height: '100%',
            zIndex: 2,
            pointerEvents: 'auto',
            touchAction: 'none',
          }}
        />

        {/* Layer 2.5: Professional Order-Flow Footprint Ladder Canvas (zIndex: 5) */}
        {chart && series && dimensions.width > 0 && isFootprintActive && (
          <FootprintCanvas
            chart={chart}
            series={series}
            footprintEngine={footprintEngine}
            orderBook={orderBook}
            settings={preferences.footprint}
            subscribeChartRender={subscribeChartRender}
            width={dimensions.width}
            height={dimensions.height}
          />
        )}

        {/* Layer 3: Institutional Big Trades & Volume Dots (zIndex: 6 - Above candlesticks & footprint) */}
        {chart && series && dimensions.width > 0 && (preferences.showBigTrades || preferences.bigTrades?.volumeDotsEnabled) && (
          <BigTradesCanvas
            chart={chart}
            series={series}
            engine={bigTradesEngine}
            timeframe={preferences.timeframe}
            enabled={preferences.showBigTrades || Boolean(preferences.bigTrades?.volumeDotsEnabled)}
            showCandles={preferences.showCandles}
            subscribeChartRender={subscribeChartRender}
            width={dimensions.width}
            height={dimensions.height}
            onUpdateRenderCoords={handleUpdateBigTradeCoords}
          />
        )}

        {/* Layer 3.5: Order-Flow Absorption Bubbles (Yellow A & A+, zIndex: 7) */}
        {chart && series && dimensions.width > 0 && preferences.showAbsorption && absorptionEngine && (
          <AbsorptionOverlay
            chart={chart}
            series={series}
            absorptionEngine={absorptionEngine}
            settings={preferences.absorption}
            width={dimensions.width}
            height={dimensions.height}
            timeframe={preferences.timeframe}
            subscribeChartRender={subscribeChartRender}
            onUpdateCoords={handleUpdateAbsorptionCoords}
          />
        )}

        {/* Layer 3.6: GEX Price Levels Overlay (Gamma Flip, Call Wall, Put Wall) */}
        {chart && series && (
          <GexChartOverlay
            chart={chart}
            series={series}
            metrics={gexMetrics || null}
            settings={preferences.gex}
            showGex={Boolean(preferences.showGex && preferences.gex?.showChartOverlay)}
          />
        )}

        {/* Layer 3: Solid Blue Side Volume Profile at Price on LEFT (zIndex: 8, Image 2) */}
        {chart && series && dimensions.width > 0 && isFootprintActive && preferences.footprint.showSideProfile && (
          <SideVolumeProfileCanvas
            chart={chart}
            series={series}
            footprintEngine={footprintEngine}
            settings={preferences.footprint}
            subscribeChartRender={subscribeChartRender}
            width={dimensions.width}
            height={dimensions.height}
            side="left"
          />
        )}

        {/* Layer 3.8: Interactive Long & Short Position Tool Overlay (TradingView Style, zIndex: 11) */}
        {chart && series && dimensions.width > 0 && (
          <PositionDrawingOverlay
            chart={chart}
            series={series}
            symbol={preferences.symbol}
            width={dimensions.width}
            height={dimensions.height}
            timeframe={preferences.timeframe}
            activeDrawingTool={activeDrawingTool || null}
            onClearDrawingTool={onClearDrawingTool || (() => {})}
            subscribeChartRender={subscribeChartRender}
          />
        )}

        {/* Layer 4: Current Order Book (COB) + Volume Profile & Delta Profile on Right (zIndex: 10) */}
        {chart && series && dimensions.width > 0 && preferences.showDepthProfile && preferences.depthProfile?.enabled !== false && (
          <DepthProfileCanvas
            chart={chart}
            series={series}
            orderBook={orderBook}
            heatmapEngine={heatmapEngine}
            settings={preferences.depthProfile}
            subscribeChartRender={subscribeChartRender}
            width={dimensions.width}
            height={dimensions.height}
            candles={candles || []}
          />
        )}

        {/* Layer 4.2: Delta Profile (Buy/Sell Delta Distribution by Price) on Right (zIndex: 11) */}
        {chart && series && dimensions.width > 0 && preferences.showDeltaProfile && preferences.deltaProfile?.enabled !== false && deltaProfileEngine && (
          <DeltaProfileCanvas
            chart={chart}
            series={series}
            deltaProfileEngine={deltaProfileEngine}
            orderBook={orderBook}
            settings={preferences.deltaProfile}
            subscribeChartRender={subscribeChartRender}
            width={dimensions.width}
            height={dimensions.height}
            candles={candles || []}
            isCobActive={preferences.showDepthProfile && preferences.depthProfile?.enabled !== false}
            cobWidth={
              dimensions.width < 600
                ? Math.min(preferences.depthProfile?.widthPx || 210, 145)
                : (preferences.depthProfile?.widthPx || 210)
            }
            symbol={preferences.symbol}
            exchange={preferences.exchange}
            onClose={() => {
              onUpdatePreferences?.({
                showDeltaProfile: false,
                deltaProfile: { ...preferences.deltaProfile, enabled: false },
              });
            }}
            onOpenSettings={onOpenDeltaProfileSettings}
          />
        )}

        {/* Layer 4.5: On-Chart GEX Profile Ladder (MenthorQ inspired, zIndex: 11) */}
        {chart && series && dimensions.width > 0 && preferences.showGexProfile && preferences.gex?.showProfileLadder !== false && gexMetrics && gexMetrics.strikes && gexMetrics.strikes.length > 0 && (
          <GexProfileCanvas
            chart={chart}
            series={series}
            metrics={gexMetrics || null}
            settings={preferences.gex}
            subscribeChartRender={subscribeChartRender}
            width={dimensions.width}
            height={dimensions.height}
            candles={candles || []}
            isCobActive={preferences.showDepthProfile && preferences.depthProfile?.enabled !== false}
            cobWidth={
              dimensions.width < 600
                ? Math.min(preferences.depthProfile?.widthPx || 210, 145)
                : (preferences.depthProfile?.widthPx || 210)
            }
            onClose={() => {
              onUpdatePreferences?.({
                showGexProfile: false,
                gex: { ...preferences.gex, showProfileLadder: false },
              });
            }}
            onOpenSettings={onOpenGexSettings}
          />
        )}

        {/* Layer 5: Bottom Volume & Candle Delta Histogram Panel (zIndex: 15) */}
        {chart && dimensions.width > 0 && isFootprintActive && preferences.footprint.showBottomPanel && (
          <BottomVolumeDeltaPanel
            chart={chart}
            footprintEngine={footprintEngine}
            settings={preferences.footprint}
            onUpdateSettings={handleUpdateFootprintSettings}
            subscribeChartRender={subscribeChartRender}
            width={dimensions.width}
          />
        )}

        {/* Layer 5.5: Standalone Cumulative Volume Delta (CVD) Panel (zIndex: 14) */}
        {chart && dimensions.width > 0 && cvdEngine && (preferences.showCvd || preferences.cvd?.enabled) && (
          <CvdPanel
            chart={chart}
            cvdEngine={cvdEngine}
            settings={preferences.cvd}
            onUpdateSettings={(cvdPatch) => {
              onUpdatePreferences?.({
                cvd: { ...preferences.cvd, ...cvdPatch },
                ...(cvdPatch.enabled !== undefined ? { showCvd: cvdPatch.enabled } : {}),
              });
            }}
            onOpenSettings={onOpenCvdSettings}
            onClose={() => {
              onUpdatePreferences?.({
                showCvd: false,
                cvd: { ...preferences.cvd, enabled: false },
              });
            }}
            subscribeChartRender={subscribeChartRender}
            width={dimensions.width}
            bottomOffsetPx={
              isFootprintActive && preferences.footprint.showBottomPanel
                ? (preferences.footprint.bottomPanelMinimized ? 28 : (preferences.footprint.bottomPanelHeight || 120))
                : 0
            }
          />
        )}

        {/* Liquidity Zone, Footprint Debug & Absorption Precision Tooltip */}
        <CrosshairOverlay
          hoveredZone={hoveredZone.zone}
          hoveredFootprintDebug={hoveredFootprintDebug.debug}
          hoveredAbsorption={hoveredAbsorption.event}
          cursorX={
            hoveredAbsorption.event
              ? hoveredAbsorption.x
              : hoveredZone.zone
              ? hoveredZone.x
              : hoveredFootprintDebug.x
          }
          cursorY={
            hoveredAbsorption.event
              ? hoveredAbsorption.y
              : hoveredZone.zone
              ? hoveredZone.y
              : hoveredFootprintDebug.y
          }
          symbol={preferences.symbol}
        />

        {/* Phase 7: Institutional Big Trades & Volume Dots Detail Popup */}
        {(() => {
          const activePopup = pinnedBigTrade || (hoveredBigTrade.event || hoveredBigTrade.dot ? hoveredBigTrade : null);
          if (!activePopup) return null;
          const cap = bigTradesEngine.getCapabilityInfo();
          const priceDecimals = InstrumentIdentityService.getIdentity(preferences.symbol)?.contractSpecs?.priceDecimals ?? 2;
          return (
            <BigTradesPopup
              event={activePopup.event}
              volumeDot={activePopup.dot}
              unitLabel={cap.unitLabel}
              priceDecimals={priceDecimals}
              cursorX={activePopup.x}
              cursorY={activePopup.y}
              pinned={Boolean(pinnedBigTrade)}
              onClose={() => setPinnedBigTrade(null)}
            />
          );
        })()}

        {/* Real-time Countdown Timer on the Price Marker for Active Candle Finish */}
        {chart && series && dimensions.width > 0 && (
          <CandleCountdownMarker
            chart={chart}
            series={series}
            timeframe={preferences.timeframe}
            currentCandleRef={currentCandleRef}
            width={dimensions.width}
            height={dimensions.height}
          />
        )}

        {/* Phase 9 #22: Live Economic News Timeline Markers Overlay (Non-destructive to OHLC) */}
        {chart && dimensions.width > 0 && (
          <NewsChartOverlay
            chart={chart}
            symbol={preferences.symbol}
            subscribeChartRender={subscribeChartRender}
            width={dimensions.width}
            height={dimensions.height}
            onOpenNewsTerminal={onOpenNewsTerminal}
          />
        )}

      </div>
    );
  }
);

export const JarvisChart = React.memo(JarvisChartComponent);
