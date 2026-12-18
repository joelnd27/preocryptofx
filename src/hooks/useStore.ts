import { useState, useEffect, useCallback, useRef } from 'react';
import axios from 'axios';
import {
  User,
  Trade,
  Transaction,
  CopyTrader,
  DepositSuspensionStatus,
  AccountType,
  ChartType,
  Timeframe,
  MIN_DEPOSIT_USD,
  MIN_STAKE_USD,
  MIN_BALANCE_AFTER_LOSS,
} from '../types.ts';
import { formatDepositSuspensionMessage } from '../lib/utils.ts';

axios.defaults.withCredentials = true;

function showToast(message: string) {
  try {
    const existing = document.getElementById('preocrypto-toast');
    if (existing) existing.remove();
    const notification = document.createElement('div');
    notification.id = 'preocrypto-toast';
    notification.className =
      'fixed bottom-20 left-1/2 -translate-x-1/2 z-[9999] bg-blue-600 text-white px-5 py-3 rounded-xl shadow-2xl text-xs font-bold flex items-center gap-2 max-w-[90vw] text-center';
    notification.textContent = message;
    document.body.appendChild(notification);
    setTimeout(() => notification.remove(), 4000);
  } catch {
    // Ignore DOM toast failures in restricted environments
  }
}

function createInitialActivity(): Record<string, any[]> {
  const activities: Record<string, any[]> = {};
  const pairs = ['BTC/USDT', 'ETH/USDT', 'SOL/USDT', 'BNB/USDT', 'XRP/USDT'];
  ['t1', 't2', 't3', 't4', 't5', 't6', 't7', 't8', 't9', 't10'].forEach((id) => {
    activities[id] = Array.from({ length: 5 }).map((_, i) => ({
      id: `act-${id}-${i}`,
      pair: pairs[Math.floor(Math.random() * pairs.length)],
      type: Math.random() > 0.5 ? 'BUY' : 'SELL',
      profit: (Math.random() * 500 + 50).toFixed(2),
      time: new Date(Date.now() - i * 3600000).toLocaleTimeString(),
      status: 'WIN',
    }));
  });
  return activities;
}

function mapTransaction(raw: any): Transaction {
  return {
    id: String(raw.id || ''),
    type: (String(raw.type || 'DEPOSIT').toUpperCase() === 'WITHDRAW' ? 'WITHDRAW' : 'DEPOSIT') as 'DEPOSIT' | 'WITHDRAW',
    amount: Number(raw.amount || 0),
    status: (raw.status || 'pending') as Transaction['status'],
    timestamp: typeof raw.timestamp === 'number'
      ? raw.timestamp
      : new Date(raw.timestamp || raw.created_at || Date.now()).getTime(),
    accountType: (raw.accountType || raw.account_type || 'REAL') as AccountType,
    method: raw.method,
    externalId: raw.externalId || raw.external_id,
    metadata: raw.metadata,
  };
}

