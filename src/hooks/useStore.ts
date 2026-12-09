import { useState, useEffect, useCallback, useRef } from 'react';
import axios from 'axios';
import { 
  User, 
  Trade, 
  Transaction, 
  CopyTrader,
  DepositSuspensionStatus,
  INITIAL_DEMO_BALANCE, 
  INITIAL_REAL_BALANCE, 
  AccountType, 
  ChartType,
  Timeframe,
  CRYPTO_LIST, 
  MIN_DEPOSIT_USD,
  MIN_STAKE_USD,
  MIN_BALANCE_AFTER_LOSS,
  MIN_BOT_STOP_BALANCE,
  MIN_MANUAL_STOP_BALANCE
} from '../types.ts';
import { supabase, isSupabaseConfigured } from '../lib/supabase.ts';
import { getMarketerDeposit, formatDepositSuspensionMessage } from '../lib/utils.ts';

const ADMIN_EMAILS = ['wren20688@gmail.com', 'josphatndungu1022@gmail.com', 'josphatndungu122@gmail.com'];
const ADMIN_IDS = ['304020c9-3695-4f8f-85fe-9ee12eda8152'];

const DEFAULT_TRADERS: CopyTrader[] = [
  { id: 't1', name: 'Alpha Whale', avatar: '🐳', winRate: 94.2, totalProfit: 4987.90, followers: 1432, minInvestment: 50, status: 'active', isSimulated: true, createdBy: 'admin', createdAt: Date.now() - (86400000 * 2.4), password: 'copy123', description: 'Institutional grade high-frequency trading.' },
  { id: 't2', name: 'Bull Run Pro', avatar: '🐂', winRate: 88.7, totalProfit: 2450.60, followers: 1051, minInvestment: 25, status: 'active', isSimulated: true, createdBy: 'admin', createdAt: Date.now() - (86400000 * 1.8), password: 'bull456', description: 'Momentum based trend following strategy.' },
  { id: 't3', name: 'Crypto Sensei', avatar: '🥷', winRate: 91.5, totalProfit: 3017.75, followers: 2302, minInvestment: 100, status: 'active', isSimulated: true, createdBy: 'admin', createdAt: Date.now() - (86400000 * 4.2), password: 'sensei', description: 'Advanced technical analysis and sentiment tracking.' },
  { id: 't4', name: 'Ether Knight', avatar: '⚔️', winRate: 86.4, totalProfit: 1000.20, followers: 801, minInvestment: 10, status: 'active', isSimulated: true, createdBy: 'admin', createdAt: Date.now() - (86400000 * 0.9), password: 'knight', description: 'Specialized in Ethereum ecosystem and DeFi.' },
  { id: 't5', name: 'Binance Bot', avatar: '🤖', winRate: 95.8, totalProfit: 4120.33, followers: 5353, minInvestment: 200, status: 'active', isSimulated: true, createdBy: 'admin', createdAt: Date.now() - (86400000 * 5.1), password: 'binance', description: 'Automated scalping across multiple pairs.' },
  { id: 't6', name: 'Moon Walker', avatar: '🧑‍🚀', winRate: 82.1, totalProfit: 3017.70, followers: 410, minInvestment: 5, status: 'active', isSimulated: true, createdBy: 'admin', createdAt: Date.now() - (86400000 * 6.5), password: 'moon', description: 'Low risk growth for long term holders.' },
  { id: 't7', name: 'Solana Shark', avatar: '🦈', winRate: 93.4, totalProfit: 4630.12, followers: 1800, minInvestment: 50, status: 'active', isSimulated: true, createdBy: 'admin', createdAt: Date.now() - (86400000 * 1.2), password: 'shark', description: 'High performance trading on the Solana network.' },
  { id: 't8', name: 'Scalp Master', avatar: '✂️', winRate: 89.9, totalProfit: 3540.60, followers: 920, minInvestment: 15, status: 'active', isSimulated: true, createdBy: 'admin', createdAt: Date.now() - (86400000 * 3.1), password: 'scalp', description: 'Quick trades with tight stop losses.' },
  { id: 't9', name: 'DeFi Degen', avatar: '🦁', winRate: 78.5, totalProfit: 4250.00, followers: 3500, minInvestment: 500, status: 'active', isSimulated: true, createdBy: 'admin', createdAt: Date.now() - (86400000 * 7.8), password: 'degen', description: 'High risk, high reward yield farming and trading.' },
  { id: 't10', name: 'Stable Earner', avatar: '📈', winRate: 97.2, totalProfit: 2100.55, followers: 750, minInvestment: 100, status: 'active', isSimulated: true, createdBy: 'admin', createdAt: Date.now() - (86400000 * 0.4), password: 'stable', description: 'Consistent returns using market neutral strategies.' },
];

