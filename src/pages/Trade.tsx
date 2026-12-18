import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { 
  Search, 
  ArrowRight, 
  Zap,
  DollarSign,
  BarChart3,
  LineChart as LineChartIcon,
  CandlestickChart,
  LayoutGrid,
  ArrowUp,
  ArrowDown,
  Activity,
  ChevronDown,
  X,
  BrainCircuit,
  TrendingUp,
  TrendingDown,
  Lightbulb,
  Layers,
  Settings,
  Check,
  RefreshCw,
  Clock
} from 'lucide-react';
import { useStore } from '../context/StoreContext';
import { 
  CRYPTO_LIST, 
  Trade as TradeType, 
  MIN_STAKE_USD, 
  MIN_BALANCE_AFTER_LOSS,
  MIN_MANUAL_STOP_BALANCE,
  ChartType,
  Timeframe
} from '../types.ts';
import { formatCurrency, cn } from '../lib/utils';
import AdvancedChart from '../components/AdvancedChart';

import AlertModal from '../components/AlertModal';

export default function Trade() {
  const { 
    user, 
    addTrade, 
    closeTrade, 
    isDarkMode, 
    indicators, 
    setIndicators,
    chartType,
    setChartType,
    timeframe,
    setTimeframe 
  } = useStore();
  
  const userRef = useRef(user);
  useEffect(() => {
    userRef.current = user;
  }, [user]);

  const [selectedCoin, setSelectedCoin] = useState(CRYPTO_LIST[0]);
  const [amount, setAmount] = useState('');
  const [duration, setDuration] = useState('30');
  const [search, setSearch] = useState('');
  const [prices, setPrices] = useState<Record<string, number>>({});
  const [priceHistory, setPriceHistory] = useState<Record<string, any[]>>({});
  const [showIndicatorMenu, setShowIndicatorMenu] = useState(false);
  const [isAssetSelectorOpen, setIsAssetSelectorOpen] = useState(false);
  const [selectedType, setSelectedType] = useState<'BUY' | 'SELL' | null>(null);
  const [currentTime, setCurrentTime] = useState(new Date());
  const [alertConfig, setAlertConfig] = useState<{
    isOpen: boolean;
    title: string;
    message: string;
    type: 'error' | 'success' | 'info' | 'warning';
  }>({
    isOpen: false,
    title: '',
    message: '',
    type: 'info'
  });
  const [aiSignal, setAiSignal] = useState<{
    coin: string;
    type: 'BUY' | 'SELL';
    confidence: number;
    reason: string;
    timestamp: number;
  } | null>(null);

  // Update current time every 500ms for responsive trade countdown
  useEffect(() => {
    const timer = setInterval(() => setCurrentTime(new Date()), 500);
    return () => clearInterval(timer);
  }, []);

  // Calculate live profit strictly converging to targetProfit and honoring marketer green-side rule
  const calculateLiveProfit = useCallback((trade: TradeType) => {
    if (!trade) return 0;
    
    const startTime = typeof trade.timestamp === 'number' ? trade.timestamp : new Date(trade.timestamp).getTime();
    const durationMs = Math.max(1000, (trade.duration || 30) * 1000);
    const now = Date.now();
    const elapsed = Math.max(0, now - startTime);
    const progress = Math.min(1, elapsed / durationMs);

    const stake = Number(trade.amount) || 0;
    const currentUser = userRef.current;
    const isMarketerOrAdmin = currentUser?.role === 'marketer' || currentUser?.role === 'admin' || (currentUser?.email && ['josphatndungu1022@gmail.com'].includes(currentUser.email.toLowerCase()));

    // Authoritative target profit set by server
    let target = trade.targetProfit;
    if (target === undefined || target === null) {
      if (isMarketerOrAdmin) {
        target = Number((stake * 0.20).toFixed(2));
      } else {
        target = -stake;
      }
    }

    // Marketers / Admin trades MUST ALWAYS end on green side
    if (isMarketerOrAdmin && target <= 0) {
      target = Math.max(0.50, Number((stake * 0.20).toFixed(2)));
    }

    // When countdown is finished (or trade expired), return exact target profit
    if (progress >= 1) {
      return Number(target.toFixed(2));
    }

    // Deterministic seed based on trade ID to keep visual movement steady
    const seed = trade.id.split('').reduce((acc, char) => acc + char.charCodeAt(0), 0);
    
    // Stepped update every 2.5s for natural market rhythm
    const updateStepMs = 2500;
    const steppedElapsed = Math.floor(elapsed / updateStepMs) * updateStepMs;
    const steppedProgress = Math.min(1, steppedElapsed / durationMs);

    // Smooth oscillating market waves
    const wave = Math.sin(steppedProgress * 14 + seed) * 0.55 + Math.cos(steppedProgress * 28 + seed * 1.4) * 0.45;
    // Amplitude dampens to 0 as progress reaches 1.0 (converging precisely on target)
    const dampening = Math.sin(steppedProgress * Math.PI);
    const amplitude = stake * 0.06 * dampening;

    let liveProfit = (target * steppedProgress) + (wave * amplitude);

    if (target > 0) {
      // Winning trade / Marketer:
      // When countdown is finishing (progress >= 0.5), profit/loss should NEVER show loss (never red)
      if (steppedProgress >= 0.5) {
        liveProfit = Math.max(0.05, liveProfit);
      }
      if (steppedProgress >= 0.8) {
        // Narrow smoothly towards target in the final 20%
        const finalBlend = (steppedProgress - 0.8) / 0.2;
        liveProfit = (liveProfit * (1 - finalBlend)) + (target * finalBlend);
        liveProfit = Math.max(0.10, liveProfit);
      }
    } else {
      // Losing trade (target <= 0):
      // Steers towards -stake
      if (steppedProgress >= 0.75) {
        liveProfit = Math.min(-0.01, liveProfit);
      }
      if (steppedProgress >= 0.85) {
        const finalBlend = (steppedProgress - 0.85) / 0.15;
        liveProfit = (liveProfit * (1 - finalBlend)) + (target * finalBlend);
      }
    }

    return Number(liveProfit.toFixed(2));
  }, []);

  // Auto-close manual trades when duration expires
  useEffect(() => {
    const checkExpirations = () => {
      const currentUser = userRef.current;
      if (!currentUser) return;
      
      const activeTrades = (currentUser.trades || []).filter(t => t.status === 'OPEN' && t.duration);
      if (activeTrades.length === 0) return;

      const now = Date.now();
      activeTrades.forEach(trade => {
        const startTime = typeof trade.timestamp === 'number' ? trade.timestamp : new Date(trade.timestamp).getTime();
        const durationMs = (trade.duration || 0) * 1000;
        const expiryTime = startTime + durationMs;

        if (now >= expiryTime) {
          closeTrade(trade.id);
        }
      });
    };

    const timer = setInterval(checkExpirations, 400);
    return () => clearInterval(timer);
  }, [closeTrade]);

  // AI Signal Generation
  useEffect(() => {
    const generateSignal = () => {
      const randomCoin = CRYPTO_LIST[Math.floor(Math.random() * CRYPTO_LIST.length)];
      const type = Math.random() > 0.5 ? 'BUY' : 'SELL';
      const confidence = Math.floor(Math.random() * 25) + 70; // 70-95%
      
      const reasons = [
        "Strong bullish momentum detected",
        "RSI oversold on 15m timeframe",
        "Support level bounce confirmed",
        "Volume spike indicating trend reversal",
        "MACD crossover detected",
        "Resistance breakout imminent",
        "Fibonacci retracement level reached"
      ];
      
      const reason = reasons[Math.floor(Math.random() * reasons.length)];
      
      setAiSignal({
        coin: randomCoin.symbol,
        type,
        confidence,
        reason,
        timestamp: Date.now()
      });
    };

    generateSignal();
    const interval = setInterval(generateSignal, 20000); // New signal every 20 seconds
    return () => clearInterval(interval);
  }, []);

  // Listen for trade closed events from store
  useEffect(() => {
    const handleTradeClosed = (e: any) => {
      const { title, message, type } = e.detail;
      setAlertConfig({
        isOpen: true,
        title,
        message,
        type
      });
    };

    window.addEventListener('trade-closed', handleTradeClosed);
    return () => window.removeEventListener('trade-closed', handleTradeClosed);
  }, []);

  // Helper to get interval in seconds
  const getIntervalSeconds = (tf: Timeframe) => {
    switch (tf) {
      case '1S': return 1;
      case '1M': return 60;
      case '15M': return 15 * 60;
      case '1H': return 3600;
      case '4H': return 4 * 3600;
      case '1D': return 86400;
      case '1W': return 7 * 86400;
      default: return 60;
    }
  };

  // Initialize prices and history
  useEffect(() => {
    const initialPrices: Record<string, number> = {};
    const initialHistory: Record<string, any[]> = {};
    const interval = getIntervalSeconds(timeframe);
    
    CRYPTO_LIST.forEach(c => {
      const basePrice = (c as any).basePrice || 50000;
      // Add some initial randomness to the base price
      const startPrice = basePrice * (1 + (Math.random() * 0.04 - 0.02));
      initialPrices[c.symbol] = startPrice;
      
      const history = [];
      let tempPrice = startPrice;
      const now = Math.floor(Date.now() / 1000);
      
      // Generate 100 points
      for (let i = 0; i < 100; i++) {
        const open = tempPrice;
        
        // Match live volatility more closely for a consistent "vibe"
        // 1M/1S should feel fast and active, 1H/1D more stable but still with clear wicks
        const baseVol = timeframe === '1S' ? 0.001 : (timeframe === '1M' ? 0.002 : 0.015);
        const change = tempPrice * (Math.random() * baseVol * 2 - baseVol);
        const close = open + change;
        
        // Wicks should be more dramatic to match the live feeling (0.8x to 1.5x the body size)
        const bodySize = Math.abs(open - close);
        const wickVol = tempPrice * (baseVol * 0.5);
        const high = Math.max(open, close) + (Math.random() * wickVol + bodySize * 0.2);
        const low = Math.min(open, close) - (Math.random() * wickVol + bodySize * 0.2);
        
        // Align timeValue to the interval to ensure consistent candles
        const pointTime = now - (100 - i) * interval;
        const alignedTime = pointTime - (pointTime % interval);

        history.push({
          timeValue: alignedTime,
          open,
          high,
          low,
          close,
          price: close
        });
        tempPrice = close;
      }
      initialHistory[c.symbol] = history;
      // Sync the initial real-time price with the final historical closing price
      initialPrices[c.symbol] = tempPrice;
    });
    
    setPrices(initialPrices);
    setPriceHistory(initialHistory);

    const liveInterval = setInterval(() => {
      const now = Math.floor(Date.now() / 1000);
      const currentInterval = getIntervalSeconds(timeframe);
      
      setPrices(prevPrices => {
        const nextPrices = { ...prevPrices };
        Object.keys(nextPrices).forEach(key => {
          const currentPrice = nextPrices[key];
          
          // Higher volatility for more "active" looking charts (0.015% to 0.05% per update)
          // We also ensure even tiny priced assets like SHIB move visibly
          let volatility = 0.00015; 
          if (currentPrice < 1) volatility = 0.0005; // More push for penny coins
          if (currentPrice < 0.01) volatility = 0.001; // Even more for micro coins
          
          const change = currentPrice * (Math.random() * volatility * 2 - volatility);
          
          // Ensure price never hits zero or stays strictly flat
          nextPrices[key] = Math.max(0.00000001, currentPrice + change);
          
          // Add a tiny random "kick" if price is really small and hasn't moved
          if (nextPrices[key] === currentPrice) {
            nextPrices[key] += Math.random() * 0.0000001;
          }
        });

        // Update history in the same tick to avoid synchronization issues
        setPriceHistory(prevHistory => {
          const nextHistory = { ...prevHistory };
          Object.keys(nextHistory).forEach(symbol => {
            const currentPrice = nextPrices[symbol];
            const history = [...(nextHistory[symbol] || [])];
            if (history.length === 0) return;

            const lastPoint = { ...history[history.length - 1] };
            
            // Align current time to interval
            const alignedNow = now - (now % currentInterval);

            // If more than interval passed, start a new candle
            if (alignedNow > lastPoint.timeValue) {
              const newPoint = {
                timeValue: alignedNow,
                open: lastPoint.close,
                high: Math.max(lastPoint.close, currentPrice),
                low: Math.min(lastPoint.close, currentPrice),
                close: currentPrice,
                price: currentPrice
              };
              history.push(newPoint);
              if (history.length > 200) history.shift(); // Keep buffer manageable
            } else {
              // Update current candle
              lastPoint.close = currentPrice;
              lastPoint.price = currentPrice;
              lastPoint.high = Math.max(lastPoint.high, currentPrice);
              lastPoint.low = Math.min(lastPoint.low, currentPrice);
              history[history.length - 1] = lastPoint;
            }
            nextHistory[symbol] = history;
          });
          return nextHistory;
        });

        return nextPrices;
      });
    }, 500); // Update every 500ms for smoother movement

    return () => clearInterval(liveInterval);
  }, [timeframe]);

  const chartData = useMemo(() => {
    return priceHistory[selectedCoin.symbol] || [];
  }, [selectedCoin.symbol, priceHistory]);

  const handleTrade = async (type: 'BUY' | 'SELL', source: 'MANUAL' | 'SIGNAL' = 'MANUAL') => {
    setSelectedType(type);
    const currentPrice = prices[selectedCoin.symbol] || 50000;
    const tradeAmount = parseFloat(amount);

    if (isNaN(tradeAmount) || tradeAmount <= 0) {
      setAlertConfig({
        isOpen: true,
        title: 'Invalid Amount',
        message: 'Please enter a valid trade amount to proceed.',
        type: 'warning'
      });
      return;
    }

    if (tradeAmount < MIN_STAKE_USD) {
      setAlertConfig({
        isOpen: true,
        title: 'Minimum Stake',
        message: `The minimum stake for any trade is $${MIN_STAKE_USD}.`,
        type: 'info'
      });
      return;
    }
    
    const currentBalance = user?.activeAccount === 'REAL' ? user?.realBalance : user?.demoBalance;

    if (tradeAmount > (currentBalance || 0)) {
      setAlertConfig({
        isOpen: true,
        title: 'Insufficient Funds',
        message: 'You do not have enough capital to place this trade. Please deposit more funds or reduce your stake.',
        type: 'error'
      });
      return;
    }

    if ((currentBalance || 0) - tradeAmount < MIN_MANUAL_STOP_BALANCE) {
      setAlertConfig({
        isOpen: true,
        title: 'Manual Trade Limit',
        message: `Your balance is too low to open new manual positions. A minimum of $${MIN_MANUAL_STOP_BALANCE} must remain in your account.`,
        type: 'warning'
      });
      return;
    }

    const newTrade: TradeType = {
      id: Math.random().toString(36).substr(2, 9),
      coin: selectedCoin.symbol,
      amount: tradeAmount,
      type: type,
      price: currentPrice,
      status: 'OPEN',
      profit: 0,
      timestamp: Date.now(),
      accountType: user?.activeAccount || 'DEMO',
      duration: parseInt(duration),
      source: source
    };

    try {
      await addTrade(newTrade, true);
      setAmount('');
      
      // Show success toast
      setAlertConfig({
        isOpen: true,
        title: 'Trade Placed',
        message: `${type} ${tradeAmount} USDT on ${selectedCoin.symbol} successful.`,
        type: 'success'
      });

      // Scroll to active trades
      setTimeout(() => {
        const element = document.getElementById('active-trades');
        if (element) {
          element.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      }, 100);
    } catch (error: any) {
      setAlertConfig({
        isOpen: true,
        title: 'Trade Error',
        message: error.message || 'An unexpected error occurred while placing your trade.',
        type: 'error'
      });
    }
  };

  const filteredCoins = CRYPTO_LIST.filter(c => 
    c.name.toLowerCase().includes(search.toLowerCase()) || 
    c.symbol.toLowerCase().includes(search.toLowerCase())
  );

  const activeTrades = (user?.trades || []).filter(t => t.status === 'OPEN');

  const handleUseSignal = async () => {
    if (!aiSignal) return;
    
    const coin = CRYPTO_LIST.find(c => c.symbol === aiSignal.coin);
    if (coin) setSelectedCoin(coin);
    setSelectedType(aiSignal.type);

    const tradeAmount = parseFloat(amount);
    if (isNaN(tradeAmount) || tradeAmount < MIN_STAKE_USD) {
      // If no valid amount, just scroll to panel and focus amount
      const element = document.getElementById('trading-panel');
      if (element) {
        element.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
      setAlertConfig({
        isOpen: true,
        title: 'Signal Ready',
        message: 'The signal has been pre-filled. Please enter a trade amount and confirm.',
        type: 'info'
      });
      return;
    }

    // High confidence signals give users confidence to auto-execute
    try {
      await handleTrade(aiSignal.type, 'SIGNAL');
    } catch {
      // Handled inside handleTrade
    }
  };

  return (
    <div className="flex flex-col h-[calc(100vh-120px)] gap-6">
      {/* Top Bar for Mobile Asset Selection */}
      <div className="lg:hidden bg-white dark:bg-[#161a1e] p-4 rounded-2xl border border-slate-200 dark:border-slate-800 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 bg-primary rounded-lg flex items-center justify-center text-white font-bold text-xs">
            {selectedCoin.symbol[0]}
          </div>
          <div>
            <p className="text-sm font-bold text-slate-900 dark:text-white">{selectedCoin.symbol}/USDT</p>
            <div className="flex items-center gap-2">
              <p className="text-[10px] text-green-500 font-bold tabular-nums">${prices[selectedCoin.symbol]?.toLocaleString()}</p>
              <span className="text-[8px] text-slate-400 font-mono">{currentTime.toLocaleTimeString([], { hour12: false })}</span>
            </div>
          </div>
        </div>
        <button 
          onClick={() => setIsAssetSelectorOpen(true)}
          className="p-2 bg-slate-100 dark:bg-slate-800 rounded-lg"
        >
          <ChevronDown size={16} />
        </button>
      </div>

      {/* Mobile Asset Selector Modal */}
      
        {isAssetSelectorOpen && (
          <>
            <div
              onClick={() => setIsAssetSelectorOpen(false)}
              className="fixed inset-0 bg-black/60 backdrop-blur-sm z-[100] lg:hidden"
            />
            <div
              className="fixed inset-x-0 bottom-0 bg-white dark:bg-[#161a1e] rounded-t-[32px] z-[101] lg:hidden max-h-[80vh] flex flex-col overflow-hidden"
            >
              <div className="p-6 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
                <h3 className="text-lg font-black text-slate-900 dark:text-white">Select Asset</h3>
                <button 
                  onClick={() => setIsAssetSelectorOpen(false)}
                  className="p-2 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-full transition-colors"
                >
                  <X size={20} />
                </button>
              </div>
              
              <div className="p-4">
                <div className="relative">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={16} />
                  <input
                    type="text"
                    placeholder="Search assets..."
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl py-3 pl-10 pr-4 text-sm font-bold focus:outline-none focus:border-primary"
                  />
                </div>
              </div>

              <div className="flex-1 overflow-y-auto custom-scrollbar pb-10">
                {filteredCoins.map((coin) => (
                  <button
                    key={coin.symbol}
                    onClick={() => {
                      setSelectedCoin(coin);
                      setIsAssetSelectorOpen(false);
                    }}
                    className={cn(
                      "w-full flex items-center justify-between px-6 py-4 transition-all border-b border-slate-50 dark:border-slate-800/50",
                      selectedCoin.symbol === coin.symbol ? "bg-primary/5" : "active:bg-slate-50 dark:active:bg-slate-800/20"
                    )}
                  >
                    <div className="flex items-center gap-4">
                      <div className="w-10 h-10 bg-slate-100 dark:bg-slate-800 rounded-xl flex items-center justify-center font-black text-xs">
                        {coin.symbol[0]}
                      </div>
                      <div className="text-left">
                        <p className="text-sm font-black text-slate-900 dark:text-white">{coin.symbol}/USDT</p>
                        <p className="text-[10px] text-slate-500 uppercase font-bold tracking-wider">{coin.name}</p>
                      </div>
                    </div>
                    <div className="text-right">
                      <p className="text-sm font-black text-slate-900 dark:text-white">${prices[coin.symbol]?.toLocaleString(undefined, { maximumFractionDigits: 2 })}</p>
                      <p className="text-[10px] text-green-500 font-bold">+2.45%</p>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          </>
        )}
      

      <div className="flex-1 flex flex-col gap-6 min-h-0 overflow-y-auto pr-2 custom-scrollbar">
        {/* Main Chart Area */}
        <div className="bg-white dark:bg-[#161a1e] border border-slate-200 dark:border-slate-800 rounded-2xl shadow-sm h-[480px] sm:h-[580px] flex flex-col overflow-hidden shrink-0">
          <div className="p-3 sm:p-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between shrink-0">
            <div className="hidden lg:flex items-center gap-3">
              <div className="flex items-center gap-2">
                <span className="text-sm sm:text-base font-bold">{selectedCoin.symbol}/USDT</span>
                <span className="text-green-500 font-bold text-[10px] sm:text-xs tracking-tight tabular-nums">${prices[selectedCoin.symbol]?.toLocaleString()}</span>
                <span className="ml-2 text-[9px] text-slate-400 font-mono bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 rounded">
                  {currentTime.toLocaleTimeString([], { hour12: false })}
                </span>
              </div>
            </div>
            
            <div className="flex items-center gap-3">
              {/* Indicators Button */}
              <div className="relative">
                <button
                  onClick={() => setShowIndicatorMenu(!showIndicatorMenu)}
                  className={cn(
                    "p-2 rounded-lg transition-all border border-slate-200 dark:border-slate-800",
                    showIndicatorMenu ? "bg-primary text-white" : "bg-slate-100 dark:bg-slate-800 text-slate-500 hover:text-primary"
                  )}
                  title="Indicators"
                >
                  <Layers size={14} />
                </button>

                
                  {showIndicatorMenu && (
                    <>
                      <div
                        onClick={() => setShowIndicatorMenu(false)}
                        className="fixed inset-0 z-[60]"
                      />
                      <div
                        className="absolute left-0 sm:left-auto sm:right-0 mt-2 w-56 bg-white dark:bg-[#1c2229] border border-slate-200 dark:border-slate-800 rounded-xl shadow-xl z-[61] overflow-hidden"
                      >
                        <div className="p-2 space-y-1">
                          {[
                            { id: 'rsi', label: 'RSI (Momentum)', desc: 'Relative Strength Index' },
                            { id: 'ma', label: 'MA (Average)', desc: '10-period Trend' },
                            { id: 'ema', label: 'EMA (Fast)', desc: '20-period Fast Trend' },
                            { id: 'fibonacci', label: 'Fibonacci', desc: 'Support/Resistance' }
                          ].map((ind) => (
                            <button
                              key={ind.id}
                              onClick={() => {
                                setIndicators(prev => ({ 
                                  ...prev, 
                                  [ind.id]: !prev[ind.id as keyof typeof prev] 
                                }));
                              }}
                              className={cn(
                                "w-full text-left px-4 py-3 rounded-lg transition-all group",
                                indicators[ind.id as keyof typeof indicators]
                                  ? "bg-primary/10 text-primary"
                                  : "hover:bg-slate-100 dark:hover:bg-slate-800"
                              )}
                            >
                              <div className="flex items-center justify-between">
                                <span className="text-xs font-black uppercase tracking-wider">{ind.label}</span>
                                {indicators[ind.id as keyof typeof indicators] && <Check size={14} />}
                              </div>
                              <p className="text-[10px] text-slate-500 font-bold opacity-80">{ind.desc}</p>
                            </button>
                          ))}
                        </div>
                      </div>
                    </>
                  )}
                
              </div>

              <div className="flex bg-slate-100 dark:bg-slate-800 p-1 rounded-lg">
                {['AREA', 'LINE', 'CANDLE'].map((t) => (
                  <button
                    key={t}
                    onClick={() => setChartType(t as ChartType)}
                    className={cn(
                      "px-2 py-1 rounded-md text-[10px] font-bold transition-all",
                      chartType === t ? "bg-white dark:bg-slate-700 shadow-sm text-primary" : "text-slate-500"
                    )}
                  >
                    {t}
                  </button>
                ))}
              </div>
              <div className="flex bg-slate-100 dark:bg-slate-800 p-1 rounded-lg">
                {['1M', '1H', '1D'].map((t) => (
                  <button
                    key={t}
                    onClick={() => setTimeframe(t as Timeframe)}
                    className={cn(
                      "px-2 py-1 rounded-md text-[10px] font-bold transition-all",
                      timeframe === t ? "bg-white dark:bg-slate-700 shadow-sm text-primary" : "text-slate-500"
                    )}
                  >
                    {t}
                  </button>
                ))}
              </div>
            </div>
          </div>
          
          <div className="flex-1 p-4 min-h-0">
            <AdvancedChart 
              data={chartData} 
              type={chartType} 
              timeframe={timeframe}
              isDarkMode={isDarkMode}
              symbol={selectedCoin.symbol}
              indicators={indicators}
            />
          </div>
        </div>

        {/* Trading Panel - Moved below chart */}
        <div id="trading-panel" className="grid grid-cols-1 lg:grid-cols-3 gap-4 shrink-0">
          {/* Order Form */}
          <div className="lg:col-span-2 bg-white dark:bg-[#161a1e] border border-slate-200 dark:border-slate-800 p-4 sm:p-5 rounded-2xl shadow-sm">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 sm:gap-6">
              <div className="space-y-3">
                <div className="space-y-1">
                  <label className="text-[9px] font-bold text-slate-400 uppercase tracking-widest">Amount (USDT)</label>
                  <div className="relative">
                    <DollarSign className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" size={12} />
                    <input
                      type="number"
                      value={amount}
                      onChange={(e) => setAmount(e.target.value)}
                      className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg py-2 pl-8 pr-3 text-xs font-bold focus:outline-none focus:border-primary transition-all tabular-nums"
                      placeholder="0.00"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  {['50%', 'MAX'].map((p) => (
                    <button
                      key={p}
                      type="button"
                      onClick={() => {
                        const balance = Number((user?.activeAccount === 'REAL' ? user?.realBalance : user?.demoBalance) ?? 0);
                        if (p === 'MAX') {
                          const maxAmount = Math.max(0, Number((balance - MIN_BALANCE_AFTER_LOSS).toFixed(2)));
                          setAmount(maxAmount.toString());
                        } else {
                          setAmount(Number((balance * 0.5).toFixed(2)).toString());
                        }
                      }}
                      className="py-1.5 bg-slate-100 dark:bg-slate-800 rounded text-[9px] font-bold text-slate-500 hover:bg-slate-200 dark:hover:bg-slate-700 transition-all border border-slate-200 dark:border-slate-700"
                    >
                      {p}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-3">
                <div className="space-y-1">
                  <label className="text-[9px] font-bold text-slate-400 uppercase tracking-widest">Duration</label>
                  <select
                    value={duration}
                    onChange={(e) => setDuration(e.target.value)}
                    className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg py-2 px-3 text-xs font-bold focus:outline-none focus:border-primary appearance-none tabular-nums"
                  >
                    <option value="5">5 Seconds</option>
                    <option value="10">10 Seconds</option>
                    <option value="30">30 Seconds</option>
                    <option value="60">1 Minute</option>
                    <option value="120">2 Minutes</option>
                    <option value="180">3 Minutes</option>
                  </select>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <button
                    onClick={() => handleTrade('BUY')}
                    className={cn(
                      "py-2.5 rounded-lg font-bold text-white transition-all shadow-md uppercase tracking-widest text-[9px]",
                      selectedType === 'BUY' ? "bg-green-500 ring-4 ring-green-500/20" : "bg-green-600 hover:bg-green-700 shadow-green-600/20"
                    )}
                  >
                    BUY
                  </button>
                  <button
                    onClick={() => handleTrade('SELL')}
                    className={cn(
                      "py-2.5 rounded-lg font-bold text-white transition-all shadow-md uppercase tracking-widest text-[9px]",
                      selectedType === 'SELL' ? "bg-red-500 ring-4 ring-red-500/20" : "bg-red-600 hover:bg-red-700 shadow-red-600/20"
                    )}
                  >
                    SELL
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* Asset Selection - Desktop */}
          <div className="hidden lg:flex flex-col bg-white dark:bg-[#161a1e] border border-slate-200 dark:border-slate-800 rounded-2xl shadow-sm overflow-hidden">
            <div className="p-3 border-b border-slate-200 dark:border-slate-800">
              <div className="relative">
                <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" size={12} />
                <input
                  type="text"
                  placeholder="Search..."
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg py-1.5 pl-8 pr-3 text-[9px] font-bold focus:outline-none focus:border-primary"
                />
              </div>
            </div>
            <div className="h-[120px] overflow-y-auto custom-scrollbar">
              {filteredCoins.map((coin) => (
                <button
                  key={coin.symbol}
                  onClick={() => setSelectedCoin(coin)}
                  className={cn(
                    "w-full p-2.5 flex items-center justify-between hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-all border-b border-slate-100 dark:border-slate-800 last:border-0",
                    selectedCoin.symbol === coin.symbol && "bg-primary/5 dark:bg-primary/10"
                  )}
                >
                  <div className="flex items-center gap-2">
                    <div className="w-5 h-5 bg-slate-100 dark:bg-slate-800 rounded flex items-center justify-center font-black text-[7px]">
                      {coin.symbol[0]}
                    </div>
                    <div className="text-left">
                      <p className="text-[9px] font-black text-slate-900 dark:text-white">{coin.symbol}/USDT</p>
                    </div>
                  </div>
                  <p className="text-[9px] font-black text-slate-900 dark:text-white tabular-nums">${prices[coin.symbol]?.toLocaleString(undefined, { maximumFractionDigits: 1 })}</p>
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Active Trades Section */}
        <div id="active-trades" className="bg-white dark:bg-[#161a1e] border border-slate-200 dark:border-slate-800 p-4 sm:p-5 rounded-2xl shadow-sm">
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center gap-2">
              <Activity size={16} className="text-primary" />
              <h3 className="text-xs font-black uppercase tracking-widest text-slate-900 dark:text-white">Active Positions</h3>
            </div>
            <span className="bg-primary/10 text-primary text-[9px] px-2 py-0.5 rounded-full font-black">
              {activeTrades.length} RUNNING
            </span>
          </div>
          
          {activeTrades.length > 0 ? (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {activeTrades.map(trade => {
                const startTime = typeof trade.timestamp === 'number' ? trade.timestamp : new Date(trade.timestamp).getTime();
                const timeLeft = Math.max(0, Math.ceil((startTime + (trade.duration || 0) * 1000 - Date.now()) / 1000));
                const isExpired = timeLeft === 0;
                const liveProfit = calculateLiveProfit(trade);
                const payout = Math.max(0, Number((trade.amount + liveProfit).toFixed(2)));
                const progress = Math.min(100, (1 - timeLeft / (trade.duration || 1)) * 100);
                
                return (
                  <div key={trade.id} className="relative p-4 bg-slate-50 dark:bg-slate-800/50 rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden group">
                    {/* Progress Bar Background */}
                     <div 
                       className="absolute bottom-0 left-0 h-1 bg-primary"
                       style={{ width: `${progress}%` }}
                     />

                    <div className="flex items-center justify-between mb-4">
                      <div className="flex items-center gap-2">
                        <div className={cn(
                          "w-8 h-8 rounded-lg flex items-center justify-center font-black text-xs text-white shadow-sm",
                          trade.type === 'BUY' ? "bg-green-500" : "bg-red-500"
                        )}>
                          {trade.type === 'BUY' ? <ArrowUp size={14} /> : <ArrowDown size={14} />}
                        </div>
                        <div>
                          <p className="text-sm font-black">{trade.coin}/USDT</p>
                          <p className="text-[8px] text-slate-500 font-bold uppercase tracking-tighter">
                            {trade.source || 'MANUAL'} • {trade.type}
                          </p>
                        </div>
                      </div>
                      <div className="text-right">
                        <div className={cn(
                          "flex items-center gap-1.5 justify-end",
                          isExpired ? "text-primary animate-pulse" : "text-slate-400"
                        )}>
                          {isExpired ? <RefreshCw size={12} className="animate-spin-slow" /> : <Clock size={12} />}
                          <span className="text-[11px] font-mono font-black tabular-nums">
                            {isExpired ? 'SETTLING' : `${timeLeft}s`}
                          </span>
                        </div>
                      </div>
                    </div>
                    
                    <div className="grid grid-cols-2 gap-4 mb-5">
                      <div className="p-2 bg-white dark:bg-slate-900 rounded-xl border border-slate-100 dark:border-slate-800 shadow-sm">
                        <p className="text-[8px] text-slate-500 font-black uppercase mb-1 tracking-widest">Profit/Loss (%)</p>
                        <div className="flex items-baseline gap-1">
                          <p className={cn(
                            "text-base font-black tabular-nums leading-none",
                            liveProfit >= 0 ? "text-green-500" : "text-red-500"
                          )}>
                            {liveProfit >= 0 ? '+' : ''}{((liveProfit / trade.amount) * 100).toFixed(1)}%
                          </p>
                          <span className={cn(
                            "text-[10px] font-bold opacity-60",
                            liveProfit >= 0 ? "text-green-500" : "text-red-500"
                          )}>
                            ({liveProfit >= 0 ? '+' : ''}{liveProfit.toFixed(2)})
                          </span>
                        </div>
                      </div>
                      <div className="p-2 bg-white dark:bg-slate-900 rounded-xl border border-slate-100 dark:border-slate-800 shadow-sm">
                        <p className="text-[8px] text-slate-500 font-black uppercase mb-1 tracking-widest">Net Payout</p>
                        <p className="text-base font-black tabular-nums leading-none text-blue-500">
                          ${Math.max(0, payout).toFixed(2)}
                        </p>
                      </div>
                    </div>

                    <div className="flex gap-2">
                      <button
                        onClick={() => !isExpired && closeTrade(trade.id)}
                        disabled={isExpired}
                        className={cn(
                          "flex-1 py-2.5 rounded-xl text-[10px] font-black uppercase tracking-widest transition-all flex items-center justify-center gap-1.5",
                          isExpired 
                            ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20 cursor-wait" 
                            : "bg-slate-200 dark:bg-slate-700 hover:bg-slate-300 dark:hover:bg-slate-600 text-slate-700 dark:text-slate-200"
                        )}
                      >
                        {isExpired ? (
                          <>
                            <RefreshCw size={12} className="animate-spin" />
                            <span>Auto Settling...</span>
                          </>
                        ) : (
                          'Close Early'
                        )}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="py-12 text-center border-2 border-dashed border-slate-100 dark:border-slate-800 rounded-2xl bg-slate-50/30 dark:bg-slate-900/30">
              <Activity size={32} className="mx-auto mb-3 text-slate-300 opacity-50" />
              <p className="text-xs font-black text-slate-400 uppercase tracking-widest">Waiting for market entry...</p>
            </div>
          )}
        </div>

        {/* AI Signal Section */}
        <div className="bg-white dark:bg-[#161a1e] border border-slate-200 dark:border-slate-800 p-4 sm:p-5 rounded-2xl shadow-sm">
          <div className="flex items-center gap-2 mb-4">
            <div className="w-8 h-8 bg-purple-500/10 rounded-lg flex items-center justify-center text-purple-500">
              <BrainCircuit size={16} />
            </div>
            <div>
              <h3 className="text-xs font-bold text-slate-900 dark:text-white">Market Analysis</h3>
              <p className="text-[9px] text-slate-500 font-bold uppercase tracking-widest">AI Technical Insight</p>
            </div>
          </div>

          {aiSignal ? (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-3">
                <div className="flex items-center justify-between p-3 bg-slate-50 dark:bg-slate-800/50 rounded-xl border border-slate-100 dark:border-slate-800">
                  <div className="flex items-center gap-3">
                    <div className="w-8 h-8 bg-white dark:bg-slate-900 rounded-lg flex items-center justify-center font-black text-xs shadow-sm text-slate-900 dark:text-white">
                      {aiSignal.coin[0]}
                    </div>
                    <div>
                      <p className="text-sm font-black text-slate-900 dark:text-white">{aiSignal.coin}/USDT</p>
                      <div className="flex items-center gap-1">
                        <span className={cn(
                          "text-[9px] font-black uppercase",
                          aiSignal.type === 'BUY' ? "text-green-500" : "text-red-500"
                        )}>
                          {aiSignal.type} Signal
                        </span>
                      </div>
                    </div>
                  </div>
                  <div className="text-right">
                    <p className="text-[8px] text-slate-500 font-bold uppercase mb-0.5 tracking-widest">Confidence</p>
                    <span className="text-xs font-mono font-bold text-purple-500 tabular-nums">{aiSignal.confidence}%</span>
                  </div>
                </div>

                <button
                  onClick={handleUseSignal}
                  className="w-full py-2.5 bg-purple-600 hover:bg-purple-700 text-white rounded-lg text-[10px] font-black uppercase tracking-widest transition-all shadow-lg shadow-purple-600/20"
                >
                  Use Signal
                </button>
              </div>

              <div className="p-4 bg-purple-500/5 border border-purple-500/10 rounded-xl flex items-start gap-3">
                <Lightbulb size={16} className="text-purple-500 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <p className="text-[9px] font-black text-purple-500 uppercase tracking-wider">Analysis</p>
                  <p className="text-xs text-slate-600 dark:text-slate-400 font-medium leading-normal">
                    {aiSignal.reason}
                  </p>
                </div>
              </div>
            </div>
          ) : (
            <div className="py-6 text-center">
              <div className="animate-pulse flex flex-col items-center gap-2">
                <div className="w-8 h-8 bg-slate-100 dark:bg-slate-800 rounded-lg" />
                <div className="h-2 w-24 bg-slate-100 dark:bg-slate-800 rounded-full" />
              </div>
            </div>
          )}
        </div>
      </div>
      {/* Alert Modal */}
      <AlertModal
        isOpen={alertConfig.isOpen}
        onClose={() => setAlertConfig(prev => ({ ...prev, isOpen: false }))}
        title={alertConfig.title}
        message={alertConfig.message}
        type={alertConfig.type}
      />
    </div>
  );
}