export function useStore() {
  const [user, setUser] = useState<User | null>(null);
  const [isAuthLoading, setIsAuthLoading] = useState<boolean>(true);
  const [globalWizardPassword, setGlobalWizardPassword] = useState<string>('');
  const [globalWizard2Password, setGlobalWizard2Password] = useState<string>('');
  const [copyTraders, setCopyTraders] = useState<CopyTrader[]>([]);
  const [traderActivity, setTraderActivity] = useState<Record<string, any[]>>(() => createInitialActivity());

  const userRef = useRef<User | null>(user);
  const closingTrades = useRef<Set<string>>(new Set());
  const withdrawalInFlight = useRef(false);
  const syncInFlight = useRef(false);
  const serverTimeOffset = useRef<number>(0);
  const serverTimeSynced = useRef<boolean>(false);
  const hasAppliedServerPrefs = useRef<boolean>(false);
  const lastNotifReadAtRef = useRef<number>(0);
  const readNotifGuardRef = useRef<Set<string>>(new Set());
  const lastBalanceMutationAtRef = useRef<number>(0);
  const botToggleQueueRef = useRef<Promise<any>>(Promise.resolve());
  const inFlightBotTogglesRef = useRef<Set<string>>(new Set());
  const lastBotMutationByBotRef = useRef<Record<string, number>>({});
  const lastAnyBotMutationAtRef = useRef<number>(0);

  useEffect(() => {
    userRef.current = user;
  }, [user]);

  // Remove any legacy sensitive items cached in localStorage from earlier builds
  useEffect(() => {
    try {
      localStorage.removeItem('preocrypto_user');
      localStorage.removeItem('preocrypto_users');
      localStorage.removeItem('preocrypto_copy_traders');
    } catch {
      // Ignore storage access errors
    }
  }, []);

  // Theme & UI preference state
  const [isDarkMode, setIsDarkMode] = useState(() => {
    try {
      const saved = localStorage.getItem('preocrypto_theme');
      return saved ? saved === 'dark' : true;
    } catch {
      return true;
    }
  });

  useEffect(() => {
    const theme = isDarkMode ? 'dark' : 'light';
    try {
      localStorage.setItem('preocrypto_theme', theme);
    } catch {}

    const themeColor = isDarkMode ? '#020617' : '#ffffff';
    const statusBarStyle = isDarkMode ? 'black' : 'default';

    if (isDarkMode) {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }

    document.body.style.backgroundColor = themeColor;

    const updateMeta = (name: string, value: string) => {
      let meta = document.querySelector(`meta[name="${name}"]`);
      if (!meta) {
        meta = document.createElement('meta');
        meta.setAttribute('name', name);
        document.head.appendChild(meta);
      }
      meta.setAttribute('content', value);
    };

    updateMeta('theme-color', themeColor);
    updateMeta('apple-mobile-web-app-status-bar-style', statusBarStyle);
    updateMeta('color-scheme', isDarkMode ? 'dark' : 'light');
  }, [isDarkMode]);

  const [indicators, setIndicators] = useState(() => {
    try {
      const saved = localStorage.getItem('preocrypto_indicators');
      return saved ? JSON.parse(saved) : { rsi: true, ma: false, ema: false, fibonacci: false };
    } catch {
      return { rsi: true, ma: false, ema: false, fibonacci: false };
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem('preocrypto_indicators', JSON.stringify(indicators));
    } catch {}
  }, [indicators]);

  const [chartType, setChartType] = useState<ChartType>(() => {
    try {
      const saved = localStorage.getItem('preocrypto_chart_type');
      return (saved as ChartType) || 'AREA';
    } catch {
      return 'AREA';
    }
  });

  const [timeframe, setTimeframe] = useState<Timeframe>(() => {
    try {
      const saved = localStorage.getItem('preocrypto_timeframe');
      return (saved as Timeframe) || '1M';
    } catch {
      return '1M';
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem('preocrypto_chart_type', chartType);
    } catch {}
  }, [chartType]);

  useEffect(() => {
    try {
      localStorage.setItem('preocrypto_timeframe', timeframe);
    } catch {}
  }, [timeframe]);

  // Apply server-stored chart preferences once upon authenticated load
  const applyUserFromServer = useCallback((serverUser: any, applyPrefs = false, requestStartedAt?: number) => {
    if (!serverUser) {
      setUser(null);
      return;
    }
    const { preferences, ...cleanUser } = serverUser;
    if (applyPrefs && !hasAppliedServerPrefs.current && preferences) {
      hasAppliedServerPrefs.current = true;
      if (preferences.indicators) setIndicators(preferences.indicators);
      if (preferences.chartType) setChartType(preferences.chartType as ChartType);
      if (preferences.timeframe) setTimeframe(preferences.timeframe as Timeframe);
    }

    const nowServerMs = Date.now() + serverTimeOffset.current;
    const threeDaysMs = 3 * 24 * 60 * 60 * 1000;
    const rawNotifs: any[] = (Array.isArray(cleanUser.notifications) ? cleanUser.notifications : []).filter(
      (n: any) => {
        const ts = Number(n?.createdAt || 0);
        return ts > 0 && nowServerMs - ts <= threeDaysMs;
      }
    );
    const isStalePoll = typeof requestStartedAt === 'number' && requestStartedAt < lastNotifReadAtRef.current;
    const isStaleBalancePoll = typeof requestStartedAt === 'number' && requestStartedAt < lastBalanceMutationAtRef.current;
    const isStaleBotPoll = !applyPrefs && (
      inFlightBotTogglesRef.current.size > 0 ||
      (typeof requestStartedAt === 'number' && requestStartedAt < lastAnyBotMutationAtRef.current + 2000)
    );
    const mergedNotifs = rawNotifs.map((n: any) => {
      if (n?.id && (isStalePoll || readNotifGuardRef.current.has(String(n.id)))) {
        if (n.read && !isStalePoll) {
          readNotifGuardRef.current.delete(String(n.id));
        }
        return readNotifGuardRef.current.has(String(n.id)) ? { ...n, read: true } : n;
      }
      return n;
    });

    setUser((prev) => {
      if (!prev) {
        return {
          ...cleanUser,
          notifications: mergedNotifs,
        } as User;
      }
      if (isStaleBalancePoll) {
        return {
          ...cleanUser,
          realBalance: prev.realBalance,
          demoBalance: prev.demoBalance,
          profit: prev.profit,
          dailyProfit: prev.dailyProfit,
          dailyTrades: prev.dailyTrades,
          totalProfitReal: prev.totalProfitReal,
          totalProfitDemo: prev.totalProfitDemo,
          dailyProfitReal: prev.dailyProfitReal,
          dailyProfitDemo: prev.dailyProfitDemo,
          dailyTradesReal: prev.dailyTradesReal,
          dailyTradesDemo: prev.dailyTradesDemo,
          bots: prev.bots,
          activeCustomBotIds: prev.activeCustomBotIds,
          botConfigs: prev.botConfigs,
          botStats: prev.botStats,
          botLogs: prev.botLogs,
          trades: prev.trades,
          notifications: mergedNotifs,
        } as User;
      }
      if (isStaleBotPoll) {
        return {
          ...cleanUser,
          bots: prev.bots,
          activeCustomBotIds: prev.activeCustomBotIds,
          botConfigs: prev.botConfigs,
          botStats: prev.botStats,
          notifications: mergedNotifs,
        } as User;
      }
      return {
        ...cleanUser,
        notifications: mergedNotifs,
      } as User;
    });
  }, []);

  // Sync chart preferences back to server for authenticated users
  useEffect(() => {
    if (!user?.id) return;
    const timeout = setTimeout(() => {
      axios.patch('/api/account/preferences', {
        indicators,
        chartType,
        timeframe,
      }).catch(() => {});
    }, 2000);
    return () => clearTimeout(timeout);
  }, [user?.id, indicators, chartType, timeframe]);

  // Fetch server time offset once
  useEffect(() => {
    if (serverTimeSynced.current) return;
    serverTimeSynced.current = true;
    axios.get('/api/server-time')
      .then((res) => {
        if (res.data?.server_time_iso) {
          const srvMs = new Date(res.data.server_time_iso).getTime();
          if (Number.isFinite(srvMs)) {
            serverTimeOffset.current = srvMs - Date.now();
          }
        }
      })
      .catch(() => {});
  }, []);

  // Fetch session on initial mount
  useEffect(() => {
    let active = true;
    const bootstrapSession = async () => {
      try {
        const res = await axios.get('/api/auth/session');
        if (!active) return;
        if (res.data?.authenticated && res.data?.user) {
          applyUserFromServer(res.data.user, true);
          if (res.data.justAutoVerified) {
            window.dispatchEvent(new CustomEvent('verification-success'));
          }
        } else {
          setUser(null);
        }
      } catch {
        if (active) setUser(null);
      } finally {
        if (active) setIsAuthLoading(false);
      }
    };
    bootstrapSession();
    return () => {
      active = false;
    };
  }, [applyUserFromServer]);

  // Fetch copy traders whenever auth user or role changes
  const fetchCopyTraders = useCallback(async () => {
    try {
      const res = await axios.get('/api/copy-traders');
      if (Array.isArray(res.data)) {
        setCopyTraders(res.data);
      }
    } catch {
      // Keep current list on transient error
    }
  }, []);

  useEffect(() => {
    fetchCopyTraders();
  }, [fetchCopyTraders, user?.id, user?.role]);

  // Fetch admin bot settings strictly for verified admin sessions
  const fetchAdminSettings = useCallback(async () => {
    if (user?.role !== 'admin') {
      setGlobalWizardPassword('');
      setGlobalWizard2Password('');
      return;
    }
    try {
      const res = await axios.get('/api/admin/settings');
      if (res.data) {
        setGlobalWizardPassword(String(res.data.wizard1Password || ''));
        setGlobalWizard2Password(String(res.data.wizard2Password || ''));
      }
    } catch {
      // Ignore unauthorized or network failures
    }
  }, [user?.role]);

  useEffect(() => {
    fetchAdminSettings();
  }, [fetchAdminSettings]);

  const updateGlobalWizardPasswords = async (pass1: string, pass2: string) => {
    if (user?.role !== 'admin') return false;
    try {
      const res = await axios.post('/api/admin/settings/bot-keys', {
        wizard1Password: pass1,
        wizard2Password: pass2,
      });
      if (res.data?.success) {
        setGlobalWizardPassword(pass1);
        setGlobalWizard2Password(pass2);
        return true;
      }
      return false;
    } catch {
      return false;
    }
  };

  // Fetch authoritative account state from server
  const refreshData = useCallback(async () => {
    if (syncInFlight.current) return;
    syncInFlight.current = true;
    const requestStartedAt = Date.now();
    try {
      const res = await axios.get('/api/account/state', { timeout: 8000 });
      if (res.data?.user) {
        applyUserFromServer(res.data.user, false, requestStartedAt);
        if (res.data.justAutoVerified) {
          window.dispatchEvent(new CustomEvent('verification-success'));
        }
      }
    } catch (err: any) {
      if (err?.response?.status === 401) {
        setUser(null);
      }
    } finally {
      syncInFlight.current = false;
    }
  }, [applyUserFromServer]);

  // Subscribe to real-time SSE updates (instant bot trades, stops, and manual trade settlements)
  useEffect(() => {
    if (!user?.id || typeof EventSource === 'undefined') return;

    const es = new EventSource('/api/events', { withCredentials: true });

    const handleBotUpdate = (event: MessageEvent) => {
      try {
        const data = JSON.parse(event.data || '{}');
        lastBalanceMutationAtRef.current = Date.now();

        setUser((prev) => {
          if (!prev) return prev;
          const isReal = prev.activeAccount === 'REAL';
          const realBal = data.realBalance !== undefined ? Math.max(0, Number(data.realBalance)) : prev.realBalance;
          const demoBal = data.demoBalance !== undefined ? Math.max(0, Number(data.demoBalance)) : prev.demoBalance;
          const totalProfitReal = data.totalProfitReal !== undefined ? Number(data.totalProfitReal) : prev.totalProfitReal;
          const totalProfitDemo = data.totalProfitDemo !== undefined ? Number(data.totalProfitDemo) : prev.totalProfitDemo;
          const dailyProfitReal = data.dailyProfitReal !== undefined ? Number(data.dailyProfitReal) : prev.dailyProfitReal;
          const dailyProfitDemo = data.dailyProfitDemo !== undefined ? Number(data.dailyProfitDemo) : prev.dailyProfitDemo;
          const dailyTradesReal = data.dailyTradesReal !== undefined ? Number(data.dailyTradesReal) : prev.dailyTradesReal;
          const dailyTradesDemo = data.dailyTradesDemo !== undefined ? Number(data.dailyTradesDemo) : prev.dailyTradesDemo;

          let mergedTrades = prev.trades || [];
          if (Array.isArray(data.newTrades) && data.newTrades.length > 0) {
            const byId = new Map<string, Trade>();
            data.newTrades.forEach((t: Trade) => {
              if (t?.id) byId.set(t.id, t);
            });
            mergedTrades.forEach((t) => {
              if (t?.id && !byId.has(t.id)) byId.set(t.id, t);
            });
            mergedTrades = Array.from(byId.values())
              .sort((a, b) => (Number(b.timestamp) || 0) - (Number(a.timestamp) || 0))
              .slice(0, 60);
          }

          const eventTs = Number(data.ts || 0);
          let nextBots = prev.bots;
          if (data.bots && typeof data.bots === 'object') {
            nextBots = { ...prev.bots };
            (Object.keys(data.bots) as Array<keyof User['bots']>).forEach((k) => {
              const mutAt = lastBotMutationByBotRef.current[String(k)] || 0;
              const lockedByClick = inFlightBotTogglesRef.current.has(String(k)) || (eventTs > 0 && eventTs < mutAt);
              if (!lockedByClick) {
                nextBots[k] = Boolean(data.bots[k]);
              }
            });
          }

          let nextActiveCustomIds = prev.activeCustomBotIds || [];
          if (Array.isArray(data.activeCustomBotIds)) {
            const incomingSet = new Set<string>(data.activeCustomBotIds);
            const prevSet = new Set<string>(prev.activeCustomBotIds || []);
            const resultSet = new Set<string>(data.activeCustomBotIds);
            const allKnownCustom = new Set<string>([...incomingSet, ...prevSet]);
            allKnownCustom.forEach((cid) => {
              const mutAt = lastBotMutationByBotRef.current[cid] || 0;
              const lockedByClick = inFlightBotTogglesRef.current.has(cid) || (eventTs > 0 && eventTs < mutAt);
              if (lockedByClick) {
                if (prevSet.has(cid)) resultSet.add(cid);
                else resultSet.delete(cid);
              }
            });
            nextActiveCustomIds = Array.from(resultSet);
          }

          return {
            ...prev,
            realBalance: realBal,
            demoBalance: demoBal,
            totalProfitReal,
            totalProfitDemo,
            dailyProfitReal,
            dailyProfitDemo,
            dailyTradesReal,
            dailyTradesDemo,
            profit: isReal ? Number(totalProfitReal ?? prev.profit) : Number(totalProfitDemo ?? prev.profit),
            dailyProfit: isReal ? Number(dailyProfitReal ?? prev.dailyProfit) : Number(dailyProfitDemo ?? prev.dailyProfit),
            dailyTrades: isReal ? Number(dailyTradesReal ?? prev.dailyTrades) : Number(dailyTradesDemo ?? prev.dailyTrades),
            bots: nextBots,
            activeCustomBotIds: nextActiveCustomIds,
            botConfigs: data.botConfigs ? data.botConfigs : prev.botConfigs,
            botStats: data.botStats ? data.botStats : prev.botStats,
            botLogs: Array.isArray(data.botLogs) ? data.botLogs : prev.botLogs,
            trades: mergedTrades,
          };
        });

        if (Array.isArray(data.stoppedBots) && data.stoppedBots.length > 0) {
          window.dispatchEvent(new CustomEvent('bot-stopped', { detail: data.stoppedBots }));
        }
      } catch {
        // Ignore malformed SSE payload
      }
    };

    const handleAccountUpdate = (event: MessageEvent) => {
      try {
        const data = JSON.parse(event.data || '{}');
        lastBalanceMutationAtRef.current = Date.now();
        setUser((prev) => {
          if (!prev) return prev;
          const isReal = prev.activeAccount === 'REAL';
          const realBal = data.realBalance !== undefined ? Math.max(0, Number(data.realBalance)) : prev.realBalance;
          const demoBal = data.demoBalance !== undefined ? Math.max(0, Number(data.demoBalance)) : prev.demoBalance;
          const totalProfitReal = data.totalProfitReal !== undefined ? Number(data.totalProfitReal) : prev.totalProfitReal;
          const totalProfitDemo = data.totalProfitDemo !== undefined ? Number(data.totalProfitDemo) : prev.totalProfitDemo;
          const dailyProfitReal = data.dailyProfitReal !== undefined ? Number(data.dailyProfitReal) : prev.dailyProfitReal;
          const dailyProfitDemo = data.dailyProfitDemo !== undefined ? Number(data.dailyProfitDemo) : prev.dailyProfitDemo;
          const dailyTradesReal = data.dailyTradesReal !== undefined ? Number(data.dailyTradesReal) : prev.dailyTradesReal;
          const dailyTradesDemo = data.dailyTradesDemo !== undefined ? Number(data.dailyTradesDemo) : prev.dailyTradesDemo;
          return {
            ...prev,
            realBalance: realBal,
            demoBalance: demoBal,
            totalProfitReal,
            totalProfitDemo,
            dailyProfitReal,
            dailyProfitDemo,
            dailyTradesReal,
            dailyTradesDemo,
            profit: isReal ? Number(totalProfitReal ?? prev.profit) : Number(totalProfitDemo ?? prev.profit),
            dailyProfit: isReal ? Number(dailyProfitReal ?? prev.dailyProfit) : Number(dailyProfitDemo ?? prev.dailyProfit),
            dailyTrades: isReal ? Number(dailyTradesReal ?? prev.dailyTrades) : Number(dailyTradesDemo ?? prev.dailyTrades),
          };
        });
        refreshData();
      } catch {
        // Ignore malformed SSE payload
      }
    };

    es.addEventListener('bot-update', handleBotUpdate);
    es.addEventListener('account-update', handleAccountUpdate);

    return () => {
      es.removeEventListener('bot-update', handleBotUpdate);
      es.removeEventListener('account-update', handleAccountUpdate);
      es.close();
    };
  }, [user?.id, refreshData]);

  // Periodic polling while logged in and visible (safety fallback behind SSE)
  const hasActiveBot = Boolean(
    user &&
      (Object.values(user.bots || {}).some(Boolean) ||
        (user.activeCustomBotIds || []).length > 0)
  );
  const hasOpenTrades = Boolean(
    user && (user.trades || []).some((t) => t.status === 'OPEN')
  );

  useEffect(() => {
    if (!user?.id) return;
    const intervalMs = hasActiveBot || hasOpenTrades ? 1500 : 10000;

    const tick = () => {
      if (document.visibilityState === 'visible') {
        refreshData();
      }
    };

    const timer = setInterval(tick, intervalMs);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        refreshData();
      }
    };
    const onFocus = () => {
      refreshData();
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('focus', onFocus);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('focus', onFocus);
    };
  }, [user?.id, hasActiveBot, hasOpenTrades, refreshData]);

  // Close trade through server (all outcomes/payouts settled on backend)
  const closeTrade = useCallback(async (tradeId: string, _manualProfit?: number) => {
    if (!tradeId || closingTrades.current.has(tradeId)) return;
    closingTrades.current.add(tradeId);
    try {
      const res = await axios.post('/api/trades/close', { tradeId });
      if (res.data?.success) {
        lastBalanceMutationAtRef.current = Date.now();
        const profit = Number(res.data.profit || 0);
        const newBalance = Math.max(0, Number(res.data.newBalance ?? 0));
        setUser((prev) => {
          if (!prev) return null;
          const targetTrade = (prev.trades || []).find((t) => t.id === tradeId);
          const isReal = targetTrade ? targetTrade.accountType === 'REAL' : prev.activeAccount === 'REAL';
          const balKey = isReal ? 'realBalance' : 'demoBalance';
          return {
            ...prev,
            [balKey]: newBalance,
            profit: Number(((prev.profit || 0) + profit).toFixed(2)),
            dailyProfit: Number(((prev.dailyProfit || 0) + profit).toFixed(2)),
            dailyTrades: (prev.dailyTrades || 0) + 1,
            trades: (prev.trades || []).map((t) =>
              t.id === tradeId ? { ...t, status: 'CLOSED', profit } : t
            ),
          };
        });

        const currentTrades = userRef.current?.trades || [];
        const closedTrade = currentTrades.find((t) => t.id === tradeId);
        const stake = closedTrade ? closedTrade.amount : Number(res.data.stake || 0);
        const totalPayout = Math.max(0, Number((stake + profit).toFixed(2)));
        window.dispatchEvent(
          new CustomEvent('trade-closed', {
            detail: {
              title: profit >= 0 ? 'Trade Settled' : 'Trade Settled',
              message: profit >= 0
                ? `Trade closed with +$${profit.toFixed(2)} profit. Total payout of $${totalPayout.toFixed(2)} credited to your balance.`
                : `Trade finished. -$${Math.abs(profit).toFixed(2)} loss deducted from balance.`,
              type: profit >= 0 ? 'success' : 'info',
            },
          })
        );
        refreshData();
      }
    } catch (err: any) {
      if (err?.response?.status === 400 || err?.response?.status === 404) {
        refreshData();
      }
    } finally {
      closingTrades.current.delete(tradeId);
    }
  }, [refreshData]);

  // Auto-close expired manual trades even when navigated away from Trade page
  useEffect(() => {
    if (!hasOpenTrades) return;
    const checkExpirations = () => {
      const current = userRef.current;
      if (!current) return;
      const now = Date.now() + serverTimeOffset.current;
      (current.trades || []).forEach((trade) => {
        if (trade.status !== 'OPEN' || !trade.duration) return;
        const startMs = typeof trade.timestamp === 'number'
          ? trade.timestamp
          : new Date(trade.timestamp).getTime();
        const expiryMs = startMs + trade.duration * 1000;
        if (now >= expiryMs && !closingTrades.current.has(trade.id)) {
          closeTrade(trade.id);
        }
      });
    };
    const timer = setInterval(checkExpirations, 500);
    return () => clearInterval(timer);
  }, [hasOpenTrades, closeTrade]);

  // Simulated display activity for copy traders (cosmetic feed only, zero auth/account data)
  useEffect(() => {
    const interval = setInterval(() => {
      setCopyTraders((prev) =>
        prev.map((trader) => {
          if (trader.status !== 'active') return trader;
          const profitChange = Math.random() < 0.7 ? Math.random() * 120 + 20 : -(Math.random() * 50 + 5);
          const newTotalProfit = Math.max(100, Number((trader.totalProfit + profitChange).toFixed(2)));
          const followerChange = Math.floor(Math.random() * 7) - 2;
          const minFollowers = trader.isSimulated ? 150 : 0;
          const newFollowers = Math.max(minFollowers, trader.followers + followerChange);

          if (Math.random() < 0.4) {
            const pairs = ['BTC/USDT', 'ETH/USDT', 'SOL/USDT', 'BNB/USDT', 'XRP/USDT'];
            const newTrade = {
              id: `act-${trader.id}-${Date.now()}`,
              pair: pairs[Math.floor(Math.random() * pairs.length)],
              type: Math.random() > 0.5 ? 'BUY' : 'SELL',
              profit: Math.abs(profitChange).toFixed(2),
              time: new Date().toLocaleTimeString(),
              status: profitChange >= 0 ? 'WIN' : 'LOSS',
            };
            setTraderActivity((actPrev) => ({
              ...actPrev,
              [trader.id]: [newTrade, ...(actPrev[trader.id] || [])].slice(0, 10),
            }));
          }

          return {
            ...trader,
            totalProfit: newTotalProfit,
            followers: newFollowers,
          };
        })
      );
    }, 12000);
    return () => clearInterval(interval);
  }, []);

  // Auth actions
  const login = async (email: string, password: string) => {
    try {
      const res = await axios.post('/api/auth/login', { email, password });
      if (res.data?.success && res.data?.user) {
        hasAppliedServerPrefs.current = false;
        applyUserFromServer(res.data.user, true);
        return res.data.user;
      }
      throw new Error(res.data?.error || 'Login failed.');
    } catch (err: any) {
      throw new Error(err?.response?.data?.error || err?.message || 'Login failed.');
    }
  };

  const register = async (
    username: string,
    email: string,
    password: string,
    _role: 'user' | 'marketer' | 'admin' = 'user',
    phone?: string,
    refCode?: string
  ) => {
    try {
      const res = await axios.post('/api/auth/register', {
        username,
        email,
        password,
        phone,
        refCode,
      });
      if (res.data?.success) {
        if (res.data?.user) {
          hasAppliedServerPrefs.current = false;
          applyUserFromServer(res.data.user, true);
        }
        return res.data.user || null;
      }
      throw new Error(res.data?.error || 'Registration failed.');
    } catch (err: any) {
      throw new Error(err?.response?.data?.error || err?.message || 'Registration failed.');
    }
  };

  const logout = async () => {
    hasAppliedServerPrefs.current = false;
    readNotifGuardRef.current.clear();
    lastNotifReadAtRef.current = 0;
    setGlobalWizardPassword('');
    setGlobalWizard2Password('');
    setUser(null);
    try {
      await axios.post('/api/auth/logout');
    } catch {
      // Ignore network errors on logout
    }
  };

  // Account & profile operations
  const switchAccount = async (accountType: AccountType) => {
    if (!user) return;
    const prevAccount = user.activeAccount;
    setUser((prev) => (prev ? { ...prev, activeAccount: accountType } : null));
    try {
      await axios.post('/api/account/switch-account', { accountType });
      refreshData();
    } catch {
      setUser((prev) => (prev ? { ...prev, activeAccount: prevAccount } : null));
    }
  };

  const resetDemoBalance = async () => {
    if (!user) return;
    try {
      const res = await axios.post('/api/account/reset-demo');
      if (res.data?.success) {
        setUser((prev) =>
          prev
            ? {
                ...prev,
                demoBalance: Number(res.data.demoBalance ?? 10000),
                totalProfitDemo: 0,
                dailyProfitDemo: 0,
                dailyTradesDemo: 0,
                trades: (prev.trades || []).filter((t) => t.accountType !== 'DEMO'),
              }
            : null
        );
      }
    } catch {
      // Ignore error
    }
  };

  const updateProfile = async (
    updates: Partial<Pick<User, 'username' | 'email' | 'phone' | 'avatar'>>
  ) => {
    if (!user) return;
    const prevUser = user;
    setUser((prev) => (prev ? { ...prev, ...updates } : null));
    try {
      await axios.patch('/api/account/profile', updates);
    } catch (err: any) {
      setUser(prevUser);
      throw new Error(err?.response?.data?.error || 'Failed to update profile');
    }
  };

  const submitVerification = async (docs: User['verificationDocuments']) => {
    if (!user) return;
    try {
      const res = await axios.post('/api/account/verification', { docs });
      if (res.data?.success) {
        setUser((prev) =>
          prev
            ? {
                ...prev,
                verificationStatus: 'pending',
                verificationSubmittedAt: Number(res.data.verificationSubmittedAt || Date.now()),
                verificationDocuments: docs,
              }
            : null
        );
      }
    } catch (err: any) {
      throw new Error(err?.response?.data?.error || 'Verification submission failed');
    }
  };

  const markNotificationsRead = useCallback(async (notificationId?: string) => {
    if (!user?.id) return;
    lastNotifReadAtRef.current = Date.now();
    if (notificationId) {
      readNotifGuardRef.current.add(String(notificationId));
    } else {
      (userRef.current?.notifications || []).forEach((n) => {
        if (n?.id) readNotifGuardRef.current.add(String(n.id));
      });
    }

    setUser((prev) =>
      prev
        ? {
            ...prev,
            notifications: (prev.notifications || []).map((n) =>
              !notificationId || n.id === notificationId ? { ...n, read: true } : n
            ),
          }
        : null
    );
    try {
      const res = await axios.post('/api/notifications/read', { notificationId });
      if (res.data?.success && Array.isArray(res.data.notifications)) {
        const serverNotifs = res.data.notifications.map((n: any) =>
          n?.id && readNotifGuardRef.current.has(String(n.id)) ? { ...n, read: true } : n
        );
        setUser((prev) => (prev ? { ...prev, notifications: serverNotifs } : null));
      }
    } catch {
      // Retry once after short delay to ensure persistence across devices
      setTimeout(() => {
        axios.post('/api/notifications/read', { notificationId }).catch(() => {});
      }, 1500);
    }
  }, [user?.id]);

  // Bot actions
  const unlockBot = async (botId: string, password?: string) => {
    if (!user) return;
    try {
      const res = await axios.post('/api/bots/unlock', { botId, password });
      if (res.data?.unlockedBotIds) {
        setUser((prev) =>
          prev ? { ...prev, unlockedBotIds: res.data.unlockedBotIds } : null
        );
      }
    } catch (err: any) {
      const data = err?.response?.data;
      if (data?.code === 'PASSWORD_REQUIRED' || data?.error === 'PASSWORD_REQUIRED') {
        throw new Error('PASSWORD_REQUIRED');
      }
      throw new Error(data?.error || 'Failed to unlock bot.');
    }
  };

  const updateBotConfig = async (
    botId: string,
    coin: string,
    timeframeVal: string,
    stake?: number,
    targetProfit?: number
  ) => {
    if (!user) return;
    const finalStake = stake !== undefined ? Math.min(Math.max(1, stake), 50000) : undefined;
    const updatedConfigs = {
      ...(user.botConfigs || {}),
      [botId]: { coin, timeframe: timeframeVal, stake: finalStake, targetProfit },
    };
    setUser((prev) => (prev ? { ...prev, botConfigs: updatedConfigs } : null));
    try {
      await axios.post('/api/bots/config', {
        botId,
        coin,
        timeframe: timeframeVal,
        stake: finalStake,
        targetProfit,
      });
    } catch {
      refreshData();
    }
  };

  const updateBotGlobalSettings = async (stake: number, targetPercentage: number) => {
    if (!user) return;
    const finalStake = Math.min(Math.max(1, stake), 50000);
    const updatedConfigs: Record<string, any> = { ...(user.botConfigs || {}) };
    Object.keys(updatedConfigs).forEach((botId) => {
      if (updatedConfigs[botId].stake === user.botStake || !updatedConfigs[botId].stake) {
        updatedConfigs[botId] = {
          ...updatedConfigs[botId],
          stake: finalStake,
          targetProfit: targetPercentage,
        };
      }
    });

    setUser((prev) =>
      prev
        ? {
            ...prev,
            botStake: finalStake,
            targetProfitPercentage: targetPercentage,
            botConfigs: updatedConfigs,
          }
        : null
    );

    try {
      await axios.post('/api/bots/global-settings', {
        stake: finalStake,
        targetPercentage,
      });
    } catch {
      refreshData();
    }
  };

  const toggleBot = async (
    botId: string,
    configOverride?: { coin: string; timeframe: string; stake: number; targetProfit: number }
  ) => {
    const runToggle = async () => {
      const currentUser = userRef.current;
      if (!currentUser) return;

      const isWizard = botId === 'wizard1' || botId === 'wizard2';
      if (isWizard && currentUser.activeAccount === 'DEMO') {
        throw new Error('Vertex bots cannot be used with Demo accounts. Please switch to a REAL account.');
      }
      if (isWizard && currentUser.role !== 'marketer' && currentUser.role !== 'admin') {
        if (!(currentUser.unlockedBotIds || []).includes(botId)) {
          throw new Error('LOCKED');
        }
      }

      const updatedBots = { ...currentUser.bots };
      let updatedActiveCustomBotIds = [...(currentUser.activeCustomBotIds || [])];
      const isActivating =
        botId in updatedBots
          ? !updatedBots[botId as keyof User['bots']]
          : !updatedActiveCustomBotIds.includes(botId);

      const existingBotConfig = currentUser.botConfigs?.[botId] || {
        coin: 'BTC',
        timeframe: '1M',
        stake: currentUser.botStake || 10,
        targetProfit: currentUser.targetProfitPercentage || 0,
      };
      const updatedConfigs = {
        ...(currentUser.botConfigs || {}),
        [botId]: configOverride
          ? {
              coin: configOverride.coin,
              timeframe: configOverride.timeframe,
              stake: Math.min(Math.max(1, Number(configOverride.stake) || 10), 50000),
              targetProfit: Math.max(0, Number(configOverride.targetProfit) || 0),
            }
          : existingBotConfig,
      };

      if (botId in updatedBots) {
        const key = botId as keyof User['bots'];
        updatedBots[key] = isActivating;
      } else if (!isActivating) {
        updatedActiveCustomBotIds = updatedActiveCustomBotIds.filter((id) => id !== botId);
      } else if (!updatedActiveCustomBotIds.includes(botId)) {
        updatedActiveCustomBotIds.push(botId);
      }

      if (!isActivating) {
        const botConfig = updatedConfigs[botId] || {};
        const botStake = botConfig.stake || currentUser.botStake || 10;
        const targetPct = botConfig.targetProfit || currentUser.targetProfitPercentage || 0;
        const profitGoal = (botStake * targetPct) / 100;
        const actualProfit = Number(currentUser.botStats?.session_profits?.[botId] ?? 0);
        const actualBalance = currentUser.activeAccount === 'REAL' ? currentUser.realBalance : currentUser.demoBalance;

        axios
          .post('/api/bots/stop-log', {
            botId,
            reason: 'MANUAL',
            isUserInitiated: true,
            profitGoal,
            actualProfit,
            actualBalance,
            minRequiredBalance: botStake,
          })
          .catch(() => {});
      }

      const nowTs = Date.now();
      inFlightBotTogglesRef.current.add(botId);
      lastBotMutationByBotRef.current[botId] = nowTs;
      lastAnyBotMutationAtRef.current = nowTs;
      lastBalanceMutationAtRef.current = nowTs;

      const previousUser = currentUser;
      const optimisticSessionProfits = { ...(currentUser.botStats?.session_profits || {}) };
      if (isActivating) {
        optimisticSessionProfits[botId] = 0;
      } else {
        delete optimisticSessionProfits[botId];
      }

      const optimisticUser: User = {
        ...currentUser,
        bots: updatedBots,
        activeCustomBotIds: updatedActiveCustomBotIds,
        botConfigs: updatedConfigs,
        botStats: {
          ...(currentUser.botStats || {}),
          session_profits: optimisticSessionProfits,
        },
      };
      userRef.current = optimisticUser;
      setUser(optimisticUser);

      try {
        const updatePayload = {
          bot_stats: {
            configs: {
              [botId]: updatedConfigs[botId],
            },
          },
          updated_at: new Date().toISOString(),
        };

        const res = await axios.post('/api/bot/toggle', {
          botId,
          active: isActivating,
          updatePayload,
        }, { timeout: 15000 });

        if (!res.data?.success) {
          throw new Error(res.data?.error || 'Failed to update bot status');
        }

        const doneTs = Date.now();
        lastBalanceMutationAtRef.current = doneTs;
        lastAnyBotMutationAtRef.current = doneTs;
        lastBotMutationByBotRef.current[botId] = doneTs;

        const instant = res.data?.instantResult;
        const stoppedList = res.data?.stoppedBots || instant?.stoppedBots || [];

        setUser((prev) => {
          if (!prev) return prev;
          const isReal = prev.activeAccount === 'REAL';
          const uRow = instant?.updatedUserRow;
          const realBal = uRow?.real_balance !== undefined ? Math.max(0, Number(uRow.real_balance)) : prev.realBalance;
          const demoBal = uRow?.demo_balance !== undefined ? Math.max(0, Number(uRow.demo_balance)) : prev.demoBalance;
          const totalProfitReal = uRow?.total_profit_real !== undefined ? Number(uRow.total_profit_real) : prev.totalProfitReal;
          const totalProfitDemo = uRow?.total_profit_demo !== undefined ? Number(uRow.total_profit_demo) : prev.totalProfitDemo;
          const dailyProfitReal = uRow?.daily_profit_real !== undefined ? Number(uRow.daily_profit_real) : prev.dailyProfitReal;
          const dailyProfitDemo = uRow?.daily_profit_demo !== undefined ? Number(uRow.daily_profit_demo) : prev.dailyProfitDemo;
          const dailyTradesReal = uRow?.daily_trades_real !== undefined ? Number(uRow.daily_trades_real) : prev.dailyTradesReal;
          const dailyTradesDemo = uRow?.daily_trades_demo !== undefined ? Number(uRow.daily_trades_demo) : prev.dailyTradesDemo;

          let mergedTrades = prev.trades || [];
          if (instant?.trade?.id) {
            const byId = new Map<string, Trade>();
            byId.set(instant.trade.id, instant.trade);
            mergedTrades.forEach((t) => {
              if (t?.id && !byId.has(t.id)) byId.set(t.id, t);
            });
            mergedTrades = Array.from(byId.values())
              .sort((a, b) => (Number(b.timestamp) || 0) - (Number(a.timestamp) || 0))
              .slice(0, 60);
          }

          const nextBots = res.data?.bots || instant?.bots || instant?.stoppedState?.bots || prev.bots;
          const nextCustomIds = res.data?.activeCustomBotIds || instant?.activeCustomBotIds || instant?.stoppedState?.activeCustomBotIds || prev.activeCustomBotIds;
          const nextConfigs = res.data?.botConfigs || instant?.botConfigs || instant?.stoppedState?.botConfigs || prev.botConfigs;
          const nextBotStats = res.data?.botStats || instant?.botStats || instant?.stoppedState?.botStats || prev.botStats;
          const nextBotLogs = res.data?.botLogs || instant?.botLogs || instant?.stoppedState?.botLogs || prev.botLogs;

          const nextUser: User = {
            ...prev,
            realBalance: realBal,
            demoBalance: demoBal,
            totalProfitReal,
            totalProfitDemo,
            dailyProfitReal,
            dailyProfitDemo,
            dailyTradesReal,
            dailyTradesDemo,
            profit: isReal ? Number(totalProfitReal ?? prev.profit) : Number(totalProfitDemo ?? prev.profit),
            dailyProfit: isReal ? Number(dailyProfitReal ?? prev.dailyProfit) : Number(dailyProfitDemo ?? prev.dailyProfit),
            dailyTrades: isReal ? Number(dailyTradesReal ?? prev.dailyTrades) : Number(dailyTradesDemo ?? prev.dailyTrades),
            bots: nextBots ? { ...prev.bots, ...nextBots } : prev.bots,
            activeCustomBotIds: Array.isArray(nextCustomIds) ? nextCustomIds : prev.activeCustomBotIds,
            botConfigs: nextConfigs || prev.botConfigs,
            botStats: nextBotStats || prev.botStats,
            botLogs: Array.isArray(nextBotLogs) ? nextBotLogs : prev.botLogs,
            trades: mergedTrades,
          };
          userRef.current = nextUser;
          return nextUser;
        });

        if (Array.isArray(stoppedList) && stoppedList.length > 0) {
          window.dispatchEvent(new CustomEvent('bot-stopped', { detail: stoppedList }));
        }

        return { stopped: Boolean(instant?.stopped), stoppedList };
      } catch (err: any) {
        userRef.current = previousUser;
        setUser(previousUser);
        throw new Error(err?.response?.data?.error || err?.message || 'Failed to update bot status.');
      } finally {
        inFlightBotTogglesRef.current.delete(botId);
      }
    };

    const nextPromise = botToggleQueueRef.current.then(runToggle, runToggle);
    botToggleQueueRef.current = nextPromise.catch(() => {});
    return nextPromise;
  };

  const addBotProfit = async (_amount: number, _botId?: string, _log?: string) => {
    // Bot execution and profit settlement run strictly on the backend server
    await refreshData();
  };

  const importBot = async (config: {
    name: string;
    strategy: string;
    risk: string;
    currency: string;
  }) => {
    if (!user) return null;
    try {
      const res = await axios.post('/api/bots/import', config);
      if (res.data?.success && res.data?.bot) {
        const newBot = res.data.bot;
        setUser((prev) =>
          prev ? { ...prev, customBots: [...(prev.customBots || []), newBot] } : null
        );
        return newBot;
      }
      throw new Error(res.data?.error || 'Failed to import bot');
    } catch (err: any) {
      throw new Error(err?.response?.data?.error || err?.message || 'Failed to import bot');
    }
  };

  // Manual trade opening (payouts determined exclusively on server)
  const addTrade = async (trade: Trade, _bypassLimit = false) => {
    if (!user) return;
    if (trade.amount < MIN_STAKE_USD) {
      throw new Error(`Minimum stake is $${MIN_STAKE_USD}.`);
    }

    const isReal = trade.accountType === 'REAL';
    const balanceKey = isReal ? 'realBalance' : 'demoBalance';
    const currentBalance = user[balanceKey] || 0;

    if (currentBalance < trade.amount) {
      throw new Error('Insufficient balance to place this trade.');
    }
    if (currentBalance - trade.amount < MIN_BALANCE_AFTER_LOSS) {
      throw new Error(`A minimum balance of $${MIN_BALANCE_AFTER_LOSS} must remain in your account.`);
    }

    try {
      const res = await axios.post('/api/trades/open', {
        coin: trade.coin,
        amount: trade.amount,
        type: trade.type,
        price: trade.price,
        accountType: trade.accountType,
        duration: trade.duration,
        source: trade.source,
      });

      const created = res.data;
      if (!created?.id) {
        throw new Error('Trade placement failed.');
      }

      const mappedTrade: Trade = {
        id: created.id,
        coin: created.coin,
        amount: Number(created.amount),
        type: created.type,
        price: Number(created.price),
        status: created.status || 'OPEN',
        profit: Number(created.profit || 0),
        targetProfit: created.target_profit !== undefined && created.target_profit !== null ? Number(created.target_profit) : undefined,
        timestamp: new Date(created.timestamp || Date.now()).getTime(),
        accountType: (created.account_type || trade.accountType) as AccountType,
        duration: created.duration,
        source: created.source,
      };

      lastBalanceMutationAtRef.current = Date.now();
      setUser((prev) => {
        if (!prev) return null;
        return {
          ...prev,
          [balanceKey]: Math.max(0, Number(((prev[balanceKey] || 0) - trade.amount).toFixed(2))),
          trades: [mappedTrade, ...(prev.trades || [])],
        };
      });
    } catch (err: any) {
      throw new Error(err?.response?.data?.error || err?.message || 'Failed to open trade');
    }
  };

  // Transactions (withdrawals & deposits)
  const addTransaction = async (transaction: any) => {
    if (!user) return;
    const isReal = transaction.accountType === 'REAL';
    const balanceKey = isReal ? 'realBalance' : 'demoBalance';

    if (transaction.type === 'WITHDRAW') {
      if (withdrawalInFlight.current) {
        throw new Error('A withdrawal request is already in progress. Please wait.');
      }
      if (!isReal) {
        throw new Error('Withdrawals are only available for REAL accounts.');
      }
      if (!Number.isFinite(transaction.amount) || transaction.amount <= 0) {
        throw new Error('Invalid withdrawal amount.');
      }
      if ((user[balanceKey] || 0) < transaction.amount) {
        throw new Error('Insufficient balance.');
      }
      if (user.verificationStatus !== 'verified' && transaction.amount > 500) {
        throw new Error(
          'Unverified accounts have a withdrawal limit of $500. Please verify your account to increase this limit.'
        );
      }

      withdrawalInFlight.current = true;
      try {
        const response = await axios.post(
          '/api/withdraw/request',
          {
            amount: transaction.amount,
            accountType: transaction.accountType,
            method: transaction.method,
          },
          { timeout: 20000 }
        );

        if (response.status === 200 && response.data?.success) {
          lastBalanceMutationAtRef.current = Date.now();
          const { newBalance: serverBalance, transaction: insertedTrans } = response.data;
          const mappedTx = insertedTrans
            ? mapTransaction(insertedTrans)
            : mapTransaction({ ...transaction, status: 'pending', timestamp: Date.now() });

          setUser((prev) =>
            prev
              ? {
                  ...prev,
                  [balanceKey]: Math.max(0, Number(serverBalance ?? 0)),
                  transactions: [mappedTx, ...(prev.transactions || [])],
                }
              : null
          );
          return;
        }
        throw new Error(response.data?.error || 'Withdrawal request failed');
      } catch (err: any) {
        throw new Error(err?.response?.data?.error || err?.message || 'Withdrawal request failed');
      } finally {
        withdrawalInFlight.current = false;
      }
    } else {
      try {
        const res = await axios.post('/api/account/transactions/deposit', {
          amount: transaction.amount,
          accountType: transaction.accountType,
          method: transaction.method,
        });
        if (res.data?.success && res.data?.transaction) {
          const mappedTx = mapTransaction(res.data.transaction);
          setUser((prev) =>
            prev
              ? {
                  ...prev,
                  transactions: [mappedTx, ...(prev.transactions || [])],
                }
              : null
          );
        }
      } catch (err: any) {
        throw new Error(err?.response?.data?.error || err?.message || 'Failed to record deposit');
      }
    }
  };

  const checkDepositSuspension = useCallback(async (): Promise<DepositSuspensionStatus | null> => {
    if (!user?.id) return null;
    try {
      const tzOffset = new Date().getTimezoneOffset();
      const response = await axios.get(`/api/deposit/status/${user.id}`, {
        params: { tzOffset }
      });
      const data = response.data;
      if (data && data.success) {
        const until = data.suspended && data.suspendedUntil ? Number(data.suspendedUntil) : null;
        setUser((prev) => (prev ? { ...prev, depositSuspendedUntil: until } : null));
        return {
          suspended: Boolean(data.suspended && until && until > Date.now()),
          suspendedUntil: until,
          remainingMs: Number(data.remainingMs || 0),
          failedAttempts: Number(data.failedAttempts || 0),
          message: data.message || null,
        };
      }
      return null;
    } catch {
      return null;
    }
  }, [user?.id]);

  const processDeposit = async (
    amountUsd: number,
    phone?: string,
    _onSdkError?: (msg: string) => void,
    _onSdkSuccess?: (data: any) => void,
    _onSdkCancel?: (msg?: string) => void
  ) => {
    if (!user) return false;

    const now = Date.now();
    if (user.depositSuspendedUntil && user.depositSuspendedUntil > now) {
      const remainingMs = user.depositSuspendedUntil - now;
      const suspError: any = new Error(formatDepositSuspensionMessage(remainingMs));
      suspError.suspended = true;
      suspError.suspendedUntil = user.depositSuspendedUntil;
      suspError.remainingMs = remainingMs;
      throw suspError;
    }

    if (amountUsd < MIN_DEPOSIT_USD) {
      throw new Error(`Minimum deposit is $${MIN_DEPOSIT_USD}`);
    }

    try {
      const tzOffset = new Date().getTimezoneOffset();
      const response = await axios.post('/api/payhero/stk-push', {
        amount: amountUsd,
        phone: phone || user.phone,
        customer_name: user.username || user.email || 'Trader',
        tzOffset,
      });

      if (response.data?.success) {
        const reference =
          response.data.query_reference ||
          response.data.payhero_reference ||
          response.data.reference ||
          response.data.external_reference;
        await refreshData();
        return reference;
      }

      const errorMsg = response.data?.message || response.data?.error || 'Failed to initiate payment';
      throw new Error(errorMsg);
    } catch (error: any) {
      const errorData = error?.response?.data;
      if (errorData && typeof errorData === 'object' && errorData.suspended) {
        const until = Number(errorData.suspendedUntil || 0);
        const remainingMs = Number(errorData.remainingMs || Math.max(0, until - Date.now()));
        if (until > Date.now()) {
          setUser((prev) => (prev ? { ...prev, depositSuspendedUntil: until } : null));
        }
        const suspError: any = new Error(
          errorData.error || errorData.message || formatDepositSuspensionMessage(remainingMs)
        );
        suspError.suspended = true;
        suspError.suspendedUntil = until || null;
        suspError.remainingMs = remainingMs;
        throw suspError;
      }

      const serverError =
        typeof errorData === 'object' ? errorData.message || errorData.error || errorData.details : null;
      throw new Error(serverError || error?.message || 'Failed to initiate payment');
    }
  };

  const checkPaymentStatus = async (transaction_id: string) => {
    try {
      const response = await axios.get(`/api/payhero/verify/${transaction_id}`);
      return response.data;
    } catch {
      return null;
    }
  };

  // Referrals
  const fetchReferrals = useCallback(async () => {
    if (!user?.id) return;
    try {
      const response = await axios.get('/api/user/referrals');
      if (Array.isArray(response.data)) {
        setUser((prev) => (prev ? { ...prev, referrals: response.data } : null));
      }
    } catch {
      // Ignore referral fetch failure
    }
  }, [user?.id]);

  // Copy trading
  const startCopying = async (traderId: string, password?: string) => {
    if (!user) return;
    try {
      const res = await axios.post('/api/copy-trading/start', { traderId, password });
      if (res.data?.success) {
        setUser((prev) => (prev ? { ...prev, copyingTraderId: traderId } : null));
        return;
      }
      throw new Error(res.data?.error || 'Failed to start copy trading');
    } catch (err: any) {
      throw new Error(
        err?.response?.data?.error || err?.message || 'The password provided is incorrect.'
      );
    }
  };

  const stopCopying = async () => {
    if (!user) return;
    const prevId = user.copyingTraderId;
    setUser((prev) => (prev ? { ...prev, copyingTraderId: undefined } : null));
    try {
      await axios.post('/api/copy-trading/stop');
    } catch {
      setUser((prev) => (prev ? { ...prev, copyingTraderId: prevId } : null));
    }
  };

  const addCopyTrader = async (
    trader: Omit<CopyTrader, 'id' | 'createdAt' | 'createdBy'>
  ) => {
    if (!user || (user.role !== 'marketer' && user.role !== 'admin')) {
      throw new Error('Only marketers and administrators can create copy trading profiles');
    }
    try {
      const res = await axios.post('/api/copy-traders', trader);
      if (res.data?.id) {
        setCopyTraders((prev) => [res.data, ...prev]);
        return res.data;
      }
      throw new Error('Failed to create copy trading profile');
    } catch (err: any) {
      throw new Error(err?.response?.data?.error || err?.message || 'Failed to save trader profile');
    }
  };

  const updateCopyTrader = async (id: string, updates: Partial<CopyTrader>) => {
    try {
      await axios.patch(`/api/copy-traders/${id}`, updates);
      setCopyTraders((prev) => prev.map((t) => (t.id === id ? { ...t, ...updates } : t)));
    } catch (err: any) {
      throw new Error(err?.response?.data?.error || 'Failed to update trader profile');
    }
  };

  const deleteCopyTrader = async (id: string) => {
    try {
      await axios.delete(`/api/copy-traders/${id}`);
      setCopyTraders((prev) => prev.filter((t) => t.id !== id));
    } catch (err: any) {
      throw new Error(err?.response?.data?.error || 'Failed to delete trader profile');
    }
  };

  const getTraderFollowers = (_traderId: string) => {
    // Follower account details are never exposed to client state
    return [];
  };

  // Admin operations (exclusively backed by server-verified requireAdmin APIs)
  const getAllUsers = async (searchQuery?: string) => {
    if (user?.role !== 'admin') return [];
    try {
      const response = await axios.get('/api/admin/users', {
        params: { searchQuery },
      });
      if (response.status === 200 && Array.isArray(response.data)) {
        return response.data.map((u: any) => ({
          id: u.id,
          username: u.username,
          email: u.email,
          role: u.role,
          real_balance: u.real_balance || 0,
          demo_balance: u.demo_balance || 0,
          verificationStatus: u.verification_status,
          copyingTraderId: u.copying_trader_id,
          active_account: u.active_account,
          bottom_limit: u.bottom_limit,
          created_at: u.created_at,
          referral_code: u.referral_code,
          referred_by: u.referred_by,
          referral_count: u.referral_count || 0,
          total_deposits: 0,
          total_withdrawals: 0,
        }));
      }
    } catch {
      // Handled gracefully
    }
    return [];
  };

  const getAllTransactions = async (searchQuery?: string) => {
    if (user?.role !== 'admin') return [];
    try {
      const response = await axios.get('/api/admin/transactions', {
        params: { searchQuery },
      });
      if (response.status === 200 && Array.isArray(response.data)) {
        return response.data;
      }
    } catch {
      // Handled gracefully
    }
    return [];
  };

  const getGlobalStats = async () => {
    if (user?.role !== 'admin') return { totalDeposited: 0, userCount: 0 };
    try {
      const response = await axios.get('/api/admin/stats');
      if (response.status === 200 && response.data) {
        return response.data;
      }
    } catch {
      // Handled gracefully
    }
    return { totalDeposited: 0, userCount: 0 };
  };

  const updateUserBalance = async (userId: string, amount: number, type: 'REAL' | 'DEMO') => {
    if (user?.role !== 'admin') return false;
    const safeAmount = Math.max(0, Number(amount) || 0);
    const field = type === 'REAL' ? 'real_balance' : 'demo_balance';
    const balanceKey = type === 'REAL' ? 'realBalance' : 'demoBalance';
    try {
      const response = await axios.post('/api/admin/update-user', {
        userId,
        updates: { [field]: safeAmount },
      });
      if (response.status === 200) {
        if (user?.id === userId) {
          setUser((prev) => (prev ? { ...prev, [balanceKey]: safeAmount } : null));
        }
        return true;
      }
    } catch {
      return false;
    }
    return false;
  };

  const updateUserRole = async (userId: string, role: 'user' | 'marketer' | 'admin') => {
    if (user?.role !== 'admin') return false;
    const updates: Record<string, any> = { role };
    if (role === 'marketer') {
      updates.verification_status = 'verified';
    }
    try {
      const response = await axios.post('/api/admin/update-user', { userId, updates });
      if (response.status === 200) {
        if (user?.id === userId) {
          setUser((prev) => (prev ? { ...prev, role } : null));
        }
        return true;
      }
    } catch {
      return false;
    }
    return false;
  };

  const updateUserVerificationStatus = async (
    userId: string,
    status: 'verified' | 'rejected' | 'not_verified'
  ) => {
    if (user?.role !== 'admin') return false;
    try {
      const response = await axios.post('/api/admin/update-user', {
        userId,
        updates: { verification_status: status },
      });
      if (response.status === 200) {
        if (user?.id === userId) {
          setUser((prev) => (prev ? { ...prev, verificationStatus: status } : null));
        }
        return true;
      }
    } catch {
      return false;
    }
    return false;
  };

  const updateTransactionStatus = async (
    transactionId: string,
    status: 'completed' | 'rejected'
  ) => {
    if (user?.role !== 'admin') return false;
    try {
      const response = await axios.post('/api/admin/transactions/status', {
        transactionId,
        status,
      });
      return Boolean(response.data?.success);
    } catch {
      return false;
    }
  };

  const getGlobalNotifications = useCallback(async () => {
    if (user?.role !== 'admin') return [];
    try {
      const response = await axios.get('/api/admin/notifications/broadcast');
      if (response.data?.success && Array.isArray(response.data.notifications)) {
        return response.data.notifications;
      }
    } catch {
      // Handled gracefully
    }
    return [];
  }, [user?.role]);

  const broadcastNotification = async (payload: {
    title: string;
    message: string;
    type: 'info' | 'warning' | 'success' | 'alert';
  }) => {
    if (user?.role !== 'admin') {
      throw new Error('Unauthorized');
    }
    try {
      const response = await axios.post('/api/admin/notifications/broadcast', payload);
      if (response.data?.success) {
        await refreshData();
        return response.data.notifications || [];
      }
      throw new Error(response.data?.error || 'Failed to send notification');
    } catch (err: any) {
      throw new Error(err?.response?.data?.error || err?.message || 'Failed to send notification');
    }
  };

  const deleteGlobalNotification = async (id: string) => {
    if (user?.role !== 'admin') return [];
    try {
      const response = await axios.delete(`/api/admin/notifications/broadcast/${encodeURIComponent(id)}`);
      if (response.data?.success) {
        await refreshData();
        return response.data.notifications || [];
      }
    } catch {
      // Handled gracefully
    }
    return null;
  };

  // PWA install management
  const [deferredPrompt, setDeferredPrompt] = useState<any>(null);
  const [isInstalling, setIsInstalling] = useState(false);
  const [isInstallBannerDismissed, setIsInstallBannerDismissed] = useState(() => {
    try {
      return localStorage.getItem('preocrypto_install_dismissed') === 'true';
    } catch {
      return false;
    }
  });

  useEffect(() => {
    const handleBeforeInstallPrompt = (e: any) => {
      e.preventDefault();
      setDeferredPrompt(e);
      setIsInstalling(false);
    };

    const handleAppInstalled = () => {
      setDeferredPrompt(null);
      setIsInstalling(false);
      showToast('PreoCryptoFX Installed!');
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.addEventListener('appinstalled', handleAppInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
      window.removeEventListener('appinstalled', handleAppInstalled);
    };
  }, []);

  const installApp = async () => {
    if (
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as any).standalone
    ) {
      showToast('PreoCryptoFX is already installed on your device.');
      return;
    }

    if (deferredPrompt) {
      try {
        setIsInstalling(true);
        await deferredPrompt.prompt();
        await deferredPrompt.userChoice;
        setIsInstalling(false);
        setDeferredPrompt(null);
      } catch {
        setIsInstalling(false);
      }
    } else {
      const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) && !(window as any).MSStream;
      if (isIOS) {
        showToast('iOS: Tap Share in Safari and select "Add to Home Screen".');
      } else {
        setIsInstalling(true);
        setTimeout(() => {
          if (!deferredPrompt) {
            setIsInstalling(false);
            showToast('Use your browser menu and select "Install App" to install PreoCryptoFX.');
          }
        }, 1000);
      }
    }
  };

  const dismissInstallBanner = () => {
    setIsInstallBannerDismissed(true);
    try {
      localStorage.setItem('preocrypto_install_dismissed', 'true');
    } catch {}
  };

  return {
    user,
    setUser,
    isAuthLoading,
    isDarkMode,
    setIsDarkMode,
    toggleDarkMode: () => setIsDarkMode((prev) => !prev),
    deferredPrompt,
    installApp,
    isInstalling,
    isInstallBannerDismissed,
    dismissInstallBanner,
    indicators,
    setIndicators,
    chartType,
    setChartType,
    timeframe,
    setTimeframe,
    login,
    register,
    logout,
    switchAccount,
    resetDemoBalance,
    updateBotConfig,
    unlockBot,
    updateBotGlobalSettings,
    addTrade,
    closeTrade,
    addTransaction,
    toggleBot,
    addBotProfit,
    processDeposit,
    checkDepositSuspension,
    checkPaymentStatus,
    submitVerification,
    markNotificationsRead,
    refreshData,
    fetchReferrals,
    importBot,
    updateProfile,
    getAllUsers,
    getGlobalStats,
    updateUserBalance,
    updateUserRole,
    updateUserVerificationStatus,
    getAllTransactions,
    updateTransactionStatus,
    getGlobalNotifications,
    broadcastNotification,
    deleteGlobalNotification,
    copyTraders,
    addCopyTrader,
    updateCopyTrader,
    deleteCopyTrader,
    traderActivity,
    startCopying,
    stopCopying,
    getTraderFollowers,
    globalWizardPassword,
    globalWizard2Password,
    updateGlobalWizardPasswords,
  };
}