export function useStore() {
  const [user, setUser] = useState<User | null>(() => {
    const saved = localStorage.getItem('preocrypto_user');
    try {
      if (!saved) return null;
      const parsed = JSON.parse(saved);
      if (parsed && parsed.trades) {
        // No longer forcing CLOSED on load to allow reconciliation
      }
      return parsed;
    } catch {
      return null;
    }
  });
  const [globalWizardPassword, setGlobalWizardPassword] = useState('Wiz1@Alpha7');
  const [globalWizard2Password, setGlobalWizard2Password] = useState('Wiz2#Beta9');

  const fetchGlobalSettings = async () => {
    if (!isSupabaseConfigured()) return;
    try {
      const { data } = await supabase
        .from('platform_settings')
        .select('config')
        .eq('id', 'global')
        .maybeSingle();
      
      if (data?.config) {
        const config = data.config;
        if (config.wizard1_password) setGlobalWizardPassword(config.wizard1_password);
        if (config.wizard2_password) setGlobalWizard2Password(config.wizard2_password);
      }
    } catch (err) {
      console.error('Error fetching global settings:', err);
    }
  };

  useEffect(() => {
    fetchGlobalSettings();
  }, [user?.id]);

  const updateGlobalWizardPasswords = async (pass1: string, pass2: string) => {
    if (!isSupabaseConfigured() || user?.role !== 'admin') return false;
    try {
      await supabase
        .from('platform_settings')
        .upsert({
          id: 'global',
          config: {
            wizard1_password: pass1,
            wizard2_password: pass2
          },
          updated_at: new Date().toISOString()
        });

      setGlobalWizardPassword(pass1);
      setGlobalWizard2Password(pass2);
      return true;
    } catch (err) {
      console.error('Error updating global vertex passwords:', err);
      return false;
    }
  };

  const userRef = useRef<User | null>(user);
  const isInternalUpdate = useRef(false);
  const closingTrades = useRef<Set<string>>(new Set());
  const withdrawalInFlight = useRef(false);
  const serverTimeOffset = useRef<number>(0);
  const serverTimeSynced = useRef<boolean>(false);
  const lastTradersFetch = useRef<number>(0);
  
  useEffect(() => {
    userRef.current = user;
    // Security: Any user state change resetting the internal update flag
    // so that the next change must set it again to be considered authorized.
    if (isInternalUpdate.current) {
        // Reset flag after one event loop cycle (enough for the state update to settle)
        setTimeout(() => { isInternalUpdate.current = false; }, 0);
    }
  }, [user]);

  const [users, setUsers] = useState<User[]>(() => {
    const saved = localStorage.getItem('preocrypto_users');
    try {
      if (saved) return JSON.parse(saved);
    } catch {}
    return [];
  });

  const [copyTraders, setCopyTraders] = useState<CopyTrader[]>(() => {
    const saved = localStorage.getItem('preocrypto_copy_traders');
    try {
      if (saved) {
        const parsed = JSON.parse(saved) as CopyTrader[];
        return parsed.map(t => {
          const matched = DEFAULT_TRADERS.find(init => init.id === t.id);
          if (matched && !t.avatar) {
            return { ...t, avatar: matched.avatar };
          }
          return t;
        });
      }
    } catch {}
    
    return DEFAULT_TRADERS;
  });

  const [traderActivity, setTraderActivity] = useState<Record<string, any[]>>(() => {
    const activities: Record<string, any[]> = {};
    const pairs = ['BTC/USDT', 'ETH/USDT', 'SOL/USDT', 'BNB/USDT', 'XRP/USDT'];
    
    // Generate some fake recent activity for each trader
    ['t1', 't2', 't3', 't4', 't5', 't6', 't7', 't8', 't9', 't10'].forEach(id => {
      activities[id] = Array.from({ length: 5 }).map((_, i) => ({
        id: `act-${id}-${i}`,
        pair: pairs[Math.floor(Math.random() * pairs.length)],
        type: Math.random() > 0.5 ? 'BUY' : 'SELL',
        profit: (Math.random() * 500 + 50).toFixed(2),
        time: new Date(Date.now() - i * 3600000).toLocaleTimeString(),
        status: 'WIN'
      }));
    });
    return activities;
  });

  // Automatic Verification Logic (5-10 mins)
  useEffect(() => {
    if (!user || user.verificationStatus !== 'pending' || !user.verificationSubmittedAt) return;

    const checkVerification = async () => {
      const now = Date.now();
      const ageInMs = now - user.verificationSubmittedAt!;
      const fiveMinutesInMs = 5 * 60 * 1000;
      const tenMinutesInMs = 10 * 60 * 1000;
      const thirtyMinutesInMs = 30 * 60 * 1000;

      // Deterministic threshold between 5-10 mins per user
      const seed = parseInt(user.id.slice(0, 8), 36) || 0;
      const randomThreshold = fiveMinutesInMs + ((seed % 1000) / 1000 * (tenMinutesInMs - fiveMinutesInMs));

      if (ageInMs >= randomThreshold && user.verificationStatus === 'pending') {
        console.log(`[Auto-Verify] Verifying account ${user.id}... (Age: ${Math.round(ageInMs/60000)} mins, Threshold: ${Math.round(randomThreshold/60000)} mins)`);
        
        if (isSupabaseConfigured()) {
          const { error } = await supabase.from('users').update({ verification_status: 'verified' }).eq('id', user.id);
          if (error) {
            console.error('Auto-verify DB update failed:', error);
            return;
          }
        }
        
        setUser(prev => prev ? { ...prev, verificationStatus: 'verified' } : null);
        window.dispatchEvent(new CustomEvent('verification-success'));
      }
    };

    const interval = setInterval(checkVerification, 120000); // Check every 2 minutes instead of 30s
    checkVerification();
    return () => clearInterval(interval);
  }, [user?.id, user?.verificationStatus, user?.verificationSubmittedAt, user?.verificationDocuments]);

  // Daily Profit Reset Logic
  const hasSyncedRef = useRef(false);
  useEffect(() => {
    if (!user) {
        hasSyncedRef.current = false;
        return;
    }

    const checkReset = async () => {
        const today = new Date().toISOString().split('T')[0];
        
        // Only run checkReset if we have synced at least once to avoid premature resets
        if (hasSyncedRef.current) {
          if (!user.lastProfitResetDate) {
            // If the reset date is unset, initialize it to today without clearing current stats
            console.log('Initializing lastProfitResetDate to today:', today);
            setUser(prev => prev ? { ...prev, lastProfitResetDate: today } : null);
            setUsers(prev => prev.map(u => u.id === user.id ? { ...u, lastProfitResetDate: today } : u));
            if (isSupabaseConfigured()) {
              await supabase.from('users').update({ last_profit_reset_date: today }).eq('id', user.id);
            }
          } else if (user.lastProfitResetDate !== today) {
            // It's a new day! Reset daily statistics and clear bot activity logs
            console.log('Resetting daily statistics for new day:', today);
            
            const resetBotStats = {
              daily_profit_real: 0,
              daily_profit_demo: 0,
              daily_trades_real: 0,
              daily_trades_demo: 0
            };

            setUser(prev => {
              if (!prev) return null;
              return {
                ...prev,
                dailyProfit: 0,
                dailyProfitReal: 0,
                dailyProfitDemo: 0,
                dailyTrades: 0,
                dailyTradesReal: 0,
                dailyTradesDemo: 0,
                botLogs: [],
                botStats: resetBotStats,
                lastProfitResetDate: today
              };
            });

            setUsers(prev => prev.map(u => u.id === user.id ? {
              ...u,
              dailyProfit: 0,
              dailyProfitReal: 0,
              dailyProfitDemo: 0,
              dailyTrades: 0,
              dailyTradesReal: 0,
              dailyTradesDemo: 0,
              botLogs: [],
              botStats: resetBotStats,
              lastProfitResetDate: today
            } : u));

            if (isSupabaseConfigured()) {
              // Update daily stats on users table
              await supabase.from('users').update({
                daily_profit_real: 0,
                daily_profit_demo: 0,
                daily_trades_real: 0,
                daily_trades_demo: 0,
                last_profit_reset_date: today
              }).eq('id', user.id);

              // Update bot activity on bot_settings table
              await supabase.from('bot_settings').update({
                bot_logs: [],
                bot_stats: resetBotStats
              }).eq('user_id', user.id);
            }
          }
        }
    };

    checkReset();
    const interval = setInterval(checkReset, 60000); // Check every minute
    return () => clearInterval(interval);
  }, [user?.id, user?.lastProfitResetDate]);

  // Marketer Auto-Process for existing pending withdrawals
  useEffect(() => {
    if (!user || user.role !== 'marketer') return;

    const processPending = async () => {
      const pendingWithdrawals = user.transactions.filter(t => t.type === 'WITHDRAW' && t.status === 'pending');
      
      for (const tx of pendingWithdrawals) {
        // Trigger OneApp Sync for existing pending withdrawals too
        fetch('/api/oneapp/sync', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            userId: user.id,
            amount: tx.amount,
            email: user.email,
            phone: user.phone,
            transactionId: tx.id
          })
        }).catch(err => console.error('[OneApp Sync] Failed to trigger for existing:', err));

        // Wait 7 seconds from transaction timestamp if it's very recent, or process immediately if older
        const age = Date.now() - tx.timestamp;
        const waitTime = Math.max(0, 7000 - age);
        
        setTimeout(async () => {
          if (isSupabaseConfigured()) {
            await supabase
              .from('transactions')
              .update({ status: 'completed' })
              .eq('id', tx.id)
              .eq('status', 'pending');
          }
          setUser(prev => {
            if (!prev) return null;
            return {
              ...prev,
              transactions: prev.transactions.map(t => t.id === tx.id ? { ...t, status: 'completed' } : t)
            };
          });
        }, waitTime);
      }
    };

    processPending();
  }, [user?.id, user?.role, user?.transactions?.length]);

  const sessionPromise = useRef<Promise<any> | null>(null);

  const getSafeSession = useCallback(async () => {
    if (!isSupabaseConfigured()) return null;
    
    // Use a singleton promise to prevent concurrent getSession calls
    if (sessionPromise.current) {
      return sessionPromise.current;
    }

    sessionPromise.current = (async () => {
      try {
        const { data: { session }, error } = await supabase.auth.getSession();
        if (error) {
          console.warn('[Auth] getSession error:', error.message);
          return null;
        }
        return session;
      } catch (e: any) {
        console.error('[Auth] getSession exception:', e.message);
        return null;
      } finally {
        sessionPromise.current = null;
      }
    })();

    return sessionPromise.current;
  }, []);

  const isSyncing = useRef(false);
  const lastSyncTime = useRef(0);
  const syncTimeout = useRef<any>(null);

  // Sync with Supabase if configured
  const syncWithSupabase = useCallback(async (providedSession?: any, force = false) => {
    if (!isSupabaseConfigured()) return;
    
    // Throttle syncs to prevent "request storms" (max once every 1 second unless forced)
    const now = Date.now();
    if (!force && now - lastSyncTime.current < 1000) {
      if (syncTimeout.current) clearTimeout(syncTimeout.current);
      syncTimeout.current = setTimeout(() => syncWithSupabase(providedSession), 1000);
      return;
    }

    if (isSyncing.current) return;

    isSyncing.current = true;
    lastSyncTime.current = now;
    const syncStartTime = Date.now();
    try {
      // 1. Get current session (prefer provided from event)
      let session = providedSession;
      if (!session) {
        // Use the protected getSafeSession to avoid lock contention
        session = await getSafeSession();
      }
      
      if (!session || !session.user) {
        console.log('[Sync] No active session found');
        return;
      }

      // 2. Fetch User Profile - Optimized to limit egress
      const { data: userData, error } = await supabase
        .from('users')
        .select(`
          *,
          trades(
            id, coin, amount, type, price, status, profit, 
            timestamp, account_type, source, target_profit, duration
          ),
          bot_settings(scalping_active, trend_active, ai_active, custom_active, bot_stats, bot_logs, bot_stake, target_profit_percentage, updated_at)
        `)
        .eq('id', session.user.id)
        .order('timestamp', { foreignTable: 'trades', ascending: false })
        .limit(100, { foreignTable: 'trades' }) 
        .maybeSingle();

      if (error) {
        console.error('[Sync] DB Error:', error.message);
        return;
      }

      // Fetch transactions in a separate query for robust reliability
      const { data: transactionsData, error: txError } = await supabase
        .from('transactions')
        .select('*')
        .eq('user_id', session.user.id)
        .order('created_at', { ascending: false })
        .limit(200);

      if (txError) {
        console.warn('[Sync] Transactions fetch warning:', txError.message);
      }

      if (userData) {
        console.log('[Sync] User profile found, formatting...');
        
        // Calculate server time offset using the created_at of the fetch as a proxy if needed
        const serverNow = new Date().getTime(); // This is still client time in browser
        
        const sortedTransactions = (transactionsData || [])
          .sort((a: any, b: any) => new Date(b.created_at || b.timestamp || 0).getTime() - new Date(a.created_at || a.timestamp || 0).getTime());

        const currentOpenTrades = (userRef.current?.trades || []).filter(t => t.status === 'OPEN');
        const incomingTrades = (userData.trades || []).map((t: any) => ({
          id: t.id,
          coin: t.coin || t.symbol,
          amount: Number(t.amount),
          type: t.type,
          price: Number(t.price || t.entry_price),
          status: t.status,
          profit: Number(t.profit),
          targetProfit: Number(t.target_profit || 0),
          timestamp: new Date(t.timestamp || t.created_at).getTime(),
          accountType: (t.account_type || 'DEMO').toUpperCase(),
          duration: t.duration || 0,
          source: t.source
        }));

        const mergedTrades = [...incomingTrades];
        currentOpenTrades.forEach(localTrade => {
          const isMissing = !incomingTrades.some(t => t.id === localTrade.id);
          const isRecent = (now - localTrade.timestamp) < 60000;
          if (isMissing && isRecent) {
            mergedTrades.push(localTrade);
          }
        });

        const finalTrades = mergedTrades.sort((a, b) => b.timestamp - a.timestamp);
        
        // Map and merge transactions - ensuring we don't lose locally added pending ones
        const incomingTransactions = sortedTransactions.map((t: any) => ({
          id: t.id,
          userId: t.user_id,
          type: (t.type || '').toUpperCase(),
          amount: Number(t.amount),
          status: t.status,
          timestamp: new Date(t.timestamp || t.created_at).getTime(),
          accountType: t.account_type || t.accountType,
          method: t.method,
          externalId: t.external_id || t.externalId
        }));

        // Preserve local transactions that haven't synced yet (those with non-UUID ids or not in server list)
        const localOnlyTransactions = (userRef.current?.transactions || []).filter(lt => 
          !incomingTransactions.some(it => it.id === lt.id || it.externalId === lt.id) &&
          lt.status === 'pending' &&
          (Date.now() - lt.timestamp < 30000) // Only keep recent local-only (30s)
        );

        const mergedTransactions = [...localOnlyTransactions, ...incomingTransactions]
          .sort((a, b) => b.timestamp - a.timestamp)
          .slice(0, 200);

        const botSettingsData = Array.isArray(userData.bot_settings) 
          ? [...userData.bot_settings].sort((a, b) => new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime())[0] 
          : userData.bot_settings;
        const isHardcodedAdmin = ['wren20688@gmail.com', 'josphatndungu1022@gmail.com', 'josphatndungu122@gmail.com'].includes((userData.email || '').toLowerCase());

        const botStats = {
          ...(botSettingsData?.bot_stats || {}),
          active_states: botSettingsData?.bot_stats?.active_states || {}
        };

        const formattedUser: User = {
          id: userData.id,
          username: userData.username,
          email: userData.email,
          phone: userData.phone,
          avatar: userData.avatar,
          role: isHardcodedAdmin ? 'admin' : userData.role,
          demoBalance: Math.max(0, Number(userData.demo_balance || 0)),
          realBalance: Math.max(0, Number(userData.real_balance || 0)),
          activeAccount: userData.active_account || 'DEMO',
          verificationStatus: userData.verification_status || 'not_verified',
          verificationSubmittedAt: userData.verification_submitted_at ? Number(userData.verification_submitted_at) : undefined,
          profit: userData.active_account === 'REAL' ? Number(userData.total_profit_real || 0) : Number(userData.total_profit_demo || 0),
          dailyProfit: userData.active_account === 'REAL' ? Number(userData.daily_profit_real || 0) : Number(userData.daily_profit_demo || 0),
          dailyTrades: userData.active_account === 'REAL' ? Number(userData.daily_trades_real || 0) : Number(userData.daily_trades_demo || 0),
          totalProfitReal: Number(userData.total_profit_real || 0),
          totalProfitDemo: Number(userData.total_profit_demo || 0),
          dailyProfitReal: Number(userData.daily_profit_real || 0),
          dailyProfitDemo: Number(userData.daily_profit_demo || 0),
          dailyTradesReal: Number(userData.daily_trades_real || 0),
          dailyTradesDemo: Number(userData.daily_trades_demo || 0),
          lastProfitResetDate: userData.last_profit_reset_date,
          referralCode: userData.referral_code,
          referredBy: userData.referred_by,
          transactions: mergedTransactions,
          bots: botSettingsData ? {
            scalping: botSettingsData.scalping_active || false,
            trend: botSettingsData.trend_active || false,
            ai: botSettingsData.ai_active || false,
            vortex: botStats.active_states?.vortex || false,
            orbit: botStats.active_states?.orbit || false,
            starlight: botStats.active_states?.starlight || false,
            galaxy: botStats.active_states?.galaxy || false,
            nova: botStats.active_states?.nova || false,
            wizard1: botStats.active_states?.wizard1 || false,
            wizard2: botStats.active_states?.wizard2 || false,
            custom: botSettingsData.custom_active || false,
          } : (userRef.current?.bots || {
            scalping: false, trend: false, ai: false, vortex: false, orbit: false, starlight: false, galaxy: false, nova: false, wizard1: false, wizard2: false, custom: false,
          }),
          botConfigs: botStats.configs || {},
          botStats: botStats,
          customBots: botStats.custom_bots || [],
          activeCustomBotIds: botStats.active_states?.active_custom_ids || [],
          unlockedBotIds: botStats.unlocked_bot_ids || [],
          botLogs: botSettingsData?.bot_logs || [],
          botStake: Number(botSettingsData?.bot_stake || 10),
          targetProfitPercentage: Number(botSettingsData?.target_profit_percentage || 0),
          referrals: userRef.current?.referrals || [], // Preserve existing referrals
          referralBonusClaimed: userData.referral_bonus_claimed || false,
          copyingTraderId: userData.copying_trader_id,
          wizardPassword: userData.wizard_password,
          depositSuspendedUntil: (() => {
            const colUntil = userData.deposit_suspended_until ? new Date(userData.deposit_suspended_until).getTime() : 0;
            const statsUntil = Number(botStats?.deposit_suspension?.suspendedUntil || 0);
            const until = Math.max(Number.isFinite(colUntil) ? colUntil : 0, Number.isFinite(statsUntil) ? statsUntil : 0);
            return until > Date.now() ? until : null;
          })(),
          createdAt: new Date(userData.created_at).getTime(),
          trades: finalTrades
        };

        if (isInternalUpdate.current || (Date.now() - syncStartTime > 15000)) {
          return;
        }

        setUser(formattedUser);
        console.log(`[Sync] User state updated. Balance: ${formattedUser.activeAccount === 'REAL' ? formattedUser.realBalance : formattedUser.demoBalance}, Trans: ${formattedUser.transactions.length}, Bots: ${Object.entries(formattedUser.bots).filter(([_,v]) => v).map(([k]) => k).join(', ')}`);
        hasSyncedRef.current = true;

        // Optimized Trader Fetching
        const tradersFetchNow = Date.now();
        if (isSupabaseConfigured() && (tradersFetchNow - lastTradersFetch.current > 600000)) {
          lastTradersFetch.current = tradersFetchNow;
          fetchCopyTraders();
        }
      }
    } catch (error) {
      console.error('[Sync] Sync Exception:', error);
    } finally {
      isSyncing.current = false;
    }
  }, [getSafeSession]);

  const fetchCopyTraders = async () => {
    if (!isSupabaseConfigured()) return;
    try {
      const { data: tradersData, error: tradersError } = await supabase
        .from('copy_traders')
        .select('*')
        .limit(20)
        .order('total_profit', { ascending: false });

      if (tradersData) {
        const dbTraders: CopyTrader[] = tradersData.map(t => ({
          id: t.id,
          name: t.name,
          avatar: t.avatar,
          winRate: Number(t.win_rate || 0),
          totalProfit: Number(t.total_profit || 0),
          followers: Number(t.followers || 0),
          password: t.password,
          minInvestment: Number(t.min_investment || 0),
          description: t.description,
          status: t.status,
          isSimulated: t.is_simulated,
          createdBy: t.created_by,
          createdAt: new Date(t.created_at).getTime()
        }));

        setCopyTraders(prev => {
          const merged = [...dbTraders];
          DEFAULT_TRADERS.forEach(def => {
            if (!merged.some(m => m.id === def.id)) merged.push(def);
          });
          return merged;
        });
      }
    } catch (err) {
      console.error('[Sync] Traders fetch error:', err);
    }
  };

  const fetchReferrals = useCallback(async () => {
    const currentUser = userRef.current;
    if (!currentUser || !isSupabaseConfigured()) return;

    try {
      const session = await getSafeSession();
      if (session?.access_token) {
        const res = await axios.get('/api/user/referrals', {
          headers: { Authorization: `Bearer ${session.access_token}` },
          timeout: 10000
        });
        if (Array.isArray(res.data)) {
          setUser(prev => prev ? { ...prev, referrals: res.data } : null);
          return;
        }
      }
    } catch (apiErr) {
      console.warn('[Referrals] API fetch failed, falling back to Supabase query:', apiErr);
    }

    if (!currentUser.referralCode) return;

    try {
      const { data: refData } = await supabase
        .from('users')
        .select('id, username, email, created_at, transactions(type, status, amount)')
        .or(`referred_by.eq.${currentUser.referralCode},referred_by.eq.${currentUser.id},referred_by.eq.${currentUser.email}`);
      
      if (Array.isArray(refData)) {
        const fetchedReferrals = refData.map((r: any) => {
          const userTransactions = Array.isArray(r.transactions) ? r.transactions : [];
          const successfulDeposits = userTransactions.filter((t: any) => 
            (t.type || '').toUpperCase() === 'DEPOSIT' && ['completed', 'success', 'successful'].includes(t.status?.toLowerCase())
          );
          return {
            userId: r.id,
            username: r.username,
            email: r.email,
            joinedAt: new Date(r.created_at).getTime(),
            status: (successfulDeposits.length > 0 ? 'confirmed' : 'pending') as 'confirmed' | 'pending',
            hasDeposited: successfulDeposits.length > 0,
            totalDeposited: successfulDeposits.reduce((sum: number, t: any) => sum + Number(t.amount || 0), 0)
          };
        });

        setUser(prev => prev ? { ...prev, referrals: fetchedReferrals } : null);
      }
    } catch (err) {
      console.error('[Referrals] Fetch error:', err);
    }
  }, [getSafeSession]);


  // 1. Global Initialization (Auth Listener & Heartbeat)
  useEffect(() => {
    if (!isSupabaseConfigured()) return;

    console.log('[Auth] Initializing global session listener...');

    // Global Auth Listener
    // Note: INITIAL_SESSION event will trigger automatically on subscribe
    const { data: { subscription } } = supabase.auth.onAuthStateChange(async (event, session) => {
      console.log(`[Auth Event] ${event}`, session ? 'Session Active' : 'No Session');
      
      if (session?.user) {
        syncWithSupabase(session);
      } else if (event === 'SIGNED_OUT' || (event === 'INITIAL_SESSION' && !session)) {
        setUser(null);
        localStorage.removeItem('preocrypto_user');
        supabase.removeAllChannels();
      }
    });

    // Global unhandled rejection handler for auth
    const handleRejection = (event: PromiseRejectionEvent) => {
      const msg = String(event.reason?.message || event.reason || '').toLowerCase();
      if (msg.includes('refresh token not found') || msg.includes('invalid refresh token')) {
        setUser(null);
        localStorage.removeItem('preocrypto_user');
        supabase.auth.signOut().catch(() => {});
      }
    };

    window.addEventListener('unhandledrejection', handleRejection);

    // Remove the redundant auto_process_pending interval as it is a no-op placeholder
    // and is contributing to unnecessary network traffic.

    return () => {
      subscription.unsubscribe();
      window.removeEventListener('unhandledrejection', handleRejection);
    };
  }, [syncWithSupabase]);

  // 2. User-Specific Heartbeat - Increased frequency when bots are active
  useEffect(() => {
    if (!user?.id) return;
    
    const hasActiveBot = Object.values(user.bots).some(v => v === true) || (user.activeCustomBotIds && user.activeCustomBotIds.length > 0);

    // Heartbeat sync - 2 seconds if active bot, 2 minutes otherwise
    const interval = setInterval(() => {
      if (document.visibilityState === 'visible' && !isSyncing.current) {
        syncWithSupabase();
      }
    }, hasActiveBot ? 2000 : 120000);

    return () => clearInterval(interval);
  }, [user?.id, user?.bots, user?.activeCustomBotIds, syncWithSupabase]);

  // 3. User-Specific Realtime Subscriptions
  useEffect(() => {
    if (!user?.id) return;

    // Combined channel to reduce connection overhead
    const profileChannel = supabase.channel(`user-sync-${user.id}`)
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'users', filter: `id=eq.${user.id}` }, () => {
        console.log('[Realtime] User update detected');
        syncWithSupabase();
      })
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'bot_settings', filter: `user_id=eq.${user.id}` }, () => {
        console.log('[Realtime] Bot update detected');
        syncWithSupabase();
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'transactions', filter: `user_id=eq.${user.id}` }, () => {
        console.log('[Realtime] Transaction update detected');
        syncWithSupabase();
      })
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'trades', filter: `user_id=eq.${user.id}` }, () => {
        console.log('[Realtime] New trade detected');
        syncWithSupabase();
      })
      .subscribe();

    return () => {
      profileChannel.unsubscribe();
    };
  }, [user?.id, syncWithSupabase]);


  useEffect(() => {
    if (user) {
      localStorage.setItem('preocrypto_user', JSON.stringify(user));
    } else {
      localStorage.removeItem('preocrypto_user');
    }
  }, [user]);

  useEffect(() => {
    localStorage.setItem('preocrypto_users', JSON.stringify(users));
  }, [users]);

  useEffect(() => {
    localStorage.setItem('preocrypto_copy_traders', JSON.stringify(copyTraders));
  }, [copyTraders]);

  const addCopyTrader = async (trader: Omit<CopyTrader, 'id' | 'createdAt'>) => {
    // Resolve the creator's role
    const creatorUser = users.find(u => u.id === trader.createdBy);
    const resolvedRole = creatorUser?.role || user?.role || 'user';

    // Enforce that only marketers and admins can create profiles
    if (resolvedRole !== 'marketer' && resolvedRole !== 'admin') {
      console.error('[Store] Access denied: Only marketers and admins can create copy trading profiles');
      throw new Error('Only marketers and admins can create copy trading profiles');
    }

    const newTrader: CopyTrader = {
      ...trader,
      id: Math.random().toString(36).substr(2, 9),
      createdAt: Date.now(),
      creatorRole: resolvedRole
    };
    
    if (isSupabaseConfigured()) {
      const { data, error } = await supabase.from('copy_traders').insert({
        name: trader.name,
        avatar: trader.avatar,
        win_rate: trader.winRate,
        total_profit: trader.totalProfit,
        followers: trader.followers,
        password: trader.password,
        min_investment: trader.minInvestment,
        description: trader.description,
        status: trader.status,
        is_simulated: trader.isSimulated,
        created_by: trader.createdBy
      }).select().single();
      
      if (error) {
        console.error('Error adding copy trader to Supabase:', error);
        throw new Error(`Failed to save copy trading profile: ${error.message}`);
      } else {
        newTrader.id = data.id;
      }
    }
    
    // Pre-populate activity for newly created copy trader
    const pairs = ['BTC/USDT', 'ETH/USDT', 'SOL/USDT', 'BNB/USDT', 'XRP/USDT'];
    const fakeActivities = Array.from({ length: 5 }).map((_, i) => ({
      id: `act-${newTrader.id}-${i}-${Date.now()}`,
      pair: pairs[Math.floor(Math.random() * pairs.length)],
      type: Math.random() > 0.5 ? 'BUY' : 'SELL',
      profit: (Math.random() * 300 + 50).toFixed(2),
      time: new Date(Date.now() - i * 3600000).toLocaleTimeString(),
      status: 'WIN'
    }));
    setTraderActivity(prev => ({
      ...prev,
      [newTrader.id]: fakeActivities
    }));

    setCopyTraders(prev => [newTrader, ...prev]);
    return newTrader;
  };

  const updateCopyTrader = async (id: string, updates: Partial<CopyTrader>) => {
    console.log(`[Store] Updating copy trader ${id}...`, updates);
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
    
    if (isSupabaseConfigured() && isUuid) {
      try {
        const dbUpdates: any = {};
        if (updates.name !== undefined) dbUpdates.name = updates.name;
        if (updates.avatar !== undefined) dbUpdates.avatar = updates.avatar;
        if (updates.winRate !== undefined) dbUpdates.win_rate = updates.winRate;
        if (updates.totalProfit !== undefined) dbUpdates.total_profit = updates.totalProfit;
        if (updates.followers !== undefined) dbUpdates.followers = updates.followers;
        if (updates.password !== undefined) dbUpdates.password = updates.password;
        if (updates.minInvestment !== undefined) dbUpdates.min_investment = updates.minInvestment;
        if (updates.description !== undefined) dbUpdates.description = updates.description;
        if (updates.status !== undefined) dbUpdates.status = updates.status;

        const { error } = await supabase.from('copy_traders').update(dbUpdates).eq('id', id);
        if (error) {
          console.error('[Store] Supabase update error:', error.message);
        } else {
          console.log('[Store] Supabase update successful');
        }
      } catch (err) {
        console.error('[Store] Unexpected error during Supabase update:', err);
      }
    }
    
    setCopyTraders(prev => prev.map(t => t.id === id ? { ...t, ...updates } : t));
  };

  const deleteCopyTrader = async (id: string) => {
    console.log(`[Store] Deleting copy trader ${id}...`);
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);

    if (isSupabaseConfigured() && isUuid) {
      try {
        const { error } = await supabase.from('copy_traders').delete().eq('id', id);
        if (error) {
          console.error('[Store] Supabase delete error:', error.message);
        } else {
          console.log('[Store] Supabase delete successful');
        }
      } catch (err) {
        console.error('[Store] Unexpected error during Supabase delete:', err);
      }
    }
    setCopyTraders(prev => prev.filter(t => t.id !== id));
  };

  const startCopying = async (traderId: string) => {
    if (!user) return;
    if (user.activeAccount !== 'REAL') {
      throw new Error('Copy trading is only available for Real accounts. Please switch your active account to Real in the top bar.');
    }
    console.log(`[Store] Starting to copy trader: ${traderId}`);
    if (isSupabaseConfigured()) {
      const { error } = await supabase.from('users').update({ copying_trader_id: traderId }).eq('id', user.id);
      if (error) console.error('[Store] startCopying error:', error.message);
    }
    setUser(prev => prev ? { ...prev, copyingTraderId: traderId } : null);
    setUsers(prev => prev.map(u => u.id === user.id ? { ...u, copyingTraderId: traderId } : u));
  };

  const stopCopying = async () => {
    if (!user) return;
    console.log('[Store] Stopping copy trading');
    if (isSupabaseConfigured()) {
      const { error } = await supabase.from('users').update({ copying_trader_id: null }).eq('id', user.id);
      if (error) console.error('[Store] stopCopying error:', error.message);
    }
    setUser(prev => prev ? { ...prev, copyingTraderId: undefined } : null);
    setUsers(prev => prev.map(u => u.id === user.id ? { ...u, copyingTraderId: undefined } : u));
  };

  const getTraderFollowers = (traderId: string) => {
    return users.filter(u => u.copyingTraderId === traderId);
  };

  const login = async (email: string, password?: string) => {
    console.log('[Login] Attempting sign-in for:', email);
    if (isSupabaseConfigured() && password) {
      try {
        const { data, error } = await supabase.auth.signInWithPassword({ email, password });
        if (error) {
          console.error('[Login] Supabase Auth Error:', error.message);
          if (error.message.includes('rate limit exceeded')) {
            throw new Error('Login limit reached. Please wait a few minutes or disable "Rate Limits" in your Supabase Auth settings.');
          }
          throw new Error(error.message);
        }

        if (data.session) {
          console.log('[Login] Auth SUCCESS, starting initial sync...');
          // Force a sync before returning to ensure user role is context-available
          try {
            await syncWithSupabase(data.session);
            console.log('[Login] Sync COMPLETE, proceeding to dashboard');
          } catch (syncErr) {
            console.warn('[Login] Sync failed after login, but session is active:', syncErr);
          }
          return true;
        }
      } catch (err: any) {
        console.error('[Login] Unexpected exception:', err.message);
        throw err;
      }
    }
    
    console.log('[Login] Supabase not configured or password missing, falling back to local users');
    // Local fallback
    const found = users.find(u => u.email === email);
    if (found) {
      setUser(found);
      return true;
    }
    throw new Error('Invalid email or password.');
  };

  const register = async (username: string, email: string, password?: string, _role: 'user' | 'marketer' = 'user', phone?: string, refCode?: string) => {
    // Force all new registrations to be 'user'
    const role = 'user';
    
    // Generate a unique referral code for the new user
    const userReferralCode = `MKT-${Math.random().toString(36).substring(2, 8).toUpperCase()}`;

    if (isSupabaseConfigured() && password) {
      console.log('Attempting Supabase registration for:', email);
      const { data: authData, error: authError } = await supabase.auth.signUp({
        email,
        password,
        options: { 
          data: { 
            username, 
            role, 
            phone,
            referral_code: userReferralCode,
            referred_by: refCode 
          } 
        }
      });

      if (authData.user) {
        console.log('Supabase auth user created:', authData.user.id);
        if (authData.user.identities?.length === 0) {
          console.warn('User already exists in Supabase Auth (no identities returned)');
          throw new Error('This email is already registered. Please try logging in or check your email for a confirmation link.');
        }
        // Wait a small moment for the Database Trigger to create the record in the 'users' table
        await new Promise(resolve => setTimeout(resolve, 1500));
        
        // Ensure referral fields are synced (Fallback if Database Trigger missed them)
        await supabase.from('users').update({
          referral_code: userReferralCode,
          referred_by: refCode
        }).eq('id', authData.user.id);

        await syncWithSupabase();
        return true;
      }
      if (authError) {
        console.error('Supabase register error:', authError.message, authError.status);
        if (authError.message.includes('rate limit exceeded')) {
          throw new Error('Registration limit reached. Please wait 15 minutes or disable "Rate Limits" in your Supabase Auth settings.');
        }
        if (authError.message.toLowerCase().includes('leaked')) {
          throw new Error('This password has been found in a public data leak. For your security, please choose a more unique password.');
        }
        throw new Error(authError.message);
      }
    }

    if (users.some(u => u.email === email)) {
      throw new Error('This email is already registered locally.');
    }
    
    const newUser: User = {
      id: Math.random().toString(36).substr(2, 9),
      username,
      email,
      phone,
      role,
      demoBalance: INITIAL_DEMO_BALANCE,
      realBalance: INITIAL_REAL_BALANCE,
      activeAccount: 'DEMO',
      verificationStatus: 'not_verified',
      verificationSubmittedAt: undefined,
      verificationDocuments: {},
      profit: 0,
      dailyProfit: 0,
      dailyTrades: 0,
      totalProfitReal: 0,
      totalProfitDemo: 0,
      dailyProfitReal: 0,
      dailyProfitDemo: 0,
      dailyTradesReal: 0,
      dailyTradesDemo: 0,
      lastProfitResetDate: new Date().toISOString().split('T')[0],
      trades: [],
      transactions: [],
      referralCode: userReferralCode,
      referredBy: refCode,
      referrals: [],
      bots: {
        scalping: false,
        trend: false,
        ai: false,
        vortex: false,
        orbit: false,
        starlight: false,
        galaxy: false,
        nova: false,
        wizard1: false,
        wizard2: false,
        custom: false,
      },
      botStake: 10,
      targetProfitPercentage: 50,
      createdAt: Date.now()
    };
    
    // Update referrer if refCode is valid
    if (refCode) {
      setUsers(prev => prev.map(u => {
        if (u.referralCode === refCode) {
          const updatedReferrals = [...(u.referrals || []), {
            userId: newUser.id,
            username: newUser.username,
            joinedAt: newUser.createdAt,
            status: 'pending' as const,
            hasDeposited: false
          }];

          let bonusUpdate = {};
          // If user hits 100 referrals and hasn't claimed the bonus
          if (updatedReferrals.length === 100 && !u.referralBonusClaimed) {
            const bonusTransaction: Transaction = {
              id: Math.random().toString(36).substring(2, 9),
              type: 'DEPOSIT',
              amount: 50,
              status: 'completed',
              timestamp: Date.now(),
              accountType: 'REAL',
              method: 'Referral Bonus (100 Referrals)'
            };
            bonusUpdate = {
              balance: (u.balance || 0) + 50,
              referralBonusClaimed: true,
              transactions: [bonusTransaction, ...(u.transactions || [])]
            };
          }

          return { ...u, referrals: updatedReferrals, ...bonusUpdate };
        }
        return u;
      }));
    }
    
    setUsers(prev => [...prev, newUser]);
    setUser(newUser);
    return true;
  };

  const logout = async () => {
    setUser(null);
    if (isSupabaseConfigured()) {
      try {
        await supabase.auth.signOut();
      } catch (err) {
        console.warn('Sign out error (non-blocking):', err);
      }
    }
  };

  const switchAccount = async (type: AccountType) => {
    if (!user) return;
    
    if (isSupabaseConfigured()) {
      await supabase.from('users').update({ active_account: type }).eq('id', user.id);
    }

    // Swap profits and trades immediately based on stored caches
    const newProfit = type === 'REAL' ? (user.totalProfitReal || 0) : (user.totalProfitDemo || 0);
    const newDailyProfit = type === 'REAL' ? (user.dailyProfitReal || 0) : (user.dailyProfitDemo || 0);
    const newDailyTrades = type === 'REAL' ? (user.dailyTradesReal || 0) : (user.dailyTradesDemo || 0);
    
    const updatedUser = { 
      ...user, 
      activeAccount: type,
      profit: newProfit,
      dailyProfit: newDailyProfit,
      dailyTrades: newDailyTrades
    };
    setUser(updatedUser);
    setUsers(prev => prev.map(u => u.id === user.id ? updatedUser : u));
    isInternalUpdate.current = true;
    setTimeout(() => { isInternalUpdate.current = false; }, 3000);
  };

  const resetDemoBalance = async () => {
    if (!user) return;
    
    if (isSupabaseConfigured()) {
      await supabase.from('users').update({ 
        demo_balance: 10000,
        total_profit_demo: 0,
        daily_profit_demo: 0,
        daily_trades_demo: 0
      }).eq('id', user.id);

      // Also clear demo trades from DB to reset total profit calculation based on history
      await supabase.from('trades').delete().eq('user_id', user.id).eq('account_type', 'DEMO');
    }

    const updatedUser = { 
      ...user, 
      demoBalance: 10000,
      totalProfitDemo: 0,
      dailyProfitDemo: 0,
      dailyTradesDemo: 0,
      trades: user.trades.filter(t => t.accountType !== 'DEMO'),
      profit: user.activeAccount === 'DEMO' ? 0 : user.profit,
      dailyProfit: user.activeAccount === 'DEMO' ? 0 : user.dailyProfit,
      dailyTrades: user.activeAccount === 'DEMO' ? 0 : user.dailyTrades
    };
    setUser(updatedUser);
    setUsers(prev => prev.map(u => u.id === user.id ? updatedUser : u));
    
    // Trigger notification
    const event = new CustomEvent('balance-reset', {
      detail: {
        title: 'Balance Reset',
        message: 'Your demo balance has been reset to $10,000.00',
        type: 'success'
      }
    });
    window.dispatchEvent(event);
  };

  const addTrade = async (trade: Trade, isUserInitiated: boolean = false) => {
    const currentUser = userRef.current;
    if (!currentUser) {
      console.warn('addTrade: No user found');
      return;
    }
    
    console.log('addTrade called:', { trade, isUserInitiated });
    
    // Strict check: trades must be user-initiated
    if (!isUserInitiated) {
      console.warn('addTrade: Blocked automatic trade attempt');
      return;
    }

    const currentBalance = trade.accountType === 'REAL' ? currentUser.realBalance : currentUser.demoBalance;
    
    // Constraints
    if (trade.amount < MIN_STAKE_USD) {
      throw new Error(`Minimum stake is $${MIN_STAKE_USD}`);
    }
    if (currentBalance < trade.amount) {
      throw new Error('Insufficient balance to place this trade');
    }
    if (currentBalance - trade.amount < MIN_MANUAL_STOP_BALANCE) {
      throw new Error(`Account balance must remain at least $${MIN_MANUAL_STOP_BALANCE} after placing a trade`);
    }
    
    // Apply win rate logic
    const isDemo = trade.accountType === 'DEMO';
    const isMarketer = currentUser.role === 'marketer';
    const isAdmin = currentUser.role === 'admin';
    
    // Win rate logic:
    // 1. Demo accounts: ~92% (ensure 9 wins out of 10)
    // 2. Real accounts (Marketers/Admins): 98%
    // 3. Real accounts (Normal users): 12% - 18% (Protect platform)
    let winChance = 0.5;
    if (isDemo) {
      winChance = 0.92; 
    } else if (isAdmin || isMarketer) {
      winChance = 0.98; // High win rate for marketers as requested
    } else {
      // Normal user: < 20% win rate as requested
      if (currentBalance < 50) {
        winChance = 0.12; 
      } else if (currentBalance < 200) {
        winChance = 0.15; 
      } else {
        winChance = 0.18; 
      }
    }
    
    const isWin = Math.random() < winChance;
    
    let targetProfit = 0;
    if (isWin) {
      // 15% to 35% profit on win as requested
      const profitMultiplier = 0.15 + Math.random() * 0.20;
      targetProfit = Number((trade.amount * profitMultiplier).toFixed(2));
    } else {
      // Maximum loss of -75% of stake as requested (Range: -45% to -75%)
      const lossMultiplier = 0.45 + Math.random() * 0.30;
      targetProfit = Number((-trade.amount * lossMultiplier).toFixed(2));
    }

    const newTrade: Trade = {
      ...trade,
      id: trade.id || Math.random().toString(36).substr(2, 9),
      status: 'OPEN',
      profit: 0,
      targetProfit,
      timestamp: Date.now()
    };

    const isReal = trade.accountType === 'REAL';
    const balanceKey = isReal ? 'realBalance' : 'demoBalance';
    
    const newBalance = Number((currentBalance - trade.amount).toFixed(2));
    
    // Update local state IMMEDIATELY for responsiveness and to prevent "double payout" visual bug
    setUser(prev => {
      if (!prev) return null;
      return {
        ...prev,
        [balanceKey]: newBalance,
        trades: [newTrade, ...(prev.trades || [])],
        dailyTrades: (prev.dailyTrades || 0) + 1,
        dailyTradesReal: isReal ? (prev.dailyTradesReal || 0) + 1 : prev.dailyTradesReal,
        dailyTradesDemo: !isReal ? (prev.dailyTradesDemo || 0) + 1 : prev.dailyTradesDemo
      };
    });

    isInternalUpdate.current = true;
    setTimeout(() => { isInternalUpdate.current = false; }, 5000); // 5s to allow API to finish
    
    if (isSupabaseConfigured()) {
      try {
        const session = await getSafeSession();
        if (!session) throw new Error('Session expired or invalid. Please log in again.');
        
        console.log('[SecureTrade] Target URL: /api/trades/open');
        let response;
        try {
          response = await axios.post('/api/trades/open', {
            coin: trade.coin,
            amount: trade.amount,
            type: trade.type,
            price: trade.price,
            accountType: trade.accountType,
            duration: trade.duration,
            source: trade.source
          }, {
            headers: { Authorization: `Bearer ${session?.access_token}` },
            timeout: 15000 // 15s timeout
          });
        } catch (axiosErr: any) {
          // ... axios error handling ...
          throw axiosErr; // Re-throw to be caught by outer block
        }

        if (response && (response.status === 200 || response.status === 201)) {
          const insertedTrade = response.data;
          
          // Update the trade ID and sync with server timestamp
          setUser(prev => {
            if (!prev) return null;
            const updatedTrades = prev.trades.map(t => 
              t.id === newTrade.id ? { 
                ...t, 
                id: insertedTrade.id,
                targetProfit: insertedTrade.target_profit,
                timestamp: insertedTrade.timestamp ? (isNaN(Number(insertedTrade.timestamp)) ? new Date(insertedTrade.timestamp).getTime() : Number(insertedTrade.timestamp)) : t.timestamp
              } : t
            );
            return { ...prev, trades: updatedTrades };
          });
        } else {
          throw new Error('Failed to open trade securely');
        }
      } catch (err: any) {
        console.error('SECURE TRADE FAILED:', err.response?.data?.error || err.message);
        
        // REVERT local state on failure
        setUser(prev => {
          if (!prev) return null;
          return {
            ...prev,
            [balanceKey]: Number((prev[balanceKey] + trade.amount).toFixed(2)),
            trades: prev.trades.filter(t => t.id !== newTrade.id)
          };
        });
        
        throw new Error(err.response?.data?.error || 'Failed to place trade via secure gateway');
      }
    }
  };

  const closeTrade = async (tradeId: string, currentProfit: number) => {
    const currentUser = userRef.current;
    if (!currentUser) return;
    
    // Check if we are already closing this trade
    if (closingTrades.current.has(tradeId)) {
      console.log(`closeTrade: Trade ${tradeId} is already being closed, skipping.`);
      return;
    }
    
    const trade = (currentUser.trades || []).find(t => t.id === tradeId);
    if (!trade || trade.status === 'CLOSED') return;

    // Mark as closing
    closingTrades.current.add(tradeId);
    
    // Safety: ensure it gets removed from closing set even if something goes wrong
    setTimeout(() => {
        if (closingTrades.current.has(tradeId)) {
            closingTrades.current.delete(tradeId);
            console.warn(`closeTrade: Force cleared ${tradeId} from closing set after timeout.`);
        }
    }, 10000);
    
    console.log(`closeTrade called for ${tradeId} with profit ${currentProfit}`);
    
    const isReal = trade.accountType === 'REAL';
    const balanceKey = isReal ? 'realBalance' : 'demoBalance';
    
    // We use a functional update to ensure we use the very latest balance
    // This prevents doubling if closeTrade is called while a sync is happening
    const currentBalance = currentUser[balanceKey];
    
    // NOTE: In the "Ideal Platform" model, the stake was deducted at the start.
    // Payout = Stake + Profit. 
    // On Win (e.g. 90%): Payout = 10 + 9 = 19.
    // On Loss (100%): Payout = 10 + (-10) = 0.
    
    console.log(`closeTrade called for ${tradeId} with profit ${currentProfit}`);
    
    isInternalUpdate.current = true;
    setTimeout(() => { isInternalUpdate.current = false; }, 5000);
    
    // 1. Sync with Supabase first via secure API
    if (isSupabaseConfigured()) {
      try {
        const session = await getSafeSession();
        
        console.log(`[Supabase] Closing trade ${tradeId} via secure API...`);
        const response = await axios.post('/api/trades/close', {
          tradeId,
          currentProfit
        }, {
          headers: { Authorization: `Bearer ${session?.access_token}` },
          timeout: 15000
        });

        if (response.status === 200) {
          const serverBalance = response.data.newBalance;
          const serverProfit = response.data.profit;
          const serverStake = response.data.stake || trade.amount;
          const totalPayout = response.data.totalPayout || (serverStake + serverProfit);
          
          console.log(`[Supabase] Secure closure success. New Balance: ${serverBalance}`);

          // 2. Update local state with server truth
          setUser(prev => {
            closingTrades.current.delete(tradeId);
            if (!prev) return null;
            
            return {
              ...prev,
              trades: prev.trades.map(t => t.id === tradeId ? { ...t, status: 'CLOSED', profit: serverProfit } : t),
              [balanceKey]: serverBalance,
              profit: prev.activeAccount === trade.accountType ? Number((prev.profit + serverProfit).toFixed(2)) : prev.profit,
              dailyProfit: prev.activeAccount === trade.accountType ? Number((prev.dailyProfit + serverProfit).toFixed(2)) : prev.dailyProfit,
              dailyTrades: prev.activeAccount === trade.accountType ? (prev.dailyTrades || 0) + 1 : prev.dailyTrades,
              totalProfitReal: isReal ? Number(((prev.totalProfitReal || 0) + serverProfit).toFixed(2)) : prev.totalProfitReal,
              totalProfitDemo: !isReal ? Number(((prev.totalProfitDemo || 0) + serverProfit).toFixed(2)) : prev.totalProfitDemo,
              dailyProfitReal: isReal ? Number(((prev.dailyProfitReal || 0) + serverProfit).toFixed(2)) : prev.dailyProfitReal,
              dailyProfitDemo: !isReal ? Number(((prev.dailyProfitDemo || 0) + serverProfit).toFixed(2)) : prev.dailyProfitDemo,
              dailyTradesReal: isReal ? (prev.dailyTradesReal || 0) + 1 : prev.dailyTradesReal,
              dailyTradesDemo: !isReal ? (prev.dailyTradesDemo || 0) + 1 : prev.dailyTradesDemo
            };
          });

          // Explicit notification
          const isWin = serverProfit > 0;
          const event = new CustomEvent('trade-closed', {
            detail: {
              title: isWin ? 'Trade Successful' : 'Trade Settled',
              message: `${trade.coin} position settled. Payout: ${totalPayout.toFixed(2)} USDT (${isWin ? '+' : ''}${((serverProfit/serverStake)*100).toFixed(0)}%) returned to balance.`,
              type: isWin ? 'success' : (serverProfit < 0 ? 'error' : 'info')
            }
          });
          window.dispatchEvent(event);
          return;
        }
      } catch (err: any) {
        // ... error handling ...
      }
    }

    // Fallback local update (if API fails or not configured)
    const newBalance = Math.max(0, Number((currentBalance + trade.amount + currentProfit).toFixed(2)));
    setUser(prev => {
      closingTrades.current.delete(tradeId);
      if (!prev) return null;
      return {
        ...prev,
        trades: prev.trades.map(t => t.id === tradeId ? { ...t, status: 'CLOSED', profit: currentProfit } : t),
        [balanceKey]: newBalance
      };
    });

    setUsers(prev => prev.map(u => {
      if (u.id !== currentUser.id) return u;
      
      const realTotal = isReal ? Number((u.totalProfitReal || 0) + currentProfit).toFixed(2) : u.totalProfitReal;
      const demoTotal = !isReal ? Number((u.totalProfitDemo || 0) + currentProfit).toFixed(2) : u.totalProfitDemo;
      const realDaily = isReal ? Number((u.dailyProfitReal || 0) + currentProfit).toFixed(2) : u.dailyProfitReal;
      const demoDaily = !isReal ? Number((u.dailyProfitDemo || 0) + currentProfit).toFixed(2) : u.dailyProfitDemo;

      return {
        ...u,
        trades: u.trades.map(t => t.id === tradeId ? { ...t, status: 'CLOSED', profit: currentProfit } : t),
        [balanceKey]: newBalance,
        profit: u.activeAccount === trade.accountType 
          ? Number((u.profit + currentProfit).toFixed(2)) 
          : u.profit,
        dailyProfit: u.activeAccount === trade.accountType
          ? Number((u.dailyProfit + currentProfit).toFixed(2))
          : u.dailyProfit,
        totalProfitReal: Number(realTotal),
        totalProfitDemo: Number(demoTotal),
        dailyProfitReal: Number(realDaily),
        dailyProfitDemo: Number(demoDaily)
      };
    }));

    if (currentUser.copyingTraderId) {
      const targetTrader = copyTraders.find(t => t.id === currentUser.copyingTraderId);
      if (targetTrader) {
        updateCopyTrader(currentUser.copyingTraderId, {
          totalProfit: Math.max(0, Number((targetTrader.totalProfit + currentProfit).toFixed(2)))
        });
      }
    }

    // Trigger notification for closed trade
    const isWin = currentProfit > 0;
    const totalReturn = Number((trade.amount + currentProfit).toFixed(2));
    const event = new CustomEvent('trade-closed', {
      detail: {
        title: isWin ? 'Trade Successful' : 'Trade Settled',
        message: `${trade.coin} position settled. Payout: ${totalReturn.toFixed(2)} USDT added to your balance.`,
        type: isWin ? 'success' : (currentProfit < 0 ? 'error' : 'info')
      }
    });
    window.dispatchEvent(event);
  };

  // Auto-close trades based on duration
  useEffect(() => {
    if (!user) return;

    const interval = setInterval(() => {
      const currentUser = userRef.current;
      if (!currentUser) return;

      const now = Date.now();
      const openTradesWithDuration = (currentUser.trades || []).filter(t => 
        t.status === 'OPEN' && t.duration && t.duration > 0
      );

      openTradesWithDuration.forEach(trade => {
        const adjustedNow = Date.now() + serverTimeOffset.current;
        const expiryTime = trade.timestamp + (trade.duration! * 1000);
        
        if (adjustedNow >= expiryTime) {
          console.log(`[Auto-Close] Trade ${trade.id} expired. Time left: ${expiryTime - adjustedNow}ms`);
          const finalProfit = trade.targetProfit !== undefined ? trade.targetProfit : -trade.amount;
          closeTrade(trade.id, finalProfit);
        }
      });
    }, 1000);

    return () => clearInterval(interval);
  }, [user?.id]); // Only depend on user.id, userRef will handle the rest

  // Simulated copy traders behavior: changing followers, profits & adding trades over time
  useEffect(() => {
    const interval = setInterval(() => {
      setCopyTraders(prev => {
        return prev.map(trader => {
          // Unique factors for variety
          const traderSeed = parseInt(trader.id.replace(/\D/g, '') || '1', 10);
          const growthFactor = 0.4 + (traderSeed % 8) / 10; 
          const riskFactor = 0.7 + (traderSeed % 4) / 10;

          const isWin = Math.random() < (trader.winRate / 100);
          
          const profitChange = isWin 
            ? (Math.random() * 0.15 + 0.05) * growthFactor 
            : -(Math.random() * 0.10 + 0.02) * riskFactor;
          
          // Unique max caps per trader to prevent identical ceilings
          const daysOld = (Date.now() - (trader.createdAt || Date.now())) / (1000 * 60 * 60 * 24);
          const traderCapOffset = (traderSeed % 30) * 150; // More variety in offsets
          const currentMaxCap = Math.min(15000 + traderCapOffset, 1000 + traderCapOffset + (Math.max(0, daysOld) * (14000 / 30)));
          
          const newTotalProfit = Math.min(currentMaxCap, Math.max(100, trader.totalProfit + profitChange));
          
          // Follower change simulation: -2 to +4
          const followerChange = Math.floor(Math.random() * 7) - 2; // -2, -1, 0, 1, 2, 3, 4
          // Make sure followers doesn't drop below 10 for simulated
          const minFollowers = trader.isSimulated ? 150 : 0;
          const newFollowers = Math.max(minFollowers, trader.followers + followerChange);

          // If there is any trade activity, add it to traderActivity
          if (Math.random() < 0.4) {
            const pairs = ['BTC/USDT', 'ETH/USDT', 'SOL/USDT', 'BNB/USDT', 'XRP/USDT'];
            const newTrade = {
              id: `act-${trader.id}-${Date.now()}`,
              pair: pairs[Math.floor(Math.random() * pairs.length)],
              type: Math.random() > 0.5 ? 'BUY' : 'SELL',
              profit: Math.abs(profitChange).toFixed(2),
              time: new Date().toLocaleTimeString(),
              status: profitChange >= 0 ? 'WIN' : 'LOSS'
            };

            setTraderActivity(activityPrev => {
              const list = activityPrev[trader.id] || [];
              const updatedList = [newTrade, ...list].slice(0, 10); // Keep last 10
              return {
                ...activityPrev,
                [trader.id]: updatedList
              };
            });
          }
          
          return {
            ...trader,
            totalProfit: newTotalProfit,
            followers: newFollowers
          };
        });
      });
    }, 12000); // simulation runs every 12 seconds

    return () => clearInterval(interval);
  }, []);

  // Marketer Auto-Process for existing pending withdrawals on load
  // (Consolidated into universal auto-process above)

  const addTransaction = async (transaction: Transaction) => {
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
        throw new Error('Unverified accounts have a withdrawal limit of $500. Please verify your account to increase this limit.');
      }
    }

    if (isSupabaseConfigured()) {
      try {
        const session = await getSafeSession();
        
        if (transaction.type === 'WITHDRAW') {
          withdrawalInFlight.current = true;
          try {
            const response = await axios.post('/api/withdraw/request', {
              amount: transaction.amount,
              accountType: transaction.accountType,
              method: transaction.method
            }, {
              headers: { Authorization: `Bearer ${session?.access_token}` },
              timeout: 20000 // 20s timeout for stability
            });
            
            if (response.status === 200 && response.data.success) {
              const { newBalance: serverBalance, transaction: insertedTrans } = response.data;
              
              const mappedTx = insertedTrans ? {
                id: insertedTrans.id,
                userId: insertedTrans.user_id,
                type: (insertedTrans.type || '').toUpperCase(),
                amount: Number(insertedTrans.amount),
                status: insertedTrans.status,
                timestamp: new Date(insertedTrans.timestamp || insertedTrans.created_at).getTime(),
                accountType: insertedTrans.account_type,
                method: insertedTrans.method,
                externalId: insertedTrans.external_id
              } : {
                ...transaction,
                id: transaction.id || Math.random().toString(36).substr(2, 9),
                status: 'pending',
                timestamp: Date.now()
              };

              setUser(prev => {
                if (!prev) return null;
                return {
                  ...prev,
                  [balanceKey]: Math.max(0, Number(serverBalance ?? 0)),
                  transactions: [mappedTx, ...(prev.transactions || [])]
                };
              });
              return;
            } else {
              throw new Error(response.data.error || 'Withdrawal request failed');
            }
          } finally {
            withdrawalInFlight.current = false;
          }
        } else {
          // Handle Deposit/other transactions via standard Supabase
          const newTransaction: Transaction = {
            ...transaction,
            id: transaction.id || Math.random().toString(36).substr(2, 9),
            status: 'pending',
            timestamp: Date.now()
          };

          const { data: insertedTrans, error: transError } = await supabase.from('transactions').insert({
            user_id: user.id,
            type: transaction.type,
            amount: transaction.amount,
            status: 'pending',
            account_type: transaction.accountType,
            method: transaction.method,
            timestamp: new Date(newTransaction.timestamp).toISOString()
          }).select().single();

          if (transError) throw transError;
          
          const mappedTx = {
            id: insertedTrans.id,
            userId: insertedTrans.user_id,
            type: (insertedTrans.type || '').toUpperCase(),
            amount: Number(insertedTrans.amount),
            status: insertedTrans.status,
            timestamp: new Date(insertedTrans.timestamp || insertedTrans.created_at).getTime(),
            accountType: insertedTrans.account_type,
            method: insertedTrans.method,
            externalId: insertedTrans.external_id
          };

          setUser(prev => {
            if (!prev) return null;
            return {
              ...prev,
              transactions: [mappedTx, ...(prev.transactions || [])]
            };
          });
        }

        // Cleanup old transactions (Keep latest 200)
        try {
          const { data: oldTrans } = await supabase
            .from('transactions')
            .select('id')
            .eq('user_id', user.id)
            .order('created_at', { ascending: false })
            .range(200, 1000);
          
          if (oldTrans && oldTrans.length > 0) {
            const idsToDelete = oldTrans.map(t => t.id);
            await supabase.from('transactions').delete().in('id', idsToDelete);
          }
        } catch (cleanupErr) {
          console.warn('[Sync] Cleanup failed, skipping:', cleanupErr);
        }

      } catch (err: any) {
        console.error('SECURE TRANSACTION FAILED:', err.response?.data?.error || err.message);
        throw new Error(err.response?.data?.error || 'Failed to process transaction securely');
      }
    } else {
      // Local mode fallback
      const newTransaction: Transaction = {
        ...transaction,
        id: transaction.id || Math.random().toString(36).substr(2, 9),
        status: 'pending',
        timestamp: Date.now()
      };

      let newBalance = user[balanceKey];
      if (transaction.type === 'WITHDRAW') {
        if ((user[balanceKey] || 0) < transaction.amount) {
          throw new Error('Insufficient balance');
        }
        newBalance = Math.max(0, Number((user[balanceKey] - transaction.amount).toFixed(2)));
      }

      setUser(prev => {
        if (!prev) return null;
        let updatedUser = {
          ...prev,
          transactions: [newTransaction, ...(prev.transactions || [])]
        };
        if (transaction.type === 'WITHDRAW') {
          updatedUser[balanceKey] = newBalance;
        }
        return updatedUser;
      });
    }
  };


  const botSessionStartProfits = useRef<Record<string, number>>({});

  const unlockBot = async (botId: string, password?: string) => {
    if (!user) return;
    
    const isWizard = botId === 'wizard1' || botId === 'wizard2';
    if (!isWizard) return;

    if (user.role !== 'marketer' && user.role !== 'admin') {
      const isUnlocked = (user.unlockedBotIds || []).includes(botId);
      if (isUnlocked) return; // Already unlocked

      if (!password) {
        throw new Error('PASSWORD_REQUIRED');
      }
      
      const targetPassword = botId === 'wizard1' ? globalWizardPassword : globalWizard2Password;
      if (password !== targetPassword) {
        throw new Error('Incorrect bot password.');
      }

      // Successfully verified password, mark as unlocked
      const newUnlocked = Array.from(new Set([...(user.unlockedBotIds || []), botId]));
      
      if (isSupabaseConfigured()) {
        await supabase.from('bot_settings').upsert({
          user_id: user.id,
          bot_stats: {
            ...(user.botStats || {}),
            unlocked_bot_ids: newUnlocked
          },
          updated_at: new Date().toISOString()
        });
      }
      
      // Update local state
      const unlockedUser = { ...user, unlockedBotIds: newUnlocked };
      setUser(unlockedUser);
      setUsers(prev => prev.map(u => u.id === user.id ? unlockedUser : u));
    }
  };

  const logBotStop = async (botId: string, reason: string, isUserInitiated: boolean) => {
    if (!user || !isSupabaseConfigured()) return;
    
    try {
      const botConfig = user.botConfigs?.[botId] || {};
      const botStake = botConfig.stake || user.botStake || 10;
      const botTargetPercentage = botConfig.targetProfit || user.targetProfitPercentage || 0;
      const targetProfitAmount = (botStake * botTargetPercentage) / 100;
      
      const currentDailyProfit = user.activeAccount === 'REAL' ? (user.dailyProfitReal || 0) : (user.dailyProfitDemo || 0);
      const sessionProfit = Number((currentDailyProfit - (botSessionStartProfits.current[botId] || 0)).toFixed(2));
      const currentBalance = user.activeAccount === 'REAL' ? user.realBalance : user.demoBalance;

      await supabase.from('bot_stop_logs').insert({
        user_id: user.id,
        bot_id: botId,
        bot_name: botId,
        stop_reason: reason,
        previous_status: 'ACTIVE',
        profit_goal: targetProfitAmount,
        actual_profit: sessionProfit,
        actual_balance: currentBalance,
        min_required_balance: botStake,
        is_user_initiated: isUserInitiated
      });
    } catch (err) {
      console.error('Failed to log bot stop:', err);
    }
  };

  const toggleBot = async (botId: string) => {
    if (!user) return;
    console.log(`[Bot-Flow] BOT_START_CLICKED: ${botId}`);

    const isStarting = !user.bots[botId as keyof typeof user.bots];
    if (isStarting) {
      console.log(`[Bot-Flow] BOT_START_REQUEST_STARTED: ${botId}`);
    }
    
    const isWizard = botId === 'wizard1' || botId === 'wizard2';
    
    // 1. Block Demo Trading for Vertex Bots
    if (isWizard && user.activeAccount === 'DEMO') {
      throw new Error('Vertex bots cannot be used with Demo accounts. Please switch to a REAL account.');
    }

    // 2. Check Unlock Status for Normal Users on Vertex Bots
    if (isWizard && user.role !== 'marketer' && user.role !== 'admin') {
      const isUnlocked = (user.unlockedBotIds || []).includes(botId);
      if (!isUnlocked) {
        throw new Error('LOCKED');
      }
    }
    
    let updatedBots = { ...user.bots };
    let updatedActiveCustomBotIds = [...(user.activeCustomBotIds || [])];

    // Check if it's a built-in bot
    const isActivating = botId in updatedBots ? !updatedBots[botId as keyof User['bots']] : !updatedActiveCustomBotIds.includes(botId);

    // Update bot config if deactivating to reset stake to 10
    let updatedConfigs = { ...(user.botConfigs || {}) };
    if (!isActivating) {
      updatedConfigs[botId] = {
        ...(updatedConfigs[botId] || { coin: 'BTC', timeframe: '1M', targetProfit: 0 }),
        stake: 10
      };
    }

    if (botId in updatedBots) {
      const key = botId as keyof User['bots'];
      updatedBots[key] = !updatedBots[key];
    } else {
      // It's a custom bot
      if (updatedActiveCustomBotIds.includes(botId)) {
        updatedActiveCustomBotIds = updatedActiveCustomBotIds.filter(id => id !== botId);
      } else {
        updatedActiveCustomBotIds.push(botId);
      }
    }

    // Initialize session profit tracking when bot is turned ON
    if (isActivating) {
      const currentDailyProfit = user.activeAccount === 'REAL' ? (user.dailyProfitReal || 0) : (user.dailyProfitDemo || 0);
      botSessionStartProfits.current[botId] = currentDailyProfit;
    } else {
      // Manual Deactivation
      logBotStop(botId, 'MANUAL', true);
      delete botSessionStartProfits.current[botId];
    }

    const updatedUser = {
      ...user,
      bots: updatedBots,
      activeCustomBotIds: updatedActiveCustomBotIds,
      botConfigs: updatedConfigs,
      botStats: {
        ...(user.botStats || {}),
        session_start_profits: botSessionStartProfits.current
      }
    };

    const previousUser = { ...user };
    isInternalUpdate.current = true;
    setUser(updatedUser);
    localStorage.setItem('preocrypto_user', JSON.stringify(updatedUser));
    setUsers(prev => prev.map(u => u.id === user.id ? updatedUser : u));

    setTimeout(() => { isInternalUpdate.current = false; }, 3000);

    if (isSupabaseConfigured()) {
      try {
        const updatePayload = {
          scalping_active: updatedBots.scalping,
          trend_active: updatedBots.trend,
          ai_active: updatedBots.ai,
          custom_active: updatedBots.custom,
          bot_stats: {
            ...(user.botStats || {}),
            active_states: {
              ...(user.botStats?.active_states || {}),
              vortex: updatedBots.vortex,
              orbit: updatedBots.orbit,
              starlight: updatedBots.starlight,
              galaxy: updatedBots.galaxy,
              nova: updatedBots.nova,
              wizard1: updatedBots.wizard1,
              wizard2: updatedBots.wizard2,
              active_custom_ids: updatedActiveCustomBotIds
            },
            configs: updatedConfigs,
            session_start_profits: botSessionStartProfits.current
          },
          updated_at: new Date().toISOString()
        };

        const session = await getSafeSession();
        const response = await fetch('/api/bot/toggle', {
          method: 'POST',
          headers: { 
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${session?.access_token}`
          },
          body: JSON.stringify({
            userId: user.id,
            botId,
            active: isActivating,
            updatePayload
          })
        });

        if (!response.ok) {
          const contentType = response.headers.get('content-type');
          if (contentType && contentType.includes('application/json')) {
            const errorData = await response.json();
            throw new Error(errorData.error || 'Failed to toggle bot');
          } else {
            const errorText = await response.text();
            console.error('[Bot-Flow] API Error (Non-JSON):', errorText);
            throw new Error(`Server returned an unexpected response (Status ${response.status}). Please refresh and try again.`);
          }
        }

        console.log(`[Bot-Flow] BOT_START_REQUEST_RESULT: SUCCESS for ${botId}`);
        console.log(`[Bot-Flow] BOT_EXECUTION_INITIALIZATION_STARTED: ${botId}`);
        
        // Trigger manual simulation run to start the bot immediately
        if (isActivating) {
          fetch('/api/bot/simulate-now', {
            method: 'POST',
            headers: { 
              'Content-Type': 'application/json',
              'Authorization': `Bearer ${session?.access_token}`
            }
          })
          .then(() => {
            // Force a sync shortly after triggering simulation to pick up the first logs
            setTimeout(() => syncWithSupabase(undefined, true), 3000);
            setTimeout(() => syncWithSupabase(undefined, true), 8000);
          })
          .catch(err => console.warn('[Bot-Flow] Manual simulation trigger failed:', err));
        }

        console.log(`[Bot-Flow] BOT_EXECUTION_STARTED: ${botId}`);
        console.log(`[Bot-Flow] BOT_EXECUTION_CYCLE_STARTED: ${botId}`);
      } catch (err) {
        console.error('Failed to toggle bot via API:', err);
        // Revert local state on failure
        setUser(previousUser);
        setUsers(prev => prev.map(u => u.id === user.id ? previousUser : u));
        
        const errMsg = err instanceof Error ? err.message : 'Connection failed. Please check your internet and DNS settings.';
        alert(`Failed to start bot: ${errMsg}`);
      }
    }
  };

  const updateBotConfig = async (botId: string, coin: string, timeframe: string, stake?: number, targetProfit?: number) => {
    if (!user) return;
    
    const finalStake = stake !== undefined ? Math.min(stake, 50000) : undefined;
    const updatedConfigs = {
      ...(user.botConfigs || {}),
      [botId]: { coin, timeframe, stake: finalStake, targetProfit }
    };

    const updatedUser = {
      ...user,
      botConfigs: updatedConfigs
    };

    isInternalUpdate.current = true;
    setTimeout(() => { isInternalUpdate.current = false; }, 3000);
    setUser(updatedUser);
    setUsers(prev => prev.map(u => u.id === user.id ? updatedUser : u));

    // Clear flag after delay
    setTimeout(() => {
      isInternalUpdate.current = false;
    }, 3000);

    if (isSupabaseConfigured()) {
      try {
        const updatePayload = {
          bot_stats: {
            ...(user.botStats || {}),
            configs: updatedConfigs
          },
          updated_at: new Date().toISOString()
        };

        const { data: existing } = await supabase.from('bot_settings').select('id').eq('user_id', user.id).maybeSingle();
        
        if (!existing) {
          await supabase.from('bot_settings').insert({ ...updatePayload, user_id: user.id });
        } else {
          await supabase.from('bot_settings').update(updatePayload).eq('user_id', user.id);
        }
      } catch (err) {
        console.error('Failed to update bot config in Supabase:', err);
      }
    }
  };

  const updateBotGlobalSettings = async (stake: number, targetPercentage: number) => {
    if (!user) return;
    
    const finalStake = Math.min(stake, 50000);
    
    // Also update individual bot configs that are currently using the default stake
    // to ensure they follow the global setting immediately
    const currentConfigs = { ...(user.botConfigs || {}) };
    const updatedConfigs: Record<string, any> = { ...currentConfigs };
    
    Object.keys(updatedConfigs).forEach(botId => {
      // If stake matches current global stake or is missing, update it to the new one
      if (updatedConfigs[botId].stake === user.botStake || !updatedConfigs[botId].stake) {
        updatedConfigs[botId] = {
          ...updatedConfigs[botId],
          stake: finalStake,
          targetProfit: targetPercentage
        };
      }
    });

    const updatedUser = { 
      ...user, 
      botStake: finalStake, 
      targetProfitPercentage: targetPercentage,
      botConfigs: updatedConfigs
    };

    isInternalUpdate.current = true;
    setTimeout(() => { isInternalUpdate.current = false; }, 3000);
    setUser(updatedUser);
    setUsers(prev => prev.map(u => u.id === user.id ? updatedUser : u));

    if (isSupabaseConfigured()) {
      try {
        const updatePayload = {
          bot_stake: stake,
          target_profit_percentage: targetPercentage,
          bot_stats: {
            ...(user.botStats || {}),
            configs: updatedConfigs
          },
          updated_at: new Date().toISOString()
        };

        const { data: existing } = await supabase.from('bot_settings').select('id').eq('user_id', user.id).maybeSingle();
        
        if (!existing) {
          await supabase.from('bot_settings').insert({ ...updatePayload, user_id: user.id });
        } else {
          await supabase.from('bot_settings').update(updatePayload).eq('user_id', user.id);
        }
      } catch (err) {
        console.error('Failed to update bot global settings in Supabase:', err);
      }
    }
  };

  const addBotProfit = async (amount: number, botId?: string, log?: string) => {
    // ALWAYS use the latest user data from Ref for calculations to avoid stale closure issues
    const currentUser = userRef.current;
    if (!currentUser) return;
    
    const finalAmount = amount;
    const isReal = currentUser.activeAccount === 'REAL';
    const balanceKey = isReal ? 'realBalance' : 'demoBalance';
    const currentBalance = currentUser[balanceKey];

    const newLogObj = log && botId ? {
      botId,
      message: log,
      timestamp: Date.now()
    } : log;

    // Safety: Auto-stop bot if balance is below stake
    const botStake = botId ? (currentUser.botConfigs?.[botId]?.stake || 10) : 10;
    if (currentBalance < botStake) {
      // Only deactivate the specific bot that has insufficient balance
      let updatedBots = { ...currentUser.bots };
      let updatedActiveCustomBotIds = [...(currentUser.activeCustomBotIds || [])];

      if (botId) {
        if (botId in updatedBots) {
          updatedBots[botId as keyof typeof updatedBots] = false;
        } else {
          updatedActiveCustomBotIds = updatedActiveCustomBotIds.filter(id => id !== botId);
        }
      }
      
      if (isSupabaseConfigured()) {
        const currentStats = currentUser.botStats || {};
        const updatedStats = {
          ...currentStats,
          active_states: {
            ...(currentStats.active_states || {}),
            [botId || 'custom']: false,
          }
        };

        await supabase.from('bot_settings').update({
          [`${botId}_active`]: false,
          bot_stats: updatedStats,
          updated_at: new Date().toISOString()
        }).eq('user_id', currentUser.id);
      }
      
      setUser(prev => prev ? { ...prev, bots: updatedBots, activeCustomBotIds: updatedActiveCustomBotIds } : null);
      
      window.dispatchEvent(new CustomEvent('trade-closed', {
        detail: {
          title: 'Bot Deactivated',
          message: `Trading bot ${botId || ''} has been stopped because your balance ($${currentBalance.toFixed(2)}) is insufficient for the set stake ($${botStake.toFixed(2)}).`,
          type: 'warning'
        }
      }));
      return;
    }

    // Pre-calculate for Supabase using latest REF data
    const newBalanceDB = Math.max(MIN_BALANCE_AFTER_LOSS, Number((currentBalance + finalAmount).toFixed(2)));
    const randomCoin = CRYPTO_LIST[Math.floor(Math.random() * CRYPTO_LIST.length)];
    const entryPrice = randomCoin.basePrice * (0.95 + Math.random() * 0.1);

    const updatedLogsDB = newLogObj ? [newLogObj, ...(currentUser.botLogs || [])].slice(0, 50) : (currentUser.botLogs || []);
    
    // Set internal update flag for a short window during profit update
    isInternalUpdate.current = true;
    setTimeout(() => {
      isInternalUpdate.current = false;
    }, 2000);
    
    const calculatedUpdatedStatsDB = {
      ...(currentUser.botStats || {}),
      ...(botId ? {
        [botId]: {
          profit: Number(((currentUser.botStats?.[botId]?.profit || 0) + finalAmount).toFixed(2)),
          trades: (currentUser.botStats?.[botId]?.trades || 0) + 1
        }
      } : {})
    };

    if (isSupabaseConfigured()) {
      try {
        const { data: u } = await supabase.from('users').select('total_profit_real, total_profit_demo, daily_profit_real, daily_profit_demo, daily_trades_real, daily_trades_demo').eq('id', currentUser.id).single();
        if (u) {
          const newTotal = Number((Number(isReal ? u.total_profit_real : u.total_profit_demo) + finalAmount).toFixed(2));
          const newDaily = Number((Number(isReal ? u.daily_profit_real : u.daily_profit_demo) + finalAmount).toFixed(2));
          const newDailyTrades = (Number(isReal ? u.daily_trades_real : u.daily_trades_demo) || 0) + 1;
          
          await supabase.from('users').update({
            [isReal ? 'real_balance' : 'demo_balance']: newBalanceDB,
            [isReal ? 'total_profit_real' : 'total_profit_demo']: newTotal,
            [isReal ? 'daily_profit_real' : 'daily_profit_demo']: newDaily,
            [isReal ? 'daily_trades_real' : 'daily_trades_demo']: newDailyTrades
          }).eq('id', currentUser.id);
        } else {
          await supabase.from('users').update({
            [isReal ? 'real_balance' : 'demo_balance']: newBalanceDB
          }).eq('id', currentUser.id);
        }

        await supabase.from('bot_settings').update({
          bot_logs: updatedLogsDB,
          bot_stats: calculatedUpdatedStatsDB,
          updated_at: new Date().toISOString()
        }).eq('user_id', currentUser.id);
        
        await supabase.from('trades').insert({
          user_id: currentUser.id,
          coin: 'BOT',
          amount: Math.abs(amount),
          type: finalAmount >= 0 ? 'BUY' : 'SELL',
          price: entryPrice,
          status: 'CLOSED',
          profit: finalAmount,
          account_type: currentUser.activeAccount,
          timestamp: new Date().toISOString(),
          duration: 0,
          source: 'BOT'
        });
      } catch (err) {
        console.error('Bot Sync Error:', err);
      }
    }

    // Update state functionally to ensure immediate UI feedback and consistency
    setUser(prev => {
      if (!prev) return null;
      
      const isRealAccount = prev.activeAccount === 'REAL';
      const bKey = isRealAccount ? 'realBalance' : 'demoBalance';
      const freshBalance = Number((prev[bKey] + finalAmount).toFixed(2));
      const finalBalance = Math.max(MIN_BALANCE_AFTER_LOSS, freshBalance);
      
      const currentStats = prev.botStats || {
        scalping: { profit: 0, trades: 0 },
        trend: { profit: 0, trades: 0 },
        ai: { profit: 0, trades: 0 },
        custom: { profit: 0, trades: 0 }
      };

      const newStats = {
        ...currentStats,
        ...(botId ? {
          [botId]: {
            profit: Number(((currentStats[botId as keyof typeof currentStats]?.profit || 0) + finalAmount).toFixed(2)),
            trades: (currentStats[botId as keyof typeof currentStats]?.trades || 0) + 1
          }
        } : {})
      };

      const newTradeEntry: Trade = {
        id: Math.random().toString(36).substr(2, 9),
        coin: 'BOT',
        amount: Math.abs(amount),
        type: finalAmount >= 0 ? 'BUY' : 'SELL',
        price: entryPrice,
        status: 'CLOSED',
        profit: finalAmount,
        accountType: prev.activeAccount,
        timestamp: Date.now(),
        duration: 0,
        source: 'BOT'
      };

      return {
        ...prev,
        [bKey]: finalBalance,
        profit: Number(((prev.profit || 0) + finalAmount).toFixed(2)),
        dailyProfit: Number(((prev.dailyProfit || 0) + finalAmount).toFixed(2)),
        dailyTrades: (prev.dailyTrades || 0) + 1,
        totalProfitReal: isRealAccount ? Number(((prev.totalProfitReal || 0) + finalAmount).toFixed(2)) : prev.totalProfitReal,
        totalProfitDemo: !isRealAccount ? Number(((prev.totalProfitDemo || 0) + finalAmount).toFixed(2)) : prev.totalProfitDemo,
        dailyProfitReal: isRealAccount ? Number(((prev.dailyProfitReal || 0) + finalAmount).toFixed(2)) : prev.dailyProfitReal,
        dailyProfitDemo: !isRealAccount ? Number(((prev.dailyProfitDemo || 0) + finalAmount).toFixed(2)) : prev.dailyProfitDemo,
        dailyTradesReal: isRealAccount ? (prev.dailyTradesReal || 0) + 1 : prev.dailyTradesReal,
        dailyTradesDemo: !isRealAccount ? (prev.dailyTradesDemo || 0) + 1 : prev.dailyTradesDemo,
        botStats: newStats,
        botLogs: newLogObj ? [newLogObj, ...(prev.botLogs || [])].slice(0, 50) : (prev.botLogs || []),
        trades: [newTradeEntry, ...(prev.trades || [])]
      };
    });

    setUsers(prev => prev.map(u => {
      if (u.id !== currentUser.id) return u;
      
      const isRealAccount = u.activeAccount === 'REAL';
      const bKey = isRealAccount ? 'realBalance' : 'demoBalance';
      const freshBalance = Number((u[bKey] + finalAmount).toFixed(2));
      const finalBalance = Math.max(MIN_BALANCE_AFTER_LOSS, freshBalance);
      
      const currentStats = u.botStats || {
        scalping: { profit: 0, trades: 0 },
        trend: { profit: 0, trades: 0 },
        ai: { profit: 0, trades: 0 },
        custom: { profit: 0, trades: 0 }
      };

      const newStats = {
        ...currentStats,
        ...(botId ? {
          [botId]: {
            profit: Number(((currentStats[botId as keyof typeof currentStats]?.profit || 0) + finalAmount).toFixed(2)),
            trades: (currentStats[botId as keyof typeof currentStats]?.trades || 0) + 1
          }
        } : {})
      };

      return {
        ...u,
        [bKey]: finalBalance,
        profit: Number(((u.profit || 0) + finalAmount).toFixed(2)),
        dailyProfit: Number(((u.dailyProfit || 0) + finalAmount).toFixed(2)),
        totalProfitReal: isRealAccount ? Number(((u.totalProfitReal || 0) + finalAmount).toFixed(2)) : u.totalProfitReal,
        totalProfitDemo: !isRealAccount ? Number(((u.totalProfitDemo || 0) + finalAmount).toFixed(2)) : u.totalProfitDemo,
        dailyProfitReal: isRealAccount ? Number(((u.dailyProfitReal || 0) + finalAmount).toFixed(2)) : u.dailyProfitReal,
        dailyProfitDemo: !isRealAccount ? Number(((u.dailyProfitDemo || 0) + finalAmount).toFixed(2)) : u.dailyProfitDemo,
        botStats: newStats,
        botLogs: newLogObj ? [newLogObj, ...(u.botLogs || [])].slice(0, 50) : (u.botLogs || []),
        trades: [{
          id: Math.random().toString(36).substr(2, 9),
          coin: 'BOT',
          amount: Math.abs(amount),
          type: finalAmount >= 0 ? 'BUY' : 'SELL',
          price: entryPrice,
          status: 'CLOSED',
          profit: finalAmount,
          accountType: u.activeAccount,
          timestamp: Date.now(),
          duration: 0
        }, ...(u.trades || [])]
      };
    }));
  };

  // Admin Functions
  const getAllUsers = async (searchQuery?: string) => {
    const isMasterAdmin = ['wren20688@gmail.com', 'josphatndungu1022@gmail.com'].includes((user?.email || '').toLowerCase());
    
    if (isSupabaseConfigured() && (isMasterAdmin || user?.role === 'admin')) {
      try {
        const session = await getSafeSession();
        const response = await axios.get('/api/admin/users', {
          params: { searchQuery },
          headers: { Authorization: `Bearer ${session?.access_token}` }
        });

        if (response.status === 200) {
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
            total_deposits: 0, // Calculated in component
            total_withdrawals: 0
          }));
        }
      } catch (err) {
        console.error('Error fetching users via API:', err);
      }
    }

    // Local fallback
    return users.map(u => ({
      id: u.id,
      username: u.username,
      email: u.email,
      role: u.role,
      real_balance: u.realBalance,
      demo_balance: u.demoBalance,
      verificationStatus: u.verificationStatus,
      active_account: u.activeAccount,
      created_at: new Date(u.createdAt).toISOString()
    }));
  };

  const getAllTransactions = async (searchQuery?: string) => {
    const isMasterAdmin = ['wren20688@gmail.com', 'josphatndungu1022@gmail.com'].includes((user?.email || '').toLowerCase());
    if (!isSupabaseConfigured() || (!isMasterAdmin && user?.role !== 'admin')) return [];

    try {
      const session = await getSafeSession();
      const response = await axios.get('/api/admin/transactions', {
        params: { searchQuery },
        headers: { Authorization: `Bearer ${session?.access_token}` }
      });

      if (response.status === 200) {
        return response.data;
      }
    } catch (err) {
      console.error('Error fetching transactions via API:', err);
    }
    return [];
  };

  const updateTransactionStatus = async (transactionId: string, status: 'completed' | 'rejected') => {
    if (!isSupabaseConfigured() || user?.role !== 'admin') return false;
    
    // 1. Fetch transaction with service-role level integrity if possible, but at least fresh
    const { data: trans, error: fetchError } = await supabase
      .from('transactions')
      .select('*')
      .eq('id', transactionId)
      .single();
      
    if (fetchError || !trans) return false;
    if (trans.status === status) return true; // Already processed
    
    // 2. Perform atomic update to prevent race conditions
    // For deposits being completed, we use the atomic RPC exclusively to handle both status and balance
    if (status === 'completed' && trans.type === 'DEPOSIT') {
      const { data: rpcResult, error: rpcError } = await supabase.rpc('increment_balance_v2', {
        t_id: transactionId,
        u_id: trans.user_id,
        amount: Number(trans.amount)
      });
      
      if (rpcError) {
        console.error('Error in balance increment RPC:', rpcError);
        return false;
      }
      return rpcResult;
    }

    // For other cases, use standard update with safety check
    const { data: updatedTxs, error: updateError } = await supabase
      .from('transactions')
      .update({ status })
      .eq('id', transactionId)
      .not('status', 'in', '("completed","rejected","success","successful")')
      .select();

    if (updateError || !updatedTxs || updatedTxs.length === 0) {
      console.warn('Transaction already finalized or update failed.');
      return false;
    }

    // 3. Handle rejected withdrawal balance return
    if (status === 'rejected' && trans.type === 'WITHDRAW') {
      // Return funds for rejected withdrawal
      await supabase.rpc('increment_balance', {
        user_id: trans.user_id,
        amount: Number(trans.amount)
      });
    }
    
    return true;
  };

  const getGlobalStats = async () => {
    const isMasterAdmin = ['wren20688@gmail.com', 'josphatndungu1022@gmail.com'].includes((user?.email || '').toLowerCase());
    if (!isSupabaseConfigured() || !isMasterAdmin) return { totalDeposited: 0, userCount: 0 };
    
    try {
      const session = await getSafeSession();
      const response = await axios.get('/api/admin/stats', {
        headers: { Authorization: `Bearer ${session?.access_token}` }
      });

      if (response.status === 200) {
        return response.data;
      }
    } catch (err) {
      console.error('Error fetching stats via API:', err);
    }
    return { totalDeposited: 0, userCount: 0 };
  };

  const updateUserBalance = async (userId: string, amount: number, type: 'REAL' | 'DEMO') => {
    const safeAmount = Math.max(0, Number(amount) || 0);
    const field = type === 'REAL' ? 'real_balance' : 'demo_balance';
    const balanceKey = type === 'REAL' ? 'realBalance' : 'demoBalance';

    if (isSupabaseConfigured()) {
      if (user?.role !== 'admin') return false;
      
      try {
        const session = await getSafeSession();
        const response = await axios.post('/api/admin/update-user', {
          userId,
          updates: { [field]: safeAmount }
        }, {
          headers: { Authorization: `Bearer ${session?.access_token}` }
        });

        if (response.status !== 200) throw new Error(response.data.error);
      } catch (error: any) {
        console.error('Error updating balance via API:', error.response?.data?.error || error.message);
        // Fallback to direct update if API fails (might be missing service role key)
        const { error: directError } = await supabase.from('users').update({ [field]: safeAmount }).eq('id', userId);
        if (directError) {
          console.error('Direct update also failed:', directError);
          return false;
        }
      }
    }

    // Local update for immediate reflection
    // We update both snake_case and camelCase to be safe, as different parts of the app might use different formats
    setUsers(prev => prev.map(u => u.id === userId ? { 
      ...u, 
      [field]: safeAmount,
      [balanceKey]: safeAmount 
    } : u));
    
    // If updating the current logged-in user (the admin themselves)
    if (user?.id === userId) {
      setUser(prev => prev ? { ...prev, [balanceKey]: safeAmount } : null);
    }
    
    return true;
  };

  const updateWizardPassword = async (userId: string, password: string) => {
    if (isSupabaseConfigured()) {
      try {
        await supabase.from('users').update({ wizard_password: password }).eq('id', userId);
        setUsers(prev => prev.map(u => u.id === userId ? { ...u, wizard_password: password, wizardPassword: password } : u));
        if (user?.id === userId) {
          setUser(prev => prev ? { ...prev, wizardPassword: password } : null);
        }
        return true;
      } catch (err) {
        console.error('Error updating wizard password:', err);
        return false;
      }
    }
    return false;
  };

  const updateUserRole = async (userId: string, role: 'user' | 'marketer' | 'admin') => {
    if (!isSupabaseConfigured() || user?.role !== 'admin') return false;
    
    const updates: any = { role };
    // Auto-verify marketers
    if (role === 'marketer') {
      updates.verification_status = 'verified';
    }

    try {
      const session = await getSafeSession();
      const response = await axios.post('/api/admin/update-user', {
        userId,
        updates
      }, {
        headers: { Authorization: `Bearer ${session?.access_token}` }
      });

      if (response.status !== 200) throw new Error(response.data.error);
    } catch (error: any) {
      console.error('Error updating role via API:', error.response?.data?.error || error.message);
      // Fallback to direct update
      const { error: directError } = await supabase.from('users').update(updates).eq('id', userId);
      if (directError) {
        console.error('Direct update also failed:', directError);
        return false;
      }
    }

    // Local update for immediate reflection
    setUsers(prev => prev.map(u => u.id === userId ? { 
      ...u, 
      role,
      verificationStatus: role === 'marketer' ? 'verified' : u.verificationStatus
    } : u));

    // If updating the current logged-in user
    if (user?.id === userId) {
      setUser(prev => prev ? { ...prev, role } : null);
    }

    return true;
  };

  const updateUserVerificationStatus = async (userId: string, status: 'verified' | 'rejected' | 'not_verified') => {
    if (!isSupabaseConfigured() || user?.role !== 'admin') return false;
    
    try {
      const session = await getSafeSession();
      const response = await axios.post('/api/admin/update-user', {
        userId,
        updates: { verification_status: status }
      }, {
        headers: { Authorization: `Bearer ${session?.access_token}` }
      });

      if (response.status !== 200) throw new Error(response.data.error);
    } catch (error: any) {
      console.warn('Direct fallback for verification status update...');
      const { error: directError } = await supabase.from('users').update({ verification_status: status }).eq('id', userId);
      if (directError) {
        console.error('Error updating verification status:', directError);
        return false;
      }
    }

    setUsers(prev => prev.map(u => u.id === userId ? { ...u, verificationStatus: status } : u));
    if (user?.id === userId) {
      setUser(prev => prev ? { ...prev, verificationStatus: status } : null);
    }
    return true;
  };

  const checkDepositSuspension = useCallback(async (): Promise<DepositSuspensionStatus | null> => {
    if (!user?.id) return null;
    try {
      const response = await axios.get(`/api/deposit/status/${user.id}`);
      const data = response.data;
      if (data && data.success) {
        const until = data.suspended && data.suspendedUntil ? Number(data.suspendedUntil) : null;
        setUser(prev => prev ? { ...prev, depositSuspendedUntil: until } : null);
        return {
          suspended: Boolean(data.suspended && until && until > Date.now()),
          suspendedUntil: until,
          remainingMs: Number(data.remainingMs || 0),
          failedAttempts: Number(data.failedAttempts || 0),
          message: data.message || null
        };
      }
      return null;
    } catch (error: any) {
      console.warn('[Deposit-Guard] Error fetching deposit status:', error.message);
      return null;
    }
  }, [user?.id]);

  const processDeposit = async (amountUsd: number, phone?: string, onSdkError?: (msg: string) => void, onSdkSuccess?: (data: any) => void, onSdkCancel?: (msg?: string) => void) => {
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
      console.log('[PayHero] Initiating M-Pesa STK Push...');
      const response = await axios.post('/api/payhero/stk-push', {
        amount: amountUsd,
        userId: user.id,
        phone: phone || user.phone,
        customer_name: user.name || user.email || 'Trader'
      });

      console.log('[PayHero] Backend Response:', response.data);

      if (response.data.success) {
        const reference = response.data.query_reference || response.data.payhero_reference || response.data.reference || response.data.external_reference;
        
        // Refresh data so the pending transaction appears in history immediately
        await refreshData();
        
        return reference;
      }
      
      const errorMsg = response.data.message || response.data.error || 'Failed to initiate M-Pesa payment';
      throw new Error(errorMsg);
    } catch (error: any) {
      const errorData = error.response?.data;
      if (errorData && typeof errorData === 'object' && errorData.suspended) {
        const until = Number(errorData.suspendedUntil || 0);
        const remainingMs = Number(errorData.remainingMs || Math.max(0, until - Date.now()));
        if (until > Date.now()) {
          setUser(prev => prev ? { ...prev, depositSuspendedUntil: until } : null);
        }
        const suspError: any = new Error(errorData.error || errorData.message || formatDepositSuspensionMessage(remainingMs));
        suspError.suspended = true;
        suspError.suspendedUntil = until || null;
        suspError.remainingMs = remainingMs;
        throw suspError;
      }

      const serverError = typeof errorData === 'object' ? (errorData.message || errorData.error || errorData.details) : null;
      const errorMsg = serverError || error.message || 'Failed to initiate M-Pesa payment';
      
      console.error('[PayHero] Initiation Error Detail:', error.response?.status, errorData);
      throw new Error(errorMsg);
    }
  };

  const refreshData = useCallback(async () => {
    await syncWithSupabase();
  }, [syncWithSupabase]);

  const checkPaymentStatus = async (transaction_id: string) => {
    try {
      const response = await axios.get(`/api/payhero/verify/${transaction_id}`);
      return response.data;
    } catch (error: any) {
      console.error('[PayHero] Error checking payment status:', error.message);
      return null;
    }
  };

  const submitVerification = async (docs: User['verificationDocuments']) => {
    if (!user) return;
    
    isInternalUpdate.current = true;
    setTimeout(() => { isInternalUpdate.current = false; }, 3000);

    const now = Date.now();
    if (isSupabaseConfigured()) {
      await supabase.from('users').update({
        verification_status: 'pending',
        verification_documents: docs,
        verification_submitted_at: now
      }).eq('id', user.id);
    }

    setUser(prev => prev ? {
      ...prev,
      verificationStatus: 'pending',
      verificationSubmittedAt: now,
      verificationDocuments: docs
    } : null);
  };

  const importBot = async (config: { name: string, strategy: string, risk: string, currency: string }) => {
    if (!user) return null;
    
    const newBot = {
      id: `custom-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
      ...config,
      createdAt: Date.now()
    };
    
    const updatedCustomBots = [...(user.customBots || []), newBot];
    
    if (isSupabaseConfigured()) {
      await supabase.from('bot_settings').upsert({
        user_id: user.id,
        bot_stats: {
          ...(user.botStats || {}),
          custom_bots: updatedCustomBots
        },
        updated_at: new Date().toISOString()
      });
    }
    
    setUser(prev => prev ? {
      ...prev,
      customBots: updatedCustomBots
    } : null);

    return newBot;
  };
  
  const updateProfile = async (updates: Partial<Pick<User, 'username' | 'email' | 'phone' | 'avatar'>>) => {
    if (!user) return;
    
    isInternalUpdate.current = true;
    setTimeout(() => { isInternalUpdate.current = false; }, 3000);

    const updatedUser = { ...user, ...updates };
    setUser(updatedUser);
    setUsers(prev => prev.map(u => u.id === user.id ? updatedUser : u));

    if (isSupabaseConfigured()) {
      try {
        await supabase.from('users').update(updates).eq('id', user.id);
      } catch (err) {
        console.error('Failed to update profile in Supabase:', err);
      }
    }
  };

  // Bot Simulation is now handled server-side in app.ts for persistence and unauthorized stop prevention
  // Dark mode persistence
  const [isDarkMode, setIsDarkMode] = useState(() => {
    const saved = localStorage.getItem('preocrypto_theme');
    return saved ? saved === 'dark' : true;
  });

  useEffect(() => {
    const theme = isDarkMode ? 'dark' : 'light';
    localStorage.setItem('preocrypto_theme', theme);
    
    const themeColor = isDarkMode ? '#020617' : '#ffffff';
    const statusBarStyle = isDarkMode ? 'black' : 'default';
    
    if (isDarkMode) {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }

    // Force body background update
    document.body.style.backgroundColor = themeColor;

    // Update meta tags using robust selector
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
    const saved = localStorage.getItem('preocrypto_indicators');
    try {
      return saved ? JSON.parse(saved) : { rsi: true, ma: false, ema: false, fibonacci: false };
    } catch {
      return { rsi: true, ma: false, ema: false, fibonacci: false };
    }
  });

  useEffect(() => {
    localStorage.setItem('preocrypto_indicators', JSON.stringify(indicators));
  }, [indicators]);

  const [chartType, setChartType] = useState<ChartType>(() => {
    const saved = localStorage.getItem('preocrypto_chart_type');
    return (saved as ChartType) || 'AREA';
  });

  const [timeframe, setTimeframe] = useState<Timeframe>(() => {
    const saved = localStorage.getItem('preocrypto_timeframe');
    return (saved as Timeframe) || '1M';
  });

  useEffect(() => {
    localStorage.setItem('preocrypto_chart_type', chartType);
  }, [chartType]);

  useEffect(() => {
    localStorage.setItem('preocrypto_timeframe', timeframe);
  }, [timeframe]);

  // Sync settings to Cloud (Supabase)
  useEffect(() => {
    if (!user || !isSupabaseConfigured()) return;

    const syncSettings = async () => {
      try {
        await supabase.from('users').update({
          preferred_indicators: indicators,
          preferred_chart_type: chartType,
          preferred_timeframe: timeframe
        }).eq('id', user.id);
      } catch (err) {
        console.error('Failed to sync chart settings to cloud:', err);
      }
    };

    // Debounce cloud sync to avoid rapid API calls
    const timeout = setTimeout(syncSettings, 2000);
    return () => clearTimeout(timeout);
  }, [user?.id, indicators, chartType, timeframe]);

  const [deferredPrompt, setDeferredPrompt] = useState<any>(null);
  const [isInstalling, setIsInstalling] = useState(false);
  const [isInstallBannerDismissed, setIsInstallBannerDismissed] = useState(() => {
    return localStorage.getItem('preocrypto_install_dismissed') === 'true';
  });

  useEffect(() => {
    const handleBeforeInstallPrompt = (e: any) => {
      console.log('[PWA] beforeinstallprompt event fired! Manifest is valid and ready for immediate install.');
      e.preventDefault();
      setDeferredPrompt(e);
      setIsInstalling(false); // Reset in case we were stuck
    };

    const handleAppInstalled = () => {
      console.log('[PWA] App installed successfully');
      setDeferredPrompt(null);
      setIsInstalling(false);
      
      // Visual feedback
      const notification = document.createElement('div');
      notification.className = 'fixed bottom-20 left-1/2 -translate-x-1/2 z-[9999] bg-blue-600 text-white px-6 py-3 rounded-full shadow-2xl font-bold animate-bounce flex items-center gap-2';
      notification.innerHTML = '<span>🚀</span> PreoCryptoFX Installed!';
      document.body.appendChild(notification);
      setTimeout(() => notification.remove(), 4000);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.addEventListener('appinstalled', handleAppInstalled);
    
    // Check if already installed
    if (window.matchMedia('(display-mode: standalone)').matches || (window.navigator as any).standalone) {
      console.log('[PWA] App is running in standalone mode');
    }

    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
      window.removeEventListener('appinstalled', handleAppInstalled);
    };
  }, []);

  const installApp = async () => {
    console.log('[PWA] Attempting immediate install. State:', { 
      hasPrompt: !!deferredPrompt, 
      isStandalone: window.matchMedia('(display-mode: standalone)').matches || (window.navigator as any).standalone 
    });
    
    if (window.matchMedia('(display-mode: standalone)').matches || (window.navigator as any).standalone) {
      alert('PreoCryptoFX is already installed and ready on your home screen.');
      return;
    }

    if (deferredPrompt) {
      try {
        setIsInstalling(true);
        console.log('[PWA] Triggering native install prompt...');
        await deferredPrompt.prompt();
        const { outcome } = await deferredPrompt.userChoice;
        console.log('[PWA] Install prompt outcome:', outcome);
        
        if (outcome === 'accepted') {
          console.log('[PWA] User accepted the installation');
        } else {
          console.log('[PWA] User declined the installation');
        }
        setIsInstalling(false);
        setDeferredPrompt(null); 
      } catch (err) {
        console.error('[PWA] Critical error during install:', err);
        setIsInstalling(false);
      }
    } else {
      // Logic for when the browser hasn't fired the event yet
      const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) && !(window as any).MSStream;
      if (isIOS) {
        alert('iOS Installation: Tap the "Share" button in Safari and select "Add to Home Screen" to install PreoCryptoFX.');
      } else {
        setIsInstalling(true);
        // Sometimes Chrome needs a moment or a second click
        console.warn('[PWA] Native prompt not yet available. This usually happens if the manifest hasn\'t finished loading or the browser requires more user interaction.');
        
        // Final fallback alert if we really can't trigger it
        setTimeout(() => {
          if (!deferredPrompt) {
            setIsInstalling(false);
            alert('Installing PreoCryptoFX: Your browser is preparing the setup. Please click "Install" again in 2 seconds, or use your browser menu (⋮) and select "Install App".');
          }
        }, 1000);
      }
    }
  };

  const dismissInstallBanner = () => {
    setIsInstallBannerDismissed(true);
    localStorage.setItem('preocrypto_install_dismissed', 'true');
  };

  return {
    user,
    setUser,
    isDarkMode,
    setIsDarkMode,
    toggleDarkMode: () => setIsDarkMode(prev => !prev),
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
    updateGlobalWizardPasswords
  };
}
