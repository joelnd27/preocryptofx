import express from 'express';
import axios from 'axios';
import crypto from 'crypto';
import { createClient } from '@supabase/supabase-js';
import { GoogleGenAI } from '@google/genai';
import dotenv from 'dotenv';
import cors from 'cors';

dotenv.config();

// Move constants to the top to avoid temporal dead zone issues
const CRYPTO_LIST = [
  { symbol: 'BTC', name: 'Bitcoin', basePrice: 65000 },
  { symbol: 'ETH', name: 'Ethereum', basePrice: 3500 },
  { symbol: 'USDT', name: 'Tether', basePrice: 1 },
  { symbol: 'BNB', name: 'BNB', basePrice: 580 },
  { symbol: 'SOL', name: 'Solana', basePrice: 145 },
  { symbol: 'XRP', name: 'XRP', basePrice: 0.62 },
  { symbol: 'ADA', name: 'Cardano', basePrice: 0.45 },
  { symbol: 'DOGE', name: 'Dogecoin', basePrice: 0.16 },
  { symbol: 'LTC', name: 'Litecoin', basePrice: 85 },
  { symbol: 'TRX', name: 'TRON', basePrice: 0.12 },
  { symbol: 'MATIC', name: 'Polygon', basePrice: 0.72 },
  { symbol: 'DOT', name: 'Polkadot', basePrice: 7.20 },
  { symbol: 'AVAX', name: 'Avalanche', basePrice: 38 },
  { symbol: 'SHIB', name: 'Shiba Inu', basePrice: 0.000027 },
  { symbol: 'LINK', name: 'Chainlink', basePrice: 18 },
  { symbol: 'ATOM', name: 'Cosmos', basePrice: 9.50 },
  { symbol: 'XMR', name: 'Monero', basePrice: 130 },
  { symbol: 'BCH', name: 'Bitcoin Cash', basePrice: 480 },
  { symbol: 'ETC', name: 'Ethereum Classic', basePrice: 32 },
  { symbol: 'FIL', name: 'Filecoin', basePrice: 9 },
];

const SERVER_ADMIN_EMAILS = (process.env.ADMIN_EMAILS || 'wren20688@gmail.com,josphatndungu1022@gmail.com,josphatndungu122@gmail.com')
  .split(',')
  .map(e => e.trim().toLowerCase())
  .filter(Boolean);
const SERVER_ADMIN_IDS = (process.env.ADMIN_IDS || '304020c9-3695-4f8f-85fe-9ee12eda8152')
  .split(',')
  .map(id => id.trim())
  .filter(Boolean);

function isAdminUser(authUser?: { id?: string; email?: string } | null, dbRole?: string | null): boolean {
  if (dbRole === 'admin') return true;
  if (!authUser) return false;
  const email = (authUser.email || '').toLowerCase();
  const id = authUser.id || '';
  return SERVER_ADMIN_EMAILS.includes(email) || SERVER_ADMIN_IDS.includes(id);
}

function parseCookies(req: express.Request): Record<string, string> {
  const header = req.headers.cookie;
  const cookies: Record<string, string> = {};
  if (!header) return cookies;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) {
      try {
        cookies[key] = decodeURIComponent(val);
      } catch {
        cookies[key] = val;
      }
    }
  }
  return cookies;
}

function isHttpsRequest(req: express.Request): boolean {
  const forwardedProto = String(req.headers['x-forwarded-proto'] || '').toLowerCase();
  const origin = String(req.headers.origin || '').toLowerCase();
  const referer = String(req.headers.referer || '').toLowerCase();
  return req.secure || forwardedProto.includes('https') || origin.startsWith('https://') || referer.startsWith('https://');
}

function setAuthCookies(req: express.Request, res: express.Response, accessToken: string, refreshToken?: string | null) {
  const secure = isHttpsRequest(req);
  const suffix = secure ? '; HttpOnly; Path=/; SameSite=None; Secure; Partitioned' : '; HttpOnly; Path=/; SameSite=Lax';
  const cookies: string[] = [
    `preo_at=${encodeURIComponent(accessToken)}; Max-Age=3600${suffix}`
  ];
  if (refreshToken) {
    cookies.push(`preo_rt=${encodeURIComponent(refreshToken)}; Max-Age=2592000${suffix}`);
  }
  res.setHeader('Set-Cookie', cookies);
}

function clearAuthCookies(req: express.Request, res: express.Response) {
  const secure = isHttpsRequest(req);
  const suffix = secure ? '; HttpOnly; Path=/; SameSite=None; Secure; Partitioned' : '; HttpOnly; Path=/; SameSite=Lax';
  res.setHeader('Set-Cookie', [
    `preo_at=; Max-Age=0${suffix}`,
    `preo_rt=; Max-Age=0${suffix}`
  ]);
}

const app = express();
app.set('trust proxy', true);
app.use(cors({
  origin: (_origin, callback) => callback(null, true),
  credentials: true
}));
app.use(express.json({
  verify: (req: any, _res, buf) => {
    req.rawBody = buf;
  }
}));
app.use(express.urlencoded({ extended: true }));

const router = express.Router();

// Request Logger (scrub sensitive headers/queries)
app.use((req, _res, next) => {
  console.log(`[App] ${new Date().toISOString()} ${req.method} ${req.path}`);
  next();
});

// Supabase Setup (strictly server-side)
const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '';
const supabaseAnonKey = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || '';
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY || '';

if (!supabaseUrl || (!supabaseAnonKey && !serviceRoleKey)) {
  console.warn('[Supabase] Missing database URL or key in environment');
}

const supabase = createClient(supabaseUrl || 'https://placeholder.supabase.co', supabaseAnonKey || serviceRoleKey || 'placeholder');
const supabaseAdmin = (supabaseUrl && serviceRoleKey) ? createClient(supabaseUrl, serviceRoleKey) : null;

async function getAuthenticatedUser(req: express.Request, res: express.Response): Promise<{ id: string; email?: string; user_metadata?: any } | null> {
  if (!supabaseUrl) return null;
  const authHeader = req.headers.authorization;
  const cookies = parseCookies(req);
  const bearerToken = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  const accessToken = bearerToken || cookies.preo_at || '';
  const refreshToken = cookies.preo_rt || '';

  if (accessToken) {
    try {
      const { data: { user }, error } = await Promise.race([
        supabase.auth.getUser(accessToken),
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error('Auth timeout')), 15000))
      ]);
      if (!error && user) {
        return user;
      }
    } catch {
      // Fall through to refresh token
    }
  }

  if (refreshToken) {
    try {
      const { data, error } = await supabase.auth.refreshSession({ refresh_token: refreshToken });
      if (!error && data.session?.user && data.session.access_token) {
        setAuthCookies(req, res, data.session.access_token, data.session.refresh_token);
        return data.session.user;
      }
    } catch {
      // Refresh failed
    }
  }

  return null;
}

async function requireAuth(req: express.Request, res: express.Response) {
  const user = await getAuthenticatedUser(req, res);
  if (!user) {
    res.status(401).json({ error: 'Authentication required' });
    return null;
  }
  return user;
}

async function requireAdmin(req: express.Request, res: express.Response) {
  const authUser = await requireAuth(req, res);
  if (!authUser) return null;

  let dbRole: string | null = null;
  if (supabaseAdmin) {
    const { data } = await supabaseAdmin.from('users').select('role').eq('id', authUser.id).maybeSingle();
    dbRole = data?.role || null;
  }

  const isConfigAdmin = isAdminUser(authUser, dbRole);
  if (!isConfigAdmin) {
    res.status(403).json({ error: 'Forbidden' });
    return null;
  }

  // If config admin but DB role is not 'admin', promote in DB automatically
  if (supabaseAdmin && dbRole !== 'admin' && isAdminUser(authUser)) {
    await supabaseAdmin.from('users').update({ role: 'admin', verification_status: 'verified' }).eq('id', authUser.id);
  }

  return authUser;
}

const sseClientsByUser = new Map<string, Set<express.Response>>();

function pushUserRealtimeEvent(userId: string, eventName: string, payload: any) {
  const clients = sseClientsByUser.get(userId);
  if (!clients || clients.size === 0) return;
  const serialized = `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const res of Array.from(clients)) {
    try {
      res.write(serialized);
    } catch {
      clients.delete(res);
    }
  }
}

router.get('/events', async (req, res) => {
  const authUser = await requireAuth(req, res);
  if (!authUser) return;

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  (res as any).flushHeaders?.();

  let clients = sseClientsByUser.get(authUser.id);
  if (!clients) {
    clients = new Set();
    sseClientsByUser.set(authUser.id, clients);
  }
  clients.add(res);
  res.write(`event: connected\ndata: ${JSON.stringify({ ok: true, ts: Date.now() })}\n\n`);

  const keepAlive = setInterval(() => {
    try {
      res.write(`: ping ${Date.now()}\n\n`);
    } catch {
      clearInterval(keepAlive);
    }
  }, 20000);

  req.on('close', () => {
    clearInterval(keepAlive);
    const set = sseClientsByUser.get(authUser.id);
    if (set) {
      set.delete(res);
      if (set.size === 0) sseClientsByUser.delete(authUser.id);
    }
  });
});

router.get('/bot/status', async (req, res) => {
  const admin = await requireAdmin(req, res);
  if (!admin) return;
  res.json({
    status: 'simulation_running',
    time: new Date().toISOString(),
    is_simulation_active: isSimulationRunning,
    last_simulation_time: lastSimulationTime,
    cycle_count: simulationCycleCount,
    active_user_count: activeUserIds.length
  });
});

router.post('/bot/simulate-now', async (req, res) => {
  const authUser = await requireAuth(req, res);
  if (!authUser) return;
  knownActiveBotUserIds.add(authUser.id);
  if (isSimulationRunning) {
    return res.json({ success: true, queued: true, message: 'Simulation cycle active' });
  }
  runBotSimulation();
  res.json({ success: true, message: 'Simulation triggered' });
});

if (!supabaseAdmin) {
  console.warn('[Supabase] SUPABASE_SERVICE_ROLE_KEY is missing. Admin operations will fail.');
} else {
  console.log('[Supabase] Admin client initialized successfully.');
  
  // Strict max-7s cycle-to-cycle bot loop (2.5s - 6.5s)
  console.log('[Bot-Sim] Initializing <=7s simulation loop...');
  
  const scheduleNextSimulation = () => {
    // Target cycle-to-cycle period strictly between 2.5s and 6.5s (max 7s)
    const targetPeriodMs = 2500 + Math.random() * 4000;
    setTimeout(async () => {
      const cycleStart = Date.now();
      try {
        await runBotSimulation();
      } catch (err) {
        console.error('[Bot-Sim] Loop Error:', err);
      } finally {
        const elapsed = Date.now() - cycleStart;
        const remainingWait = Math.max(500, targetPeriodMs - elapsed);
        setTimeout(() => {
          scheduleNextSimulation();
        }, remainingWait);
      }
    }, 50);
  };
  
  // Trigger first sweep shortly after startup
  setTimeout(() => {
    runBotSimulation().finally(() => scheduleNextSimulation());
  }, 1000);

  // Initialize Manual Trade Reconciler (Runs every 1 second to ensure no trade gets stuck)
  console.log('[Trade-Reconciler] Initializing manual trade monitor...');
  setInterval(async () => {
    try {
      await reconcileManualTrades();
    } catch (err) {
      console.error('[Trade-Reconciler] Loop Error:', err);
    }
  }, 1000);

  // Initialize Withdrawal Reconciler (Runs every 1 second to handle auto-completion)
  console.log('[Withdraw-Reconciler] Initializing withdrawal monitor...');
  setInterval(async () => {
    try {
      await reconcileWithdrawals();
    } catch (err) {
      console.error('[Withdraw-Reconciler] Loop Error:', err);
    }
  }, 1000);
}

let isReconcilingWithdrawals = false;
let isReconcilingTrades = false;
const blockedTradesCooldown = new Map<string, number>();
const withdrawalInFlight = new Set<string>();
const userBalanceLockQueues = new Map<string, Promise<void>>();
const userBotLockQueues = new Map<string, Promise<void>>();
const knownActiveBotUserIds = new Set<string>();
let lastFullBotScanAt = 0;

async function withUserBalanceLock<T>(userId: string, fn: () => Promise<T>): Promise<T> {
  const prev = userBalanceLockQueues.get(userId) || Promise.resolve();
  let release!: () => void;
  const next = new Promise<void>((resolve) => {
    release = resolve;
  });
  const chained = prev.then(() => next, () => next);
  userBalanceLockQueues.set(userId, chained);
  await prev;
  try {
    return await fn();
  } finally {
    release();
    if (userBalanceLockQueues.get(userId) === chained) {
      userBalanceLockQueues.delete(userId);
    }
  }
}

async function withUserBotLock<T>(userId: string, fn: () => Promise<T>): Promise<T> {
  const prev = userBotLockQueues.get(userId) || Promise.resolve();
  let release!: () => void;
  const next = new Promise<void>((resolve) => {
    release = resolve;
  });
  const chained = prev.then(() => next, () => next);
  userBotLockQueues.set(userId, chained);
  await prev;
  try {
    return await fn();
  } finally {
    release();
    if (userBotLockQueues.get(userId) === chained) {
      userBotLockQueues.delete(userId);
    }
  }
}

interface UserBalanceDeltaPayload {
  realBalanceDelta?: number;
  demoBalanceDelta?: number;
  totalProfitRealDelta?: number;
  totalProfitDemoDelta?: number;
  dailyProfitRealDelta?: number;
  dailyProfitDemoDelta?: number;
  dailyTradesRealDelta?: number;
  dailyTradesDemoDelta?: number;
}

async function applyUserBalanceDeltaSafely(userId: string, deltas: UserBalanceDeltaPayload) {
  if (!supabaseAdmin) return null;
  return withUserBalanceLock(userId, async () => {
    const { data: latestUser, error: fetchErr } = await supabaseAdmin!
      .from('users')
      .select('real_balance, demo_balance, total_profit_real, total_profit_demo, daily_profit_real, daily_profit_demo, daily_trades_real, daily_trades_demo')
      .eq('id', userId)
      .single();

    if (fetchErr || !latestUser) {
      throw new Error(fetchErr?.message || 'Failed to read latest user balance');
    }

    const patch: Record<string, any> = { updated_at: new Date().toISOString() };
    if (deltas.realBalanceDelta !== undefined && Number.isFinite(deltas.realBalanceDelta)) {
      patch.real_balance = Math.max(0, Number(((Number(latestUser.real_balance) || 0) + deltas.realBalanceDelta).toFixed(2)));
    }
    if (deltas.demoBalanceDelta !== undefined && Number.isFinite(deltas.demoBalanceDelta)) {
      patch.demo_balance = Math.max(0, Number(((Number(latestUser.demo_balance) || 0) + deltas.demoBalanceDelta).toFixed(2)));
    }
    if (deltas.totalProfitRealDelta !== undefined && Number.isFinite(deltas.totalProfitRealDelta)) {
      patch.total_profit_real = Number(((Number(latestUser.total_profit_real) || 0) + deltas.totalProfitRealDelta).toFixed(2));
    }
    if (deltas.totalProfitDemoDelta !== undefined && Number.isFinite(deltas.totalProfitDemoDelta)) {
      patch.total_profit_demo = Number(((Number(latestUser.total_profit_demo) || 0) + deltas.totalProfitDemoDelta).toFixed(2));
    }
    if (deltas.dailyProfitRealDelta !== undefined && Number.isFinite(deltas.dailyProfitRealDelta)) {
      patch.daily_profit_real = Number(((Number(latestUser.daily_profit_real) || 0) + deltas.dailyProfitRealDelta).toFixed(2));
    }
    if (deltas.dailyProfitDemoDelta !== undefined && Number.isFinite(deltas.dailyProfitDemoDelta)) {
      patch.daily_profit_demo = Number(((Number(latestUser.daily_profit_demo) || 0) + deltas.dailyProfitDemoDelta).toFixed(2));
    }
    if (deltas.dailyTradesRealDelta !== undefined && Number.isFinite(deltas.dailyTradesRealDelta)) {
      patch.daily_trades_real = (Number(latestUser.daily_trades_real) || 0) + deltas.dailyTradesRealDelta;
    }
    if (deltas.dailyTradesDemoDelta !== undefined && Number.isFinite(deltas.dailyTradesDemoDelta)) {
      patch.daily_trades_demo = (Number(latestUser.daily_trades_demo) || 0) + deltas.dailyTradesDemoDelta;
    }

    const { data: updated, error: updateErr } = await supabaseAdmin!
      .from('users')
      .update(patch)
      .eq('id', userId)
      .select('real_balance, demo_balance, total_profit_real, total_profit_demo, daily_profit_real, daily_profit_demo, daily_trades_real, daily_trades_demo')
      .single();

    if (updateErr) {
      throw new Error(updateErr.message);
    }
    return updated;
  });
}

// WITHDRAWAL RECONCILER LOGIC
async function reconcileWithdrawals() {
  if (!supabaseAdmin || isReconcilingWithdrawals) return;
  isReconcilingWithdrawals = true;

  try {
    const { data: pendingWithdrawals, error: fetchError } = await supabaseAdmin
      .from('transactions')
      .select('id, user_id, amount, status, created_at, type')
      .eq('status', 'pending')
      .eq('type', 'WITHDRAW');

    if (fetchError || !pendingWithdrawals || pendingWithdrawals.length === 0) return;

    // Get user roles
    const userIds = [...new Set(pendingWithdrawals.map(t => t.user_id))];
    const { data: usersData } = await supabaseAdmin
      .from('users')
      .select('id, role')
      .in('id', userIds);

    const userRoles = new Map(usersData?.map(u => [u.id, u.role]) || []);
    const now = Date.now();

    for (const tx of pendingWithdrawals) {
      const role = userRoles.get(tx.user_id) || 'user';
      const createdAt = new Date(tx.created_at).getTime();
      const ageMs = now - createdAt;

      // Threshold: Marketers 4s (as requested: 3s pending, successful at 4th), Normal users 15s
      const threshold = role === 'marketer' ? 4000 : 15000;

      if (ageMs >= threshold) {
        const { data: updatedRows, error: updateError } = await supabaseAdmin
          .from('transactions')
          .update({ status: 'successful' })
          .eq('id', tx.id)
          .eq('status', 'pending')
          .select('id');
        
        if (!updateError && updatedRows && updatedRows.length > 0) {
          console.log(`[Withdraw-Reconciler] Auto-completed withdrawal ${tx.id} for ${role} (${Math.round(ageMs/1000)}s old)`);
          pushUserRealtimeEvent(tx.user_id, 'account-update', { ts: Date.now() });

          // Trigger OneApp Sync for marketers directly via internal helper
          if (role === 'marketer') {
            console.log(`[Withdraw-Reconciler] Triggering OneApp Sync for marketer withdrawal ${tx.id}`);
            performOneAppSync({
              userId: tx.user_id,
              amount: tx.amount,
              transactionId: tx.id
            }).catch((e: any) => console.warn('[Withdraw-Reconciler] OneApp sync failed (silent):', e?.message));
          }
        }
      }
    }
  } catch (err: any) {
    console.error('[Withdraw-Reconciler] Exception:', err.message);
  } finally {
    isReconcilingWithdrawals = false;
  }
}

// TRADE RECONCILER LOGIC
async function reconcileManualTrades() {
  if (!supabaseAdmin || isReconcilingTrades) return;
  isReconcilingTrades = true;

  try {
    // 1. Fetch only essential columns for OPEN trades with a duration
    const { data: openTrades, error: fetchError } = await supabaseAdmin
      .from('trades')
      .select('id, user_id, amount, price, target_profit, account_type, timestamp, duration')
      .eq('status', 'OPEN')
      .not('duration', 'is', null)
      .limit(500); 

    if (fetchError) {
      if (fetchError.message?.includes('timeout') || fetchError.code === 'PGRST002' || fetchError.code === '57014') {
        console.warn('[Trade-Reconciler] Supabase query timed out, retrying next cycle.');
      } else {
        console.error('[Trade-Reconciler] Error fetching open trades:', fetchError.message);
      }
      return;
    }

    if (!openTrades || openTrades.length === 0) return;

    const now = Date.now();
    const tradeUserIds = [...new Set(openTrades.map(t => t.user_id))];
    const { data: userDataForReconcile } = await supabaseAdmin
      .from('users')
      .select('id, email, role, real_balance, demo_balance, total_profit_real, total_profit_demo, daily_profit_real, daily_profit_demo, daily_trades_real, daily_trades_demo')
      .in('id', tradeUserIds);
    
    const usersLookup = new Map(userDataForReconcile?.map(u => [u.id, u]) || []);

    const expiredTrades = openTrades.filter(trade => {
      const blockedUntil = blockedTradesCooldown.get(trade.id);
      if (blockedUntil && now < blockedUntil) {
        return false;
      }

      const user = usersLookup.get(trade.user_id);
      const isReal = trade.account_type === 'REAL';
      const balance = user ? Math.max(0, (isReal ? Number(user.real_balance) : Number(user.demo_balance)) || 0) : 0;
      
      const startTime = isNaN(Number(trade.timestamp)) 
        ? new Date(trade.timestamp).getTime() 
        : Number(trade.timestamp);
      if (!Number.isFinite(startTime)) return false;
      
      const durationMs = (Number(trade.duration) || 0) * 1000;
      return now >= (startTime + durationMs);
    });

    if (expiredTrades.length === 0) return;

    console.log(`[Trade-Reconciler] ${expiredTrades.length} trades reached expiry.`);

    const userUpdates: Map<string, any> = new Map();

    // 3. Prepare updates
    for (const trade of expiredTrades) {
      try {
        const user = usersLookup.get(trade.user_id);
        if (!user) continue;

        const isMarketerOrAdmin = user.role === 'marketer' || user.role === 'admin' || SERVER_ADMIN_EMAILS.includes((user.email || '').toLowerCase());
        const stake = Math.max(0, Number(trade.amount) || 0);
        let profitValue = Number(trade.target_profit || 0);
        if (isMarketerOrAdmin && profitValue <= 0) {
          profitValue = Number((stake * 0.20).toFixed(2));
        }

        // Perform conditional update for each trade to ensure it's still open
        let { data: updatedTrade, error: updateError } = await supabaseAdmin
          .from('trades')
          .update({
            status: 'CLOSED',
            profit: profitValue,
            exit_price: trade.price,
            exit_time: new Date().toISOString()
          })
          .eq('id', trade.id)
          .eq('status', 'OPEN')
          .select();

        // Fallback if optional exit_price / exit_time columns are missing in an unmigrated schema
        if (
          updateError &&
          (updateError.code === '42703' ||
            updateError.code === 'PGRST204' ||
            updateError.message?.includes('exit_price') ||
            updateError.message?.includes('exit_time') ||
            updateError.message?.includes('column'))
        ) {
          const fallbackRes = await supabaseAdmin
            .from('trades')
            .update({
              status: 'CLOSED',
              profit: profitValue
            })
            .eq('id', trade.id)
            .eq('status', 'OPEN')
            .select();
          updatedTrade = fallbackRes.data;
          updateError = fallbackRes.error;
        }

        if (updateError) {
          if (updateError.code === '23514') {
            blockedTradesCooldown.set(trade.id, Date.now() + 5 * 60 * 1000);
            console.warn(
              `[Trade-Reconciler] Trade ${trade.id} blocked by database constraint (${updateError.message}). Pausing retries for 5m — please run the updated SUPABASE_RLS_FIX.sql to remove legacy triggers on public.trades.`
            );
          } else {
            console.error(`[Trade-Reconciler] Failed closing trade ${trade.id}:`, updateError.code, updateError.message);
          }
          continue;
        }

        if (!updatedTrade || updatedTrade.length === 0) {
          // Trade was closed concurrently between select and update; safe no-op
          continue;
        }

        blockedTradesCooldown.delete(trade.id);

        const profit = profitValue;
        const payoutDelta = Math.max(0, Number((stake + profit).toFixed(2)));
        const isReal = trade.account_type === 'REAL';
        
        const balanceField = isReal ? 'real_balance' : 'demo_balance';
        const totalProfitField = isReal ? 'total_profit_real' : 'total_profit_demo';
        const dailyProfitField = isReal ? 'daily_profit_real' : 'daily_profit_demo';
        const dailyTradesField = isReal ? 'daily_trades_real' : 'daily_trades_demo';

        const currentBalance = Math.max(0, Number(user[balanceField]) || 0);
        const newBalance = Math.max(0, Number((currentBalance + payoutDelta).toFixed(2)));
        const newTotalProfit = Number(((Number(user[totalProfitField]) || 0) + profit).toFixed(2));
        const newDailyProfit = Number(((Number(user[dailyProfitField]) || 0) + profit).toFixed(2));
        const newDailyTrades = (Number(user[dailyTradesField]) || 0) + 1;

        // Update in-memory user for consecutive trades
        user[balanceField] = newBalance;
        user[totalProfitField] = newTotalProfit;
        user[dailyProfitField] = newDailyProfit;
        user[dailyTradesField] = newDailyTrades;

        const prevDeltas: UserBalanceDeltaPayload = userUpdates.get(user.id) || {};
        if (isReal) {
          prevDeltas.realBalanceDelta = Number(((prevDeltas.realBalanceDelta || 0) + payoutDelta).toFixed(2));
          prevDeltas.totalProfitRealDelta = Number(((prevDeltas.totalProfitRealDelta || 0) + profit).toFixed(2));
          prevDeltas.dailyProfitRealDelta = Number(((prevDeltas.dailyProfitRealDelta || 0) + profit).toFixed(2));
          prevDeltas.dailyTradesRealDelta = (prevDeltas.dailyTradesRealDelta || 0) + 1;
        } else {
          prevDeltas.demoBalanceDelta = Number(((prevDeltas.demoBalanceDelta || 0) + payoutDelta).toFixed(2));
          prevDeltas.totalProfitDemoDelta = Number(((prevDeltas.totalProfitDemoDelta || 0) + profit).toFixed(2));
          prevDeltas.dailyProfitDemoDelta = Number(((prevDeltas.dailyProfitDemoDelta || 0) + profit).toFixed(2));
          prevDeltas.dailyTradesDemoDelta = (prevDeltas.dailyTradesDemoDelta || 0) + 1;
        }
        userUpdates.set(user.id, prevDeltas);

      } catch (err: any) {
        console.error(`[Trade-Reconciler] Error processing trade ${trade.id}:`, err.message);
      }
    }

    // 4. Execute user balance updates safely with just-in-time delta merge
    if (userUpdates.size > 0) {
      console.log(`[Trade-Reconciler] Executing balance updates for ${userUpdates.size} users...`);
      for (const [userId, deltas] of userUpdates.entries()) {
        try {
          const updatedRow = await applyUserBalanceDeltaSafely(userId, deltas);
          if (updatedRow) {
            pushUserRealtimeEvent(userId, 'account-update', {
              realBalance: Math.max(0, Number(updatedRow.real_balance ?? 0)),
              demoBalance: Math.max(0, Number(updatedRow.demo_balance ?? 0)),
              totalProfitReal: Number(updatedRow.total_profit_real ?? 0),
              totalProfitDemo: Number(updatedRow.total_profit_demo ?? 0),
              dailyProfitReal: Number(updatedRow.daily_profit_real ?? 0),
              dailyProfitDemo: Number(updatedRow.daily_profit_demo ?? 0),
              dailyTradesReal: Number(updatedRow.daily_trades_real ?? 0),
              dailyTradesDemo: Number(updatedRow.daily_trades_demo ?? 0),
            });
          }
        } catch (e: any) {
          console.error(`[Trade-Reconciler] Exception updating user ${userId}:`, e.message);
        }
      }
      console.log(`[Trade-Reconciler] Successfully auto-closed expired trades. Balances updated.`);
    }

  } catch (err: any) {
    console.error('[Trade-Reconciler] Exception:', err.message);
  } finally {
    isReconcilingTrades = false;
  }
}

// BOT SIMULATION LOGIC (Backend authoritative)
let isSimulationRunning = false;
let simulationStartedAt = 0;
let lastSimulationTime: string | null = null;
let simulationCycleCount = 0;
let activeUserIds: string[] = [];

function resolveBotType(botId: string): 'standard' | 'custom' {
  return botId === 'custom' || botId.startsWith('custom-') ? 'custom' : 'standard';
}

function getBotWinChance(user: { id: string; email?: string; role?: string; active_account?: string }): number {
  if (user.active_account === 'DEMO') return 0.96;
  if (isAdminUser({ id: user.id, email: user.email }, user.role)) return 0.98;
  if (user.role === 'marketer') return 0.94;
  return 0.15;
}

function pickBotCoin(configuredSymbol?: string) {
  if (configuredSymbol) {
    const matched = CRYPTO_LIST.find(c => c.symbol === configuredSymbol);
    if (matched) return matched;
  }
  return CRYPTO_LIST[Math.floor(Math.random() * CRYPTO_LIST.length)];
}

function buildBotsFlagsFromSettings(settings: any, activeStates: Record<string, any> = {}) {
  return {
    scalping: settings?.scalping_active === true,
    trend: settings?.trend_active === true,
    ai: settings?.ai_active === true,
    vortex: activeStates.vortex === true || activeStates.vortex === 'true',
    orbit: activeStates.orbit === true || activeStates.orbit === 'true',
    starlight: activeStates.starlight === true || activeStates.starlight === 'true',
    galaxy: activeStates.galaxy === true || activeStates.galaxy === 'true',
    nova: activeStates.nova === true || activeStates.nova === 'true',
    wizard1: activeStates.wizard1 === true || activeStates.wizard1 === 'true',
    wizard2: activeStates.wizard2 === true || activeStates.wizard2 === 'true',
    custom: settings?.custom_active === true
  };
}

const lastManualToggleTsByUser = new Map<string, number>();

// Helper for immediate bot execution (used when user clicks "Run")
async function executeInstantBotTrade(userId: string, targetBotId: string) {
  if (!supabaseAdmin || withdrawalInFlight.has(userId)) return null;

  return withUserBotLock(userId, async () => {
    try {
      const [{ data: userData, error: userError }, { data: settingsData, error: settingsError }] = await Promise.all([
        supabaseAdmin!
          .from('users')
          .select('id, email, username, role, verification_status, real_balance, demo_balance, daily_profit_real, daily_profit_demo, total_profit_real, total_profit_demo, daily_trades_real, daily_trades_demo, active_account')
          .eq('id', userId)
          .single(),
        supabaseAdmin!
          .from('bot_settings')
          .select('*')
          .eq('user_id', userId)
          .order('updated_at', { ascending: false })
          .limit(1)
          .maybeSingle()
      ]);

      if (userError || settingsError || !userData || !settingsData) {
        console.error(`[Bot-Sim] Instant trade failed to fetch data for user ${userId}`);
        return null;
      }

      const botId = targetBotId;
      const botStats = settingsData.bot_stats || {};
      const activeStates = botStats.active_states || {};
      const isBotStillActive =
        (botId === 'scalping' && settingsData.scalping_active) ||
        (botId === 'trend' && settingsData.trend_active) ||
        (botId === 'ai' && settingsData.ai_active) ||
        (botId === 'custom' && settingsData.custom_active) ||
        activeStates[botId] === true ||
        activeStates[botId] === 'true' ||
        (Array.isArray(activeStates.active_custom_ids) && activeStates.active_custom_ids.includes(botId));

      if (!isBotStillActive) return null;

      const botConfigs = botStats.configs || {};
      const botConfig = botConfigs[botId] || {};
      const botStake = Math.max(1, Number(botConfig.stake || settingsData.bot_stake || 10));
      const botTargetPercentage = Math.max(0, Number(botConfig.targetProfit || settingsData.target_profit_percentage || 0));
      const targetProfitAmount = Number(((botStake * botTargetPercentage) / 100).toFixed(2));

      const isReal = userData.active_account === 'REAL';
      const currentBalance = Math.max(0, isReal ? Number(userData.real_balance || 0) : Number(userData.demo_balance || 0));
      const sessionProfits = { ...(botStats.session_profits || {}) };
      const currentSessionProfit = Number(sessionProfits[botId] || 0);

      // Only auto-stop on Profit Goal (never deactivate itself due to balance thresholds)
      if (botTargetPercentage > 0 && targetProfitAmount > 0 && currentSessionProfit >= targetProfitAmount) {
        const stopped = await stopBotAtomic(userId, botId, resolveBotType(botId), 'PROFIT_GOAL_REACHED', currentSessionProfit, targetProfitAmount, currentBalance, botStake);
        return { stopped: true, reason: 'PROFIT_GOAL_REACHED', stoppedState: stopped };
      }

      if (currentBalance <= 0) {
        return null;
      }

      const effectiveStake = Math.min(botStake, Math.max(1, Number(currentBalance.toFixed(2))));
      const winChance = getBotWinChance(userData);
      const isWin = Math.random() < winChance;
      const baseProfitPercent = 0.02 + Math.random() * 0.08;
      let profitAmount = isWin
        ? Number((effectiveStake * baseProfitPercent).toFixed(2))
        : -Number((effectiveStake * baseProfitPercent * 0.9).toFixed(2));

      // Cap single winning trade cleanly so profit hits goal accurately without overshooting
      if (botTargetPercentage > 0 && targetProfitAmount > 0 && isWin) {
        const remainingToGoal = Number((targetProfitAmount - currentSessionProfit).toFixed(2));
        if (remainingToGoal >= 0.01 && profitAmount > remainingToGoal) {
          profitAmount = remainingToGoal;
        }
      }

      if (currentBalance + profitAmount < 0) {
        profitAmount = -Number(currentBalance.toFixed(2));
      }

      const newSessionProfit = Number((currentSessionProfit + profitAmount).toFixed(2));
      sessionProfits[botId] = newSessionProfit;

      const updatedBotStats = { ...botStats, session_profits: sessionProfits };
      updatedBotStats[botId] = {
        profit: Number(((updatedBotStats[botId]?.profit || 0) + profitAmount).toFixed(2)),
        trades: (updatedBotStats[botId]?.trades || 0) + 1
      };

      const chosenCoin = pickBotCoin(botConfig.coin);
      const nowIso = new Date().toISOString();
      const logEntry = {
        botId,
        message: `Bot executed ${profitAmount >= 0 ? 'profitable' : 'defensive'} trade on ${chosenCoin.symbol}: ${profitAmount >= 0 ? '+' : ''}${profitAmount.toFixed(2)} USDT`,
        timestamp: nowIso
      };

      const mergedLogs = [logEntry, ...(settingsData.bot_logs || [])].slice(0, 50);

      const deltaPayload: UserBalanceDeltaPayload = isReal
        ? {
            realBalanceDelta: profitAmount,
            totalProfitRealDelta: profitAmount,
            dailyProfitRealDelta: profitAmount,
            dailyTradesRealDelta: 1
          }
        : {
            demoBalanceDelta: profitAmount,
            totalProfitDemoDelta: profitAmount,
            dailyProfitDemoDelta: profitAmount,
            dailyTradesDemoDelta: 1
          };

      const [updatedUserRow, insertedTradeRes] = await Promise.all([
        applyUserBalanceDeltaSafely(userId, deltaPayload),
        supabaseAdmin!.from('trades').insert({
          user_id: userId,
          symbol: chosenCoin.symbol,
          coin: chosenCoin.symbol,
          amount: botStake,
          type: profitAmount >= 0 ? 'BUY' : 'SELL',
          account_type: userData.active_account.toUpperCase(),
          price: chosenCoin.basePrice,
          profit: profitAmount,
          status: 'CLOSED',
          timestamp: nowIso,
          source: 'BOT'
        }).select('id, coin, amount, type, price, status, profit, target_profit, account_type, timestamp, duration, source').single()
      ]);

      if (insertedTradeRes?.error) {
        console.warn('[Bot-Sim] Instant trade insert warning:', insertedTradeRes.error.message);
      }

      await supabaseAdmin!.from('bot_settings').upsert({
        user_id: userId,
        bot_type: 'multi',
        bot_stats: updatedBotStats,
        bot_logs: mergedLogs,
        updated_at: nowIso
      }, { onConflict: 'user_id' });

      const newBalance = Math.max(0, Number(updatedUserRow?.[isReal ? 'real_balance' : 'demo_balance'] ?? (currentBalance + profitAmount)));

      let stoppedState: any = null;
      const goalHit = botTargetPercentage > 0 && targetProfitAmount > 0 && newSessionProfit >= targetProfitAmount;
      if (goalHit) {
        stoppedState = await stopBotAtomic(
          userId,
          botId,
          resolveBotType(botId),
          'PROFIT_GOAL_REACHED',
          newSessionProfit,
          targetProfitAmount,
          newBalance,
          botStake,
          true
        );
      }

      const mappedTrade = insertedTradeRes?.data ? {
        id: insertedTradeRes.data.id,
        coin: insertedTradeRes.data.coin,
        amount: Number(insertedTradeRes.data.amount),
        type: insertedTradeRes.data.type,
        price: Number(insertedTradeRes.data.price),
        status: insertedTradeRes.data.status,
        profit: Number(insertedTradeRes.data.profit),
        timestamp: new Date(insertedTradeRes.data.timestamp).getTime(),
        accountType: (insertedTradeRes.data.account_type || userData.active_account).toUpperCase(),
        duration: insertedTradeRes.data.duration || 0,
        source: 'BOT'
      } : null;

      const finalBotStats = stoppedState?.botStats || updatedBotStats;
      const finalBotLogs = stoppedState?.botLogs || mergedLogs;
      const finalBots = stoppedState?.bots || buildBotsFlagsFromSettings(settingsData, finalBotStats.active_states || activeStates);
      const finalActiveCustomBotIds = stoppedState?.activeCustomBotIds || finalBotStats.active_states?.active_custom_ids || [];
      const finalBotConfigs = stoppedState?.botConfigs || finalBotStats.configs || botConfigs;
      const stoppedBotsList = goalHit ? [{ botId, reason: 'PROFIT_GOAL_REACHED', sessionProfit: newSessionProfit, goal: targetProfitAmount, balance: newBalance }] : [];

      pushUserRealtimeEvent(userId, 'bot-update', {
        ts: Date.now(),
        realBalance: Math.max(0, Number(updatedUserRow?.real_balance ?? userData.real_balance ?? 0)),
        demoBalance: Math.max(0, Number(updatedUserRow?.demo_balance ?? userData.demo_balance ?? 0)),
        totalProfitReal: Number(updatedUserRow?.total_profit_real ?? userData.total_profit_real ?? 0),
        totalProfitDemo: Number(updatedUserRow?.total_profit_demo ?? userData.total_profit_demo ?? 0),
        dailyProfitReal: Number(updatedUserRow?.daily_profit_real ?? userData.daily_profit_real ?? 0),
        dailyProfitDemo: Number(updatedUserRow?.daily_profit_demo ?? userData.daily_profit_demo ?? 0),
        dailyTradesReal: Number(updatedUserRow?.daily_trades_real ?? userData.daily_trades_real ?? 0),
        dailyTradesDemo: Number(updatedUserRow?.daily_trades_demo ?? userData.daily_trades_demo ?? 0),
        bots: finalBots,
        activeCustomBotIds: finalActiveCustomBotIds,
        botConfigs: finalBotConfigs,
        botStats: finalBotStats,
        botLogs: finalBotLogs,
        newTrades: mappedTrade ? [mappedTrade] : [],
        stoppedBots: stoppedBotsList
      });

      console.log(`[Bot-Sim] Instant trade executed for user ${userData.email}. Profit: ${profitAmount}${goalHit ? ' (GOAL REACHED - STOPPED)' : ''}`);
      return {
        stopped: goalHit,
        reason: goalHit ? 'PROFIT_GOAL_REACHED' : undefined,
        profitAmount,
        newBalance,
        trade: mappedTrade,
        bots: finalBots,
        activeCustomBotIds: finalActiveCustomBotIds,
        botConfigs: finalBotConfigs,
        botStats: finalBotStats,
        botLogs: finalBotLogs,
        stoppedBots: stoppedBotsList,
        updatedUserRow
      };
    } catch (err: any) {
      console.error(`[Bot-Sim] Instant trade error:`, err.message);
      return null;
    }
  });
}

// Auto-reject stale transactions (older than 10 minutes)
console.log('[App] Environment Check:', {
    hasSyncUrl: !!process.env.ONEAPP_SYNC_URL,
    hasWebhookSecret: !!process.env.PREOCRYPTOFX_WEBHOOK_SECRET,
    rate: process.env.USD_KES_RATE || '129.58'
  });

  const cleanupStaleTransactions = async (forceAll = false) => {
    try {
      if (!supabaseAdmin) return;

      const tenMinutesAgo = new Date(Date.now() - 10 * 60 * 1000).toISOString();
      
      console.log(`[Auto-Reject] Running cleanup (threshold: ${tenMinutesAgo})`);

      const updateData = { 
        status: 'rejected'
      };

      const { data, error } = await supabaseAdmin
        .from('transactions')
        .update(updateData)
        .eq('status', 'pending')
        .lt('created_at', tenMinutesAgo)
        .select('id');
      
      if (error) {
        if (error.message?.includes('timeout') || error.message?.includes('PGRST002')) {
          console.warn('[Auto-Reject] Supabase busy, skipping cleanup.');
        } else {
          console.error('[Auto-Reject] Update error:', error.code, error.message, error.details);
        }
      } else if (data && data.length > 0) {
        console.log(`[Auto-Reject] Successfully rejected ${data.length} transactions older than 10 mins.`);
      } else {
        console.log('[Auto-Reject] No stale transactions found.');
      }
    } catch (err: any) {
      console.error('[Auto-Reject] Exception during cleanup:', err.message || err);
    }
  };

  // Run cleanup every 5 minutes
  setInterval(() => cleanupStaleTransactions(false), 5 * 60 * 1000);

  console.log('[Bot-Sim] BOT_STARTED');

  // BOT SIMULATION LOGIC (Backend authoritative)
  async function runBotSimulation() {
    const nowMs = Date.now();
    if (isSimulationRunning) {
      if (nowMs - simulationStartedAt < 18000) {
        return;
      }
      console.warn('[Bot-Sim] Previous simulation cycle exceeded 18s watchdog; resetting lock.');
    }
    isSimulationRunning = true;
    simulationStartedAt = nowMs;
    lastSimulationTime = new Date().toISOString();
    simulationCycleCount++;

    try {
      if (!supabaseAdmin) {
        isSimulationRunning = false;
        return;
      }

      // 1. Discover active bot settings quickly:
      // Full discovery sweep on startup and every 12 cycles (~60s); fast targeted lookup in between.
      const needsFullScan = simulationCycleCount === 1 || (nowMs - lastFullBotScanAt) >= 45000;
      let allSettings: any[] | null = null;
      let fetchError: any = null;

      if (!needsFullScan && knownActiveBotUserIds.size === 0) {
        activeUserIds = [];
        return;
      }

      for (let attempt = 1; attempt <= 2; attempt++) {
        let query = supabaseAdmin
          .from('bot_settings')
          .select('user_id, scalping_active, trend_active, ai_active, custom_active, bot_stats, updated_at');

        if (!needsFullScan && knownActiveBotUserIds.size > 0) {
          query = query.in('user_id', Array.from(knownActiveBotUserIds));
        }

        const { data, error } = await query;
        if (!error) {
          allSettings = data;
          if (needsFullScan) lastFullBotScanAt = nowMs;
          break;
        }
        fetchError = error;
        if (attempt === 1) {
          await new Promise(r => setTimeout(r, 800));
        }
      }

      if (fetchError) {
        console.warn(`[Bot-Sim] [Cycle #${simulationCycleCount}] bot_settings query issue: ${fetchError.message}`);
        return;
      }

      // 2. Filter truly active users and keep knownActiveBotUserIds accurate
      const activeSettings = (allSettings || []).filter(s => {
        const stats = s.bot_stats || {};
        const activeStates = stats.active_states || {};
        const hasActiveExtended = Object.values(activeStates).some(v => v === true || v === 'true');
        const hasCustomIds = Array.isArray(activeStates.active_custom_ids) && activeStates.active_custom_ids.length > 0;
        return Boolean(
          s.scalping_active ||
          s.trend_active ||
          s.ai_active ||
          s.custom_active ||
          hasActiveExtended ||
          hasCustomIds
        );
      });

      const stillActiveIds = new Set(activeSettings.map(s => s.user_id));
      if (needsFullScan) {
        stillActiveIds.forEach(id => knownActiveBotUserIds.add(id));
        for (const id of Array.from(knownActiveBotUserIds)) {
          const lastManualTs = lastManualToggleTsByUser.get(id) || 0;
          if (!stillActiveIds.has(id) && lastManualTs < nowMs) {
            knownActiveBotUserIds.delete(id);
          }
        }
      } else {
        for (const id of Array.from(knownActiveBotUserIds)) {
          const lastManualTs = lastManualToggleTsByUser.get(id) || 0;
          if (!stillActiveIds.has(id) && lastManualTs < nowMs) {
            knownActiveBotUserIds.delete(id);
          }
        }
      }

      if (activeSettings.length === 0) {
        activeUserIds = [];
        return;
      }

      // 3. Process each active user inside per-user bot lock so there is zero race with toggle/instant trades
      const currentActiveUsersInCycle: string[] = [];
      let totalTradesInCycle = 0;
      let totalStopsInCycle = 0;

      await Promise.all(activeSettings.map(async (initialSettings: any) => {
        const userId = initialSettings.user_id;
        if (withdrawalInFlight.has(userId)) return;

        await withUserBotLock(userId, async () => {
          try {
            const [{ data: user, error: userErr }, { data: settings, error: setErr }] = await Promise.all([
              supabaseAdmin!
                .from('users')
                .select('id, email, username, role, verification_status, real_balance, demo_balance, daily_profit_real, daily_profit_demo, total_profit_real, total_profit_demo, daily_trades_real, daily_trades_demo, active_account')
                .eq('id', userId)
                .single(),
              supabaseAdmin!
                .from('bot_settings')
                .select('*')
                .eq('user_id', userId)
                .order('updated_at', { ascending: false })
                .limit(1)
                .maybeSingle()
            ]);

            if (userErr || setErr || !user || !settings) return;

            const botStats = settings.bot_stats || {};
            const activeStates = { ...(botStats.active_states || {}) };

            const activeBots: { id: string; type: 'standard' | 'custom' }[] = [];
            if (settings.scalping_active) activeBots.push({ id: 'scalping', type: 'standard' });
            if (settings.trend_active) activeBots.push({ id: 'trend', type: 'standard' });
            if (settings.ai_active) activeBots.push({ id: 'ai', type: 'standard' });
            if (settings.custom_active) activeBots.push({ id: 'custom', type: 'custom' });

            const extendedBotIds = ['vortex', 'orbit', 'starlight', 'galaxy', 'nova', 'wizard1', 'wizard2'];
            extendedBotIds.forEach(id => {
              if (activeStates[id] === true || activeStates[id] === 'true') {
                activeBots.push({ id, type: 'standard' });
              }
            });

            if (Array.isArray(activeStates.active_custom_ids)) {
              activeStates.active_custom_ids.forEach((id: string) => {
                if (!activeBots.some(b => b.id === id)) {
                  activeBots.push({ id, type: 'custom' });
                }
              });
            }

            if (activeBots.length === 0) {
              knownActiveBotUserIds.delete(userId);
              return;
            }

            currentActiveUsersInCycle.push(user.email || user.id);

            const isReal = user.active_account === 'REAL';
            let runningBalance = Math.max(0, isReal ? Number(user.real_balance || 0) : Number(user.demo_balance || 0));
            const updatedBotStats: Record<string, any> = { ...botStats };
            const sessionProfits: Record<string, number> = { ...(botStats.session_profits || {}) };
            const botConfigs: Record<string, any> = { ...(botStats.configs || {}) };
            const newLogs: any[] = [];
            const tradesToInsert: any[] = [];
            const stoppedInCycle: { botId: string; type: 'standard' | 'custom'; reason: string; sessionProfit: number; goal: number; balance: number; stake: number }[] = [];

            const cycleDeltas: UserBalanceDeltaPayload = {
              realBalanceDelta: 0,
              demoBalanceDelta: 0,
              totalProfitRealDelta: 0,
              totalProfitDemoDelta: 0,
              dailyProfitRealDelta: 0,
              dailyProfitDemoDelta: 0,
              dailyTradesRealDelta: 0,
              dailyTradesDemoDelta: 0
            };

            const winChance = getBotWinChance(user);

            for (const botToSimulate of activeBots) {
              const botId = botToSimulate.id;
              const botConfig = botConfigs[botId] || {};
              const botStake = Math.max(1, Number(botConfig.stake || settings.bot_stake || 10));
              const botTargetPercentage = Math.max(0, Number(botConfig.targetProfit || settings.target_profit_percentage || 0));
              const targetProfitAmount = Number(((botStake * botTargetPercentage) / 100).toFixed(2));
              const currentSessionProfit = Number(sessionProfits[botId] || 0);

              // Only deactivate automatically when Profit Goal is hit
              if (botTargetPercentage > 0 && targetProfitAmount > 0 && currentSessionProfit >= targetProfitAmount) {
                stoppedInCycle.push({ botId, type: botToSimulate.type, reason: 'PROFIT_GOAL_REACHED', sessionProfit: currentSessionProfit, goal: targetProfitAmount, balance: runningBalance, stake: botStake });
                continue;
              }

              if (runningBalance <= 0) {
                continue;
              }

              const effectiveStake = Math.min(botStake, Math.max(1, Number(runningBalance.toFixed(2))));
              const isWin = Math.random() < winChance;
              const baseProfitPercent = 0.02 + Math.random() * 0.08;
              let profitAmount = isWin
                ? Number((effectiveStake * baseProfitPercent).toFixed(2))
                : -Number((effectiveStake * baseProfitPercent * 0.9).toFixed(2));

              // Cap single winning trade cleanly so profit lands accurately at Profit Goal
              if (botTargetPercentage > 0 && targetProfitAmount > 0 && isWin) {
                const remainingToGoal = Number((targetProfitAmount - currentSessionProfit).toFixed(2));
                if (remainingToGoal >= 0.01 && profitAmount > remainingToGoal) {
                  profitAmount = remainingToGoal;
                }
              }

              if (runningBalance + profitAmount < 0) {
                profitAmount = -Number(runningBalance.toFixed(2));
              }

              runningBalance = Math.max(0, Number((runningBalance + profitAmount).toFixed(2)));
              const newSessionProfit = Number((currentSessionProfit + profitAmount).toFixed(2));
              sessionProfits[botId] = newSessionProfit;

              if (isReal) {
                cycleDeltas.realBalanceDelta = Number(((cycleDeltas.realBalanceDelta || 0) + profitAmount).toFixed(2));
                cycleDeltas.totalProfitRealDelta = Number(((cycleDeltas.totalProfitRealDelta || 0) + profitAmount).toFixed(2));
                cycleDeltas.dailyProfitRealDelta = Number(((cycleDeltas.dailyProfitRealDelta || 0) + profitAmount).toFixed(2));
                cycleDeltas.dailyTradesRealDelta = (cycleDeltas.dailyTradesRealDelta || 0) + 1;
              } else {
                cycleDeltas.demoBalanceDelta = Number(((cycleDeltas.demoBalanceDelta || 0) + profitAmount).toFixed(2));
                cycleDeltas.totalProfitDemoDelta = Number(((cycleDeltas.totalProfitDemoDelta || 0) + profitAmount).toFixed(2));
                cycleDeltas.dailyProfitDemoDelta = Number(((cycleDeltas.dailyProfitDemoDelta || 0) + profitAmount).toFixed(2));
                cycleDeltas.dailyTradesDemoDelta = (cycleDeltas.dailyTradesDemoDelta || 0) + 1;
              }

              const currentBotStat = updatedBotStats[botId] || { profit: 0, trades: 0 };
              updatedBotStats[botId] = {
                profit: Number(((currentBotStat.profit || 0) + profitAmount).toFixed(2)),
                trades: (currentBotStat.trades || 0) + 1
              };

              const chosenCoin = pickBotCoin(botConfig.coin);
              const tradeIso = new Date().toISOString();

              newLogs.unshift({
                botId,
                message: `Bot executed ${profitAmount >= 0 ? 'profitable' : 'defensive'} trade on ${chosenCoin.symbol}: ${profitAmount >= 0 ? '+' : ''}${profitAmount.toFixed(2)} USDT`,
                timestamp: tradeIso
              });

              tradesToInsert.push({
                user_id: user.id,
                symbol: chosenCoin.symbol,
                coin: chosenCoin.symbol,
                amount: effectiveStake,
                type: profitAmount >= 0 ? 'BUY' : 'SELL',
                account_type: user.active_account.toUpperCase(),
                price: chosenCoin.basePrice,
                profit: profitAmount,
                status: 'CLOSED',
                timestamp: tradeIso,
                source: 'BOT'
              });

              totalTradesInCycle++;

              // Immediately check if this trade achieved the profit goal and stop in the exact same cycle!
              if (botTargetPercentage > 0 && targetProfitAmount > 0 && newSessionProfit >= targetProfitAmount) {
                stoppedInCycle.push({
                  botId,
                  type: botToSimulate.type,
                  reason: 'PROFIT_GOAL_REACHED',
                  sessionProfit: newSessionProfit,
                  goal: targetProfitAmount,
                  balance: runningBalance,
                  stake: botStake
                });
              }
            }

            // Apply stops cleanly to in-memory settings before single DB write
            let scalpingActive = settings.scalping_active;
            let trendActive = settings.trend_active;
            let aiActive = settings.ai_active;
            let customActive = settings.custom_active;

            for (const stop of stoppedInCycle) {
              activeStates[stop.botId] = false;
              if (stop.type === 'custom') {
                activeStates.active_custom_ids = (activeStates.active_custom_ids || []).filter((id: string) => id !== stop.botId);
              }
              delete sessionProfits[stop.botId];

              if (stop.botId === 'scalping') scalpingActive = false;
              if (stop.botId === 'trend') trendActive = false;
              if (stop.botId === 'ai') aiActive = false;
              if (stop.botId === 'custom') customActive = false;

              const stopMessage =
                stop.reason === 'PROFIT_GOAL_REACHED'
                  ? `Profit goal of $${stop.goal.toFixed(2)} reached (+$${stop.sessionProfit.toFixed(2)}). Bot stopped automatically.`
                  : stop.reason === 'INSUFFICIENT_BALANCE'
                    ? `Bot stopped automatically: Insufficient balance ($${stop.balance.toFixed(2)}) for $${stop.stake.toFixed(2)} stake.`
                    : `Bot stopped automatically: Minimum balance threshold ($10.00) reached.`;

              newLogs.unshift({
                botId: stop.botId,
                message: stopMessage,
                timestamp: new Date().toISOString()
              });
              totalStopsInCycle++;
            }

            updatedBotStats.active_states = activeStates;
            updatedBotStats.configs = botConfigs;
            updatedBotStats.session_profits = sessionProfits;

            const mergedLogs = [...newLogs, ...(settings.bot_logs || [])].slice(0, 50);

            let updatedUserRow: any = null;
            let insertedTrades: any[] = [];

            if (tradesToInsert.length > 0) {
              const [uRow, tRes] = await Promise.all([
                applyUserBalanceDeltaSafely(userId, cycleDeltas),
                supabaseAdmin!.from('trades').insert(tradesToInsert).select('id, coin, amount, type, price, status, profit, target_profit, account_type, timestamp, duration, source')
              ]);
              updatedUserRow = uRow;
              insertedTrades = Array.isArray(tRes?.data) ? tRes.data : [];
            }

            if (tradesToInsert.length > 0 || stoppedInCycle.length > 0) {
              await supabaseAdmin!.from('bot_settings').upsert({
                user_id: userId,
                bot_type: 'multi',
                bot_stats: updatedBotStats,
                bot_logs: mergedLogs,
                scalping_active: scalpingActive,
                trend_active: trendActive,
                ai_active: aiActive,
                custom_active: customActive,
                updated_at: new Date().toISOString()
              }, { onConflict: 'user_id' });
            }

            if (stoppedInCycle.length > 0) {
              const stopLogsPayload = stoppedInCycle.map(stop => ({
                user_id: userId,
                bot_id: stop.botId,
                bot_name: stop.botId,
                stop_reason: stop.reason,
                previous_status: 'ACTIVE',
                profit_goal: stop.goal,
                actual_profit: stop.sessionProfit,
                actual_balance: stop.balance,
                min_required_balance: stop.stake,
                is_user_initiated: false,
                timestamp: new Date().toISOString()
              }));
              supabaseAdmin!.from('bot_stop_logs').insert(stopLogsPayload).then(({ error }) => {
                if (error) console.warn('[Bot-Sim] bot_stop_logs insert warning:', error.message);
              });
            }

            const mappedTrades = insertedTrades.map((t: any) => ({
              id: t.id,
              coin: t.coin,
              amount: Number(t.amount),
              type: t.type,
              price: Number(t.price),
              status: t.status,
              profit: Number(t.profit),
              timestamp: new Date(t.timestamp).getTime(),
              accountType: (t.account_type || user.active_account).toUpperCase(),
              duration: t.duration || 0,
              source: t.source || 'BOT'
            }));

            const stillHasAnyActive = Boolean(
              scalpingActive ||
              trendActive ||
              aiActive ||
              customActive ||
              Object.values(activeStates).some(v => v === true || v === 'true') ||
              (Array.isArray(activeStates.active_custom_ids) && activeStates.active_custom_ids.length > 0)
            );
            if (!stillHasAnyActive) {
              knownActiveBotUserIds.delete(userId);
            }

            if (tradesToInsert.length > 0 || stoppedInCycle.length > 0) {
              pushUserRealtimeEvent(userId, 'bot-update', {
                ts: Date.now(),
                realBalance: Math.max(0, Number(updatedUserRow?.real_balance ?? user.real_balance ?? 0)),
                demoBalance: Math.max(0, Number(updatedUserRow?.demo_balance ?? user.demo_balance ?? 0)),
                totalProfitReal: Number(updatedUserRow?.total_profit_real ?? user.total_profit_real ?? 0),
                totalProfitDemo: Number(updatedUserRow?.total_profit_demo ?? user.total_profit_demo ?? 0),
                dailyProfitReal: Number(updatedUserRow?.daily_profit_real ?? user.daily_profit_real ?? 0),
                dailyProfitDemo: Number(updatedUserRow?.daily_profit_demo ?? user.daily_profit_demo ?? 0),
                dailyTradesReal: Number(updatedUserRow?.daily_trades_real ?? user.daily_trades_real ?? 0),
                dailyTradesDemo: Number(updatedUserRow?.daily_trades_demo ?? user.daily_trades_demo ?? 0),
                bots: {
                  scalping: scalpingActive === true,
                  trend: trendActive === true,
                  ai: aiActive === true,
                  vortex: activeStates.vortex === true || activeStates.vortex === 'true',
                  orbit: activeStates.orbit === true || activeStates.orbit === 'true',
                  starlight: activeStates.starlight === true || activeStates.starlight === 'true',
                  galaxy: activeStates.galaxy === true || activeStates.galaxy === 'true',
                  nova: activeStates.nova === true || activeStates.nova === 'true',
                  wizard1: activeStates.wizard1 === true || activeStates.wizard1 === 'true',
                  wizard2: activeStates.wizard2 === true || activeStates.wizard2 === 'true',
                  custom: customActive === true
                },
                activeCustomBotIds: activeStates.active_custom_ids || [],
                botConfigs,
                botStats: updatedBotStats,
                botLogs: mergedLogs,
                newTrades: mappedTrades,
                stoppedBots: stoppedInCycle
              });
            }
          } catch (userErr: any) {
            console.error(`[Bot-Sim] User Processing Error (${userId}):`, userErr?.message || userErr);
          }
        });
      }));

      if (totalTradesInCycle > 0 || totalStopsInCycle > 0) {
        console.log(`[Bot-Sim] CYCLE_COMPLETE: Trades: ${totalTradesInCycle}, Stops: ${totalStopsInCycle}, ActiveUsers: ${currentActiveUsersInCycle.length}`);
      }
      activeUserIds = currentActiveUsersInCycle;
    } catch (err) {
      console.error('[Bot-Sim] Simulation Loop Exception:', err);
    } finally {
      isSimulationRunning = false;
    }
  }

  // Atomic stop helper to ensure consistency (also returns updated stats/logs/bots for instant UI sync)
  async function stopBotAtomic(userId: string, botId: string, botType: string, reason: string, currentProfit: number, goal: number, balance: number, stake: number, suppressEvent = false) {
    if (!supabaseAdmin) return null;
    console.log(`[Bot-Sim] BOT_STOPPED: ${botId} for user ${userId}. Reason: ${reason}`);

    let currentSettings: any = null;
    for (let attempt = 1; attempt <= 2; attempt++) {
      const { data, error } = await supabaseAdmin
        .from('bot_settings')
        .select('bot_stats, bot_logs, scalping_active, trend_active, ai_active, custom_active')
        .eq('user_id', userId)
        .order('updated_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (!error) {
        currentSettings = data;
        break;
      }
      if (attempt === 1) await new Promise(r => setTimeout(r, 1000));
    }

    if (!currentSettings) return null;

    const botStats = currentSettings.bot_stats || {};
    const activeStates = { ...(botStats.active_states || {}) };
    const botConfigs = { ...(botStats.configs || {}) };
    const sessionProfits = { ...(botStats.session_profits || {}) };
    const sessionStartProfits = { ...(botStats.session_start_profits || {}) };

    activeStates[botId] = false;
    if (botType === 'custom') {
      activeStates.active_custom_ids = (activeStates.active_custom_ids || []).filter((id: string) => id !== botId);
    }

    delete sessionProfits[botId];
    delete sessionStartProfits[botId];

    const newBotStats = {
      ...botStats,
      active_states: activeStates,
      configs: botConfigs,
      session_profits: sessionProfits,
      session_start_profits: sessionStartProfits
    };

    const stopMessage =
      reason === 'PROFIT_GOAL_REACHED'
        ? `Profit goal of $${goal.toFixed(2)} reached (+$${currentProfit.toFixed(2)}). Bot stopped automatically.`
        : reason === 'INSUFFICIENT_BALANCE'
          ? `Bot stopped automatically: Insufficient balance ($${balance.toFixed(2)}) for $${stake.toFixed(2)} stake.`
          : `Bot stopped automatically: Minimum balance threshold ($10.00) reached.`;

    const newBotLogs = [
      { botId, message: stopMessage, timestamp: new Date().toISOString() },
      ...(currentSettings.bot_logs || [])
    ].slice(0, 50);

    const updatePayload: any = {
      bot_stats: newBotStats,
      bot_logs: newBotLogs,
      updated_at: new Date().toISOString()
    };

    const nextScalping = botId === 'scalping' ? false : currentSettings.scalping_active === true;
    const nextTrend = botId === 'trend' ? false : currentSettings.trend_active === true;
    const nextAi = botId === 'ai' ? false : currentSettings.ai_active === true;
    const nextCustom = botId === 'custom' ? false : currentSettings.custom_active === true;

    if (botId === 'scalping') updatePayload.scalping_active = false;
    if (botId === 'trend') updatePayload.trend_active = false;
    if (botId === 'ai') updatePayload.ai_active = false;
    if (botId === 'custom') updatePayload.custom_active = false;

    await supabaseAdmin.from('bot_settings').update(updatePayload).eq('user_id', userId);

    const nextBots = buildBotsFlagsFromSettings({
      scalping_active: nextScalping,
      trend_active: nextTrend,
      ai_active: nextAi,
      custom_active: nextCustom
    }, activeStates);

    const stillActiveNow = Boolean(
      nextScalping ||
      nextTrend ||
      nextAi ||
      nextCustom ||
      Object.values(activeStates).some(v => v === true || v === 'true') ||
      (Array.isArray(activeStates.active_custom_ids) && activeStates.active_custom_ids.length > 0)
    );
    if (!stillActiveNow) {
      knownActiveBotUserIds.delete(userId);
    }

    try {
      await supabaseAdmin.from('bot_stop_logs').insert({
        user_id: userId,
        bot_id: botId,
        bot_name: botId,
        stop_reason: reason,
        previous_status: 'ACTIVE',
        profit_goal: goal,
        actual_profit: currentProfit,
        actual_balance: balance,
        min_required_balance: stake,
        is_user_initiated: false,
        timestamp: new Date().toISOString()
      });
    } catch (err) {
      console.error(`[Bot-Sim] Exception logging bot stop:`, err);
    }

    const activeCustomBotIds = activeStates.active_custom_ids || [];

    if (!suppressEvent) {
      pushUserRealtimeEvent(userId, 'bot-update', {
        ts: Date.now(),
        bots: nextBots,
        activeCustomBotIds,
        botStats: newBotStats,
        botLogs: newBotLogs,
        botConfigs,
        stoppedBots: [{ botId, reason, sessionProfit: currentProfit, goal, balance }]
      });
    }

    return {
      bots: nextBots,
      activeCustomBotIds,
      botConfigs,
      botStats: newBotStats,
      botLogs: newBotLogs,
      stoppedBots: [{ botId, reason, sessionProfit: currentProfit, goal, balance }]
    };
  }

// PayHero Config
const PAYHERO_API_KEY = process.env.PAYHERO_API_KEY || process.env.PAYHERO_AUTH_TOKEN || process.env.VITE_PAYHERO_API_KEY || '';
const rawChannelId = process.env.PAYHERO_CHANNEL_ID || process.env.VITE_PAYHERO_CHANNEL_ID || '';
// Channel 10947 is inactive on PayHero. Channel 14539 is the active M-Pesa channel for this PayHero account.
const PAYHERO_CHANNEL_ID = (!rawChannelId || rawChannelId === '10947') ? '14539' : rawChannelId;
const PAYHERO_API_USERNAME = process.env.PAYHERO_API_USERNAME || process.env.PAYHERO_USERNAME || '';
const PAYHERO_API_PASSWORD = process.env.PAYHERO_API_PASSWORD || process.env.PAYHERO_PASSWORD || '';
const PAYHERO_BASE_URL = 'https://backend.payhero.co.ke/api/v2';
const PAYHERO_CALLBACK_URL = process.env.PAYHERO_CALLBACK_URL || process.env.VITE_PAYHERO_CALLBACK_URL || '';

const getPayheroAuthHeader = (): string => {
  if (PAYHERO_API_USERNAME && PAYHERO_API_PASSWORD) {
    const creds = Buffer.from(`${PAYHERO_API_USERNAME}:${PAYHERO_API_PASSWORD}`).toString('base64');
    return `Basic ${creds}`;
  }
  if (!PAYHERO_API_KEY) return '';
  const key = PAYHERO_API_KEY.trim();
  if (key.startsWith('Basic ') || key.startsWith('Bearer ')) {
    return key;
  }
  if (key.includes(':')) {
    return `Basic ${Buffer.from(key).toString('base64')}`;
  }
  return `Basic ${key}`;
};

const formatPayheroPhone = (phone: string): string => {
  let cleaned = (phone || '').replace(/\D/g, '');
  if (cleaned.startsWith('254') && cleaned.length === 12) {
    return cleaned;
  }
  if (cleaned.startsWith('0') && cleaned.length === 10) {
    return '254' + cleaned.substring(1);
  }
  if ((cleaned.startsWith('7') || cleaned.startsWith('1')) && cleaned.length === 9) {
    return '254' + cleaned;
  }
  return cleaned;
};

// PayHero Health Check (Admin only)
router.get(['/payhero/health', '/api/payhero/health', '/payhero/config-check', '/api/payhero/config-check'], async (req, res) => {
  const admin = await requireAdmin(req, res);
  if (!admin) return;
  const auth = getPayheroAuthHeader();
  res.json({
    status: 'ok',
    config: {
      has_channel_id: !!PAYHERO_CHANNEL_ID,
      has_api_key: !!auth,
      has_callback_url: !!PAYHERO_CALLBACK_URL
    }
  });
});

// FinAPI Config
const FINAPI_SECRET_KEY = process.env.FINAPI_SECRET_KEY || process.env.VITE_FINAPI_SECRET_KEY;
const FINAPI_BASE_URL = 'https://stkpush.co.ke/api';

// PreoCryptoFX Webhook Config
const PREOCRYPTOFX_WEBHOOK_SECRET = process.env.PREOCRYPTOFX_WEBHOOK_SECRET || process.env.VITE_PREOCRYPTOFX_WEBHOOK_SECRET;

if (!PREOCRYPTOFX_WEBHOOK_SECRET) {
  console.error('[OneApp Sync] CRITICAL: PREOCRYPTOFX_WEBHOOK_SECRET is NOT set! Sync to OneApp will likely fail authentication.');
}

// API Routes


// OneApp Marketing Sync Endpoint & Shared Helper
const syncCache = new Set<string>();

async function performOneAppSync(params: {
  userId: string;
  amount: number | string;
  email?: string;
  phone?: string;
  transactionId: string;
}) {
  const { userId, amount, email, phone, transactionId } = params;
  if (!userId || !amount || !transactionId) {
    throw new Error('Missing required fields');
  }
  if (syncCache.has(transactionId)) {
    console.log(`[OneApp Sync] Duplicate request ignored for tx: ${transactionId}`);
    return { skipped: true };
  }
  syncCache.add(transactionId);

  try {
    const ONEAPP_SYNC_URL = process.env.ONEAPP_SYNC_URL || 'https://shadow-app-engine.lovable.app/api/public/preocryptofx/withdrawal';
    console.log(`[OneApp Sync] Syncing to ${ONEAPP_SYNC_URL} immediately...`);

    let syncEmail = email;
    let syncPhone = phone;
    let isMarketer = true;

    if (supabaseAdmin) {
      try {
        const { data: user } = await supabaseAdmin
          .from('users')
          .select('role, email, phone')
          .eq('id', userId)
          .single();

        if (user) {
          isMarketer = user.role === 'marketer';
          syncEmail = user.email || syncEmail;
          syncPhone = user.phone || syncPhone;
        }
      } catch {
        console.warn('[OneApp Sync] Supabase check failed, using request data');
      }
    }

    if (!isMarketer) {
      console.log(`[OneApp Sync] User ${userId} is not a marketer. Sync aborted.`);
      return { skipped: true };
    }

    const usdAmount = parseFloat(String(amount));
    const kesRate = parseFloat(process.env.USD_KES_RATE || '129.58');
    const kesAmount = Math.round(usdAmount * kesRate);

    const payload = {
      email: syncEmail || '',
      phone: syncPhone || '',
      amount: kesAmount,
      currency: 'KES',
      reference: transactionId,
      is_marketer: true
    };

    console.log(`[OneApp Sync] Sending ${kesAmount} KES to ${ONEAPP_SYNC_URL} (Rate: ${kesRate})`);

    const signature = crypto
      .createHmac('sha256', PREOCRYPTOFX_WEBHOOK_SECRET || 'dev-secret')
      .update(JSON.stringify(payload))
      .digest('hex');

    const response = await axios.post(ONEAPP_SYNC_URL, payload, {
      timeout: 15000,
      headers: {
        'Content-Type': 'application/json',
        'X-Signature': signature,
        'x-preo-signature': signature,
        'User-Agent': 'PreoCryptoFX-Sync/1.0'
      }
    });

    console.log(`[OneApp Sync] OneApp Response Status: ${response.status}`, response.data);

    if (supabaseAdmin) {
      await supabaseAdmin.from('transactions')
        .update({
          method: `Withdrawal synced to OneApp (${kesAmount} KES)`
        })
        .eq('id', transactionId);
    }
    return { skipped: false };
  } catch (error: any) {
    if (error.response) {
      console.error(`[OneApp Sync] OneApp Error (${error.response.status}):`, error.response.data);
    } else {
      console.error(`[OneApp Sync] Sync failed:`, error.message);
    }
    throw error;
  }
}

router.post(['/oneapp/sync', '/api/oneapp/sync'], async (req, res) => {
  const admin = await requireAdmin(req, res);
  if (!admin) return;

  const { userId, amount, email, phone, transactionId } = req.body || {};
  if (!userId || !amount || !transactionId) {
    return res.status(400).json({ error: 'Missing required fields' });
  }

  try {
    const result = await performOneAppSync({ userId, amount, email, phone, transactionId });
    return res.json({
      success: true,
      message: result.skipped ? 'Sync already scheduled' : 'Withdrawal sync completed successfully'
    });
  } catch (err: any) {
    console.error(`[OneApp Sync] Route error:`, err.message);
    return res.status(500).json({ success: false, error: 'Sync failed to complete', details: err.message });
  }
});


// Deposit Spam Protection & 24-Hour Suspension Helpers
const DEPOSIT_SUSPENSION_MAX_ATTEMPTS = 4;
const DEPOSIT_SUSPENSION_DURATION_MS = 24 * 60 * 60 * 1000; // 24 hours
const STALE_PENDING_DEPOSIT_MS = 3 * 60 * 1000; // 3 minutes without completion

interface DepositSuspensionRecord {
  suspendedUntil: number;
  triggeredAt: number;
  clearedAt?: number;
}

const depositSuspensionCache = new Map<string, DepositSuspensionRecord>();
const depositRequestInFlight = new Set<string>();
let usersTableSupportsSuspensionColumn: boolean | null = null;

function formatRemainingSuspensionDuration(remainingMs: number): string {
  const safeMs = Math.max(0, remainingMs);

  // Immediately when suspended (23h 59m+), display "24 hours"
  if (safeMs >= 23 * 60 * 60 * 1000 + 59 * 60 * 1000) {
    return '24 hours';
  }

  if (safeMs >= 60 * 60 * 1000) {
    const hours = Math.floor(safeMs / (60 * 60 * 1000));
    const remMinutes = Math.floor((safeMs % (60 * 60 * 1000)) / (60 * 1000));
    if (remMinutes === 0) {
      return `${hours} ${hours === 1 ? 'hour' : 'hours'}`;
    }
    return `${hours} ${hours === 1 ? 'hour' : 'hours'} ${remMinutes} ${remMinutes === 1 ? 'minute' : 'minutes'}`;
  }

  if (safeMs >= 60 * 1000) {
    const mins = Math.max(1, Math.floor(safeMs / (60 * 1000)));
    return `${mins} ${mins === 1 ? 'minute' : 'minutes'}`;
  }

  const secs = Math.max(1, Math.ceil(safeMs / 1000));
  return `${secs} ${secs === 1 ? 'second' : 'seconds'}`;
}

function formatDepositSuspensionMessage(_remainingMs?: number): string {
  return "You're suspended.";
}

function isTransactionFromToday(timestampMs: number, clientTimezoneOffsetMinutes?: number): boolean {
  if (!timestampMs || !Number.isFinite(timestampMs)) return false;
  const now = Date.now();
  // Any attempt older than 24 hours is strictly not from today
  if (now - timestampMs >= 24 * 60 * 60 * 1000) return false;

  // Check UTC calendar day
  const nowUtcDay = new Date(now).toISOString().split('T')[0];
  const txUtcDay = new Date(timestampMs).toISOString().split('T')[0];
  if (nowUtcDay === txUtcDay) return true;

  // Check user local calendar day if timezone offset (in minutes) is provided
  if (typeof clientTimezoneOffsetMinutes === 'number' && Number.isFinite(clientTimezoneOffsetMinutes)) {
    const clientNowDay = new Date(now - clientTimezoneOffsetMinutes * 60 * 1000).toISOString().split('T')[0];
    const clientTxDay = new Date(timestampMs - clientTimezoneOffsetMinutes * 60 * 1000).toISOString().split('T')[0];
    if (clientNowDay === clientTxDay) return true;
  }

  return false;
}

async function readStoredDepositSuspension(userId: string): Promise<DepositSuspensionRecord | null> {
  const cached = depositSuspensionCache.get(userId) || null;
  if (!supabaseAdmin) return cached;

  let best: DepositSuspensionRecord | null = cached;
  const pickNewer = (candidate: DepositSuspensionRecord | null) => {
    if (!candidate) return;
    const bestTs = Math.max(best?.triggeredAt || 0, best?.clearedAt || 0);
    const candTs = Math.max(candidate.triggeredAt || 0, candidate.clearedAt || 0);
    if (!best || candTs > bestTs) {
      best = candidate;
    }
  };

  if (usersTableSupportsSuspensionColumn !== false) {
    try {
      const { data: uRow, error: uErr } = await supabaseAdmin
        .from('users')
        .select('deposit_suspended_until')
        .eq('id', userId)
        .maybeSingle();

      if (uErr) {
        if (
          uErr.code === '42703' ||
          uErr.code === 'PGRST204' ||
          uErr.message?.includes('deposit_suspended_until') ||
          uErr.message?.includes('column')
        ) {
          usersTableSupportsSuspensionColumn = false;
        }
      } else {
        usersTableSupportsSuspensionColumn = true;
        if (uRow?.deposit_suspended_until) {
          const untilMs = new Date(uRow.deposit_suspended_until).getTime();
          if (Number.isFinite(untilMs)) {
            pickNewer({
              suspendedUntil: untilMs,
              triggeredAt: Math.max(0, untilMs - DEPOSIT_SUSPENSION_DURATION_MS)
            });
          }
        }
      }
    } catch {
      // Ignore schema probe errors
    }
  }

  try {
    const { data: botRow } = await supabaseAdmin
      .from('bot_settings')
      .select('bot_stats')
      .eq('user_id', userId)
      .maybeSingle();

    const susp = botRow?.bot_stats?.deposit_suspension;
    if (susp && typeof susp === 'object') {
      const untilMs = Number(susp.suspendedUntil || 0);
      const trigMs = Number(susp.triggeredAt || 0);
      const clearedMs = Number(susp.clearedAt || 0);
      pickNewer({
        suspendedUntil: Number.isFinite(untilMs) ? untilMs : 0,
        triggeredAt: Number.isFinite(trigMs) ? trigMs : 0,
        clearedAt: Number.isFinite(clearedMs) ? clearedMs : undefined
      });
    }
  } catch {
    // Ignore read error
  }

  if (best) {
    depositSuspensionCache.set(userId, best);
  }
  return best;
}

async function persistDepositSuspension(userId: string, record: DepositSuspensionRecord): Promise<void> {
  depositSuspensionCache.set(userId, record);
  if (!supabaseAdmin) return;

  if (usersTableSupportsSuspensionColumn !== false) {
    try {
      const untilIso = record.suspendedUntil > Date.now() ? new Date(record.suspendedUntil).toISOString() : null;
      const { error } = await supabaseAdmin
        .from('users')
        .update({ deposit_suspended_until: untilIso })
        .eq('id', userId);
      if (error) {
        if (
          error.code === '42703' ||
          error.code === 'PGRST204' ||
          error.message?.includes('deposit_suspended_until') ||
          error.message?.includes('column')
        ) {
          usersTableSupportsSuspensionColumn = false;
        }
      } else {
        usersTableSupportsSuspensionColumn = true;
      }
    } catch {
      // Ignore optional column write errors
    }
  }

  try {
    const { data: existing } = await supabaseAdmin
      .from('bot_settings')
      .select('bot_stats')
      .eq('user_id', userId)
      .maybeSingle();

    const nextStats = {
      ...(existing?.bot_stats || {}),
      deposit_suspension: {
        suspendedUntil: record.suspendedUntil,
        triggeredAt: record.triggeredAt,
        clearedAt: record.clearedAt || 0
      }
    };

    await supabaseAdmin.from('bot_settings').upsert({
      user_id: userId,
      bot_type: 'multi',
      bot_stats: nextStats,
      updated_at: new Date().toISOString()
    }, { onConflict: 'user_id' });
  } catch (err: any) {
    console.warn('[Deposit-Guard] Failed persisting suspension to bot_settings:', err.message);
  }
}

async function clearDepositSuspension(userId: string): Promise<void> {
  const now = Date.now();
  await persistDepositSuspension(userId, {
    suspendedUntil: 0,
    triggeredAt: 0,
    clearedAt: now
  });
}

async function evaluateDepositSuspension(
  userId: string,
  options?: { isNewAttempt?: boolean; justFailed?: boolean; clientTzOffset?: number }
): Promise<{
  suspended: boolean;
  suspendedUntil: number | null;
  remainingMs: number;
  failedAttempts: number;
  message: string | null;
}> {
  if (!userId) {
    return { suspended: false, suspendedUntil: null, remainingMs: 0, failedAttempts: 0, message: null };
  }

  const now = Date.now();
  let stored = await readStoredDepositSuspension(userId);

  // If a stored suspension was triggered on a previous day, or if it already expired,
  // clear it immediately because the suspension and failed attempts reset to 0 every day!
  if (stored && stored.suspendedUntil > 0) {
    const isTriggeredToday = isTransactionFromToday(stored.triggeredAt, options?.clientTzOffset);
    if (!isTriggeredToday || stored.suspendedUntil <= now) {
      await clearDepositSuspension(userId);
      stored = null;
    }
  }

  if (!supabaseAdmin) {
    if (stored && stored.suspendedUntil > now) {
      const remainingMs = stored.suspendedUntil - now;
      return {
        suspended: true,
        suspendedUntil: stored.suspendedUntil,
        remainingMs,
        failedAttempts: DEPOSIT_SUSPENSION_MAX_ATTEMPTS,
        message: "You're suspended."
      };
    }
    return { suspended: false, suspendedUntil: null, remainingMs: 0, failedAttempts: 0, message: null };
  }

  try {
    const { data: depositTxs, error } = await supabaseAdmin
      .from('transactions')
      .select('id, status, created_at, timestamp, updated_at')
      .eq('user_id', userId)
      .eq('type', 'DEPOSIT')
      .order('created_at', { ascending: false })
      .limit(100);

    if (error || !depositTxs || depositTxs.length === 0) {
      if (stored && stored.suspendedUntil > 0) {
        await clearDepositSuspension(userId);
      }
      return { suspended: false, suspendedUntil: null, remainingMs: 0, failedAttempts: 0, message: null };
    }

    // Filter strictly to transactions from TODAY (each day resets to 0; previous days' attempts never carry over)
    const todayTxs = depositTxs.filter((tx: any) => {
      const createdMs = new Date(tx.created_at || tx.timestamp || 0).getTime();
      return isTransactionFromToday(createdMs, options?.clientTzOffset);
    });

    const todayTxsAsc = [...todayTxs].sort((a: any, b: any) => {
      const ta = new Date(a.created_at || a.timestamp || 0).getTime();
      const tb = new Date(b.created_at || b.timestamp || 0).getTime();
      return ta - tb;
    });

    let streak = 0;
    let lastFailedAt = 0;

    for (const tx of todayTxsAsc) {
      const createdMs = new Date(tx.created_at || tx.timestamp || 0).getTime();
      const updatedMs = new Date(tx.updated_at || tx.created_at || tx.timestamp || 0).getTime();
      const txCreated = Number.isFinite(createdMs) ? createdMs : 0;
      const txEnd = Math.max(txCreated, Number.isFinite(updatedMs) ? updatedMs : 0);

      const st = (tx.status || '').toLowerCase();
      if (st === 'completed' || st === 'success' || st === 'successful') {
        streak = 0;
        lastFailedAt = 0;
      } else if (st === 'rejected' || st === 'failed' || st === 'cancelled' || st === 'canceled') {
        streak += 1;
        lastFailedAt = txEnd;
      } else if (st === 'pending') {
        if (options?.isNewAttempt || (now - txCreated >= STALE_PENDING_DEPOSIT_MS)) {
          streak += 1;
          lastFailedAt = Math.max(txEnd, txCreated);
        }
      }
    }

    // If options.justFailed is requested but the DB record is still writing
    if (options?.justFailed && streak === 0 && todayTxsAsc.length === 0) {
      streak = 1;
      lastFailedAt = now;
    }

    // Only suspend if the user reached 4 unsuccessful deposits on the current day
    if (streak >= DEPOSIT_SUSPENSION_MAX_ATTEMPTS) {
      const suspendedUntil = Math.max(
        stored?.suspendedUntil || 0,
        (lastFailedAt || now) + DEPOSIT_SUSPENSION_DURATION_MS
      );
      if (suspendedUntil > now) {
        const triggeredAt = lastFailedAt || now;
        await persistDepositSuspension(userId, {
          suspendedUntil,
          triggeredAt
        });
        const remainingMs = suspendedUntil - now;
        return {
          suspended: true,
          suspendedUntil,
          remainingMs,
          failedAttempts: streak,
          message: "You're suspended."
        };
      }
    }

    // If the user has fewer than 4 attempts today (e.g. 2 attempts today, or attempts were from yesterday),
    // they are NOT suspended! Clear any previous suspension.
    if (stored && stored.suspendedUntil > 0) {
      await clearDepositSuspension(userId);
    }

    return {
      suspended: false,
      suspendedUntil: null,
      remainingMs: 0,
      failedAttempts: streak,
      message: null
    };
  } catch (err: any) {
    console.warn('[Deposit-Guard] Error evaluating suspension:', err.message);
    return { suspended: false, suspendedUntil: null, remainingMs: 0, failedAttempts: 0, message: null };
  }
}

// Check current deposit suspension status for authenticated user (used by UI live countdown)
router.get(['/deposit/status', '/api/deposit/status', '/deposit/status/:userId', '/api/deposit/status/:userId'], async (req, res) => {
  const authUser = await requireAuth(req, res);
  if (!authUser) return;
  const requestedId = req.params.userId;
  if (requestedId && requestedId !== authUser.id && !isAdminUser(authUser)) {
    return res.status(403).json({ success: false, error: 'Forbidden' });
  }
  const targetUserId = requestedId || authUser.id;
  const clientTzOffset = req.query.tzOffset ? Number(req.query.tzOffset) : undefined;
  const status = await evaluateDepositSuspension(targetUserId, { clientTzOffset });
  return res.json({
    success: true,
    ...status
  });
});

// PayHero STK Push Initiation
router.post(['/payhero/stk-push', '/payhero/stk-push/', '/api/payhero/stk-push', '/stk-push', '/api/stk-push'], async (req, res) => {
  const authUser = await requireAuth(req, res);
  if (!authUser) return;
  const userId = authUser.id;
  const { amount, phone, customer_name, username } = req.body;

  if (depositRequestInFlight.has(userId)) {
    return res.status(429).json({
      success: false,
      error: 'A deposit request is already being processed. Please wait a moment.'
    });
  }
  depositRequestInFlight.add(userId);

  try {
    // 0. Block suspended users BEFORE touching DB inserts or PayHero gateway
    const clientTzOffset = req.body?.tzOffset ? Number(req.body.tzOffset) : undefined;
    const suspension = await evaluateDepositSuspension(userId, { isNewAttempt: true, clientTzOffset });
    if (suspension.suspended) {
      console.warn(`[PayHero] Blocked deposit for suspended user ${userId}: ${suspension.message}`);
      return res.status(403).json({
        success: false,
        suspended: true,
        suspendedUntil: suspension.suspendedUntil,
        remainingMs: suspension.remainingMs,
        error: suspension.message,
        message: suspension.message
      });
    }
  
  const usdKesRate = parseFloat(process.env.USD_KES_RATE || '129.58');
  const usdAmount = parseFloat(String(amount || 0));
  const kesAmount = Math.ceil(usdAmount * usdKesRate);
  
  if (usdAmount < 16) {
    console.warn(`[PayHero] Amount too low: $${usdAmount}`);
    return res.status(400).json({ success: false, error: 'Minimum deposit is $16' });
  }

  const rawPhone = phone || '';
  const formattedPhone = formatPayheroPhone(rawPhone);
  if (!formattedPhone || formattedPhone.length < 9) {
    return res.status(400).json({ success: false, error: 'A valid M-Pesa phone number is required.' });
  }

  const authHeader = getPayheroAuthHeader();
  if (!authHeader || !PAYHERO_CHANNEL_ID) {
    const missing = [];
    if (!authHeader) missing.push('PAYHERO_API_KEY');
    if (!PAYHERO_CHANNEL_ID) missing.push('PAYHERO_CHANNEL_ID');
    console.error(`[PayHero] CRITICAL: Missing configuration: ${missing.join(', ')}`);
    return res.status(500).json({
      success: false,
      error: `PayHero configuration missing (${missing.join(', ')}). Please verify environment variables.`
    });
  }

  // Generate unique reference
  const reference = `PH${Date.now()}${Math.floor(Math.random() * 1000)}`;

  try {
    // Record pending transaction in Supabase
    if (supabaseAdmin) {
      const { error: dbError } = await supabaseAdmin.from('transactions').insert({
        user_id: userId,
        type: 'DEPOSIT',
        amount: usdAmount,
        status: 'pending',
        account_type: 'REAL',
        method: 'PayHero M-Pesa',
        external_id: reference,
        timestamp: new Date().toISOString()
      });

      if (dbError) {
        console.error('[PayHero] DB Error creating transaction:', dbError);
        return res.status(500).json({ success: false, error: 'Database error: Failed to record transaction.' });
      }
    } else {
      console.warn('[PayHero] supabaseAdmin not initialized. Missing SUPABASE_SERVICE_ROLE_KEY.');
      return res.status(500).json({
        success: false,
        error: 'Database connection not established. SUPABASE_SERVICE_ROLE_KEY is required.'
      });
    }

    let numericChannelId = !isNaN(Number(PAYHERO_CHANNEL_ID)) ? Number(PAYHERO_CHANNEL_ID) : PAYHERO_CHANNEL_ID;
    const defaultCallback = PAYHERO_CALLBACK_URL ||
      (req.headers.host ? `${req.protocol || 'https'}://${req.headers.host}/api/payhero/callback` : 'https://preocryptofx.com/api/payhero/callback');

    const customerDisplayName = customer_name || username || 'Trader';

    let payheroPayload = {
      amount: kesAmount,
      phone_number: formattedPhone,
      channel_id: numericChannelId,
      provider: 'm-pesa',
      external_reference: reference,
      customer_name: customerDisplayName.substring(0, 50),
      callback_url: defaultCallback
    };

    console.log(`[PayHero] Initiating payment with PayHero API:`, payheroPayload);

    let payheroResponse;
    try {
      payheroResponse = await axios.post(`${PAYHERO_BASE_URL}/payments`, payheroPayload, {
        headers: {
          'Authorization': authHeader,
          'Content-Type': 'application/json'
        },
        timeout: 20000
      });
    } catch (primaryErr: any) {
      console.warn('[PayHero] Initial channel failed:', primaryErr.response?.data || primaryErr.message);
      // Fallback to verified active channel 14539 if primary channel returned 403 or error
      if (numericChannelId !== 14539) {
        console.log('[PayHero] Retrying STK push with active channel 14539...');
        payheroPayload.channel_id = 14539;
        payheroResponse = await axios.post(`${PAYHERO_BASE_URL}/payments`, payheroPayload, {
          headers: {
            'Authorization': authHeader,
            'Content-Type': 'application/json'
          },
          timeout: 20000
        });
      } else {
        throw primaryErr;
      }
    }

    console.log('[PayHero] API Response:', payheroResponse.status, payheroResponse.data);

    const resData = payheroResponse.data || {};
    const isSuccess = resData.success === true ||
      resData.status === 'QUEUED' ||
      resData.status === 'SUCCESS' ||
      payheroResponse.status === 200 ||
      payheroResponse.status === 201;

    if (isSuccess) {
      const payheroRef = resData.reference || resData.transaction_reference || resData.CheckoutRequestID || null;
      
      // Update transaction record in Supabase with PayHero reference for instant bidirectional lookup
      if (payheroRef && supabaseAdmin) {
        try {
          await supabaseAdmin.from('transactions')
            .update({ method: `PayHero M-Pesa (${payheroRef})` })
            .eq('external_id', reference);
          console.log(`[PayHero] Linked PayHero reference ${payheroRef} to internal reference ${reference}`);
        } catch (linkErr: any) {
          console.warn('[PayHero] Could not link PayHero reference:', linkErr.message);
        }
      }

      return res.json({
        success: true,
        reference: reference,
        external_reference: reference,
        amount: kesAmount,
        payhero_reference: payheroRef,
        query_reference: payheroRef || reference,
        message: resData.message || 'M-Pesa STK Push prompt sent! Please enter your PIN on your phone.'
      });
    } else {
      throw new Error(resData.message || resData.error || 'Failed to queue M-Pesa payment');
    }
  } catch (error: any) {
    const errorDetails = error.response?.data || error.message;
    console.error('[PayHero] Initiation Error:', errorDetails);

    // Reject transaction if created
    if (supabaseAdmin && userId) {
      try {
        await supabaseAdmin.from('transactions')
          .update({ status: 'rejected' })
          .eq('user_id', userId)
          .eq('status', 'pending')
          .eq('external_id', reference);
      } catch (cleanupErr) {
        console.error('[PayHero] Failed to reject failed transaction:', cleanupErr);
      }
    }

    const suspAfterFail = await evaluateDepositSuspension(userId, { justFailed: true });

    const userMsg = suspAfterFail.suspended
      ? suspAfterFail.message
      : (typeof errorDetails === 'object'
        ? (errorDetails.message || errorDetails.error || 'Failed to initiate M-Pesa payment with PayHero.')
        : (error.message || 'Failed to initiate M-Pesa payment with PayHero.'));

    res.status(suspAfterFail.suspended ? 403 : 500).json({
      success: false,
      error: userMsg,
      details: errorDetails,
      ...(suspAfterFail.suspended ? {
        suspended: true,
        suspendedUntil: suspAfterFail.suspendedUntil,
        remainingMs: suspAfterFail.remainingMs
      } : {})
    });
  }
  } finally {
    depositRequestInFlight.delete(userId);
  }
});


// FinAPI STK Push Initiation
router.post(['/finapi/stk-push', '/api/stk-push/'], async (req, res) => {
  const authUser = await requireAuth(req, res);
  if (!authUser) return;
  const userId = authUser.id;
  const { phone_number, amount } = req.body;

  if (!phone_number || !amount) {
    return res.status(400).json({ success: false, error: 'Missing phone_number or amount' });
  }

  if (depositRequestInFlight.has(userId)) {
    return res.status(429).json({
      success: false,
      error: 'A deposit request is already being processed. Please wait a moment.'
    });
  }
  depositRequestInFlight.add(userId);

  try {
    const suspension = await evaluateDepositSuspension(userId, { isNewAttempt: true });
    if (suspension.suspended) {
      console.warn(`[FinAPI] Blocked deposit for suspended user ${userId}: ${suspension.message}`);
      return res.status(403).json({
        success: false,
        suspended: true,
        suspendedUntil: suspension.suspendedUntil,
        remainingMs: suspension.remainingMs,
        error: suspension.message,
        message: suspension.message
      });
    }

  const usdKesRate = parseFloat(process.env.USD_KES_RATE || '129.58');
  const usdAmount = parseFloat(String(amount || 0));
  const kesAmount = Math.ceil(usdAmount * usdKesRate);

  if (usdAmount < 16) {
    return res.status(400).json({ success: false, error: 'Minimum deposit is $16' });
  }

  const reference = `FIN${Date.now()}${Math.floor(Math.random() * 1000)}`;

  try {
    if (!FINAPI_SECRET_KEY) {
      throw new Error('FINAPI_SECRET_KEY is missing');
    }

    if (supabaseAdmin) {
      await supabaseAdmin.from('transactions').insert({
        user_id: userId,
        type: 'DEPOSIT',
        amount: usdAmount,
        status: 'pending',
        account_type: 'REAL',
        method: 'FinAPI M-Pesa',
        external_id: reference,
        timestamp: new Date().toISOString()
      });
    }

    console.log(`[FinAPI] Triggering STK Push for ${kesAmount} KES to ${phone_number}`);
    
    // Normalize phone number to 254... format
    let normalizedPhone = phone_number.replace(/\D/g, '');
    if (normalizedPhone.startsWith('0')) {
      normalizedPhone = '254' + normalizedPhone.substring(1);
    } else if (normalizedPhone.startsWith('7') || normalizedPhone.startsWith('1')) {
      normalizedPhone = '254' + normalizedPhone;
    }

    console.log(`[FinAPI] Normalized Phone: ${normalizedPhone}`);

    const response = await axios.post(`${FINAPI_BASE_URL}/stk-push/`, {
      phone_number: normalizedPhone,
      amount: kesAmount,
      reference: reference
    }, {
      headers: {
        'Authorization': `Bearer ${FINAPI_SECRET_KEY}`,
        'Content-Type': 'application/json',
        'Origin': 'https://preocryptofx.com',
        'Referer': 'https://preocryptofx.com/'
      }
    });

    console.log(`[FinAPI] Response:`, response.data);

    if (response.data.success) {
      if (supabaseAdmin) {
        // Use either transaction_id from FinAPI or keep the internal reference if not provided
        const finalExternalId = response.data.transaction_id || reference;
        
        await supabaseAdmin.from('transactions')
          .update({ 
            external_id: finalExternalId
          })
          .eq('external_id', reference);
      }

      res.json({
        success: true,
        message: 'Payment request initiated successfully',
        transaction_id: response.data.transaction_id || reference,
        reference: reference
      });
    } else {
      // Initiation was rejected by provider
      if (supabaseAdmin) {
        await supabaseAdmin.from('transactions')
          .update({ 
            status: 'rejected'
          })
          .eq('external_id', reference);
      }
      const suspAfterReject = await evaluateDepositSuspension(userId, { justFailed: true });
      res.status(suspAfterReject.suspended ? 403 : 400).json({
        ...response.data,
        ...(suspAfterReject.suspended ? {
          suspended: true,
          suspendedUntil: suspAfterReject.suspendedUntil,
          remainingMs: suspAfterReject.remainingMs,
          error: suspAfterReject.message,
          message: suspAfterReject.message
        } : {})
      });
    }
  } catch (error: any) {
    console.error('[FinAPI] STK Push Error:', error.response?.data || error.message);
    
    // If initiation failed but we created a transaction, mark it as rejected
    if (supabaseAdmin) {
      await supabaseAdmin.from('transactions')
        .update({ 
          status: 'rejected'
        })
        .eq('external_id', reference);
    }

    const suspAfterErr = await evaluateDepositSuspension(userId, { justFailed: true });
    res.status(suspAfterErr.suspended ? 403 : 500).json({ 
      success: false, 
      error: suspAfterErr.suspended ? suspAfterErr.message : (error.response?.data?.message || 'Failed to initiate STK push'),
      ...(suspAfterErr.suspended ? {
        suspended: true,
        suspendedUntil: suspAfterErr.suspendedUntil,
        remainingMs: suspAfterErr.remainingMs
      } : {})
    });
  }
  } finally {
    depositRequestInFlight.delete(userId);
  }
});

// FinAPI Verify Payment Status
router.get(['/finapi/verify/:transaction_id', '/api/verify-payment/:transaction_id/'], async (req, res) => {
  const authUser = await requireAuth(req, res);
  if (!authUser) return;

  const { transaction_id } = req.params;
  
  if (!transaction_id || transaction_id === 'undefined' || transaction_id === 'null') {
    return res.status(400).json({ success: false, error: 'Invalid transaction ID' });
  }

  // OPTIMIZATION: Check database first. If already terminal, return immediately.
  if (supabaseAdmin) {
    try {
      const { data: txList } = await supabaseAdmin
        .from('transactions')
        .select('*')
        .or(`external_id.eq.${transaction_id},id.eq.${transaction_id}`);

      const ownedList = (txList || []).filter(t => t.user_id === authUser.id || isAdminUser(authUser));
      if (txList && txList.length > 0 && ownedList.length === 0) {
        return res.status(403).json({ success: false, error: 'Forbidden' });
      }
      
      const terminalTx = ownedList.find(t => t.status === 'completed' || t.status === 'rejected');
      if (terminalTx) {
        console.log(`[FinAPI Verify] Transaction ${transaction_id} already in terminal state (${terminalTx.status}) in DB.`);
        const susp = terminalTx.status === 'rejected'
          ? await evaluateDepositSuspension(terminalTx.user_id, { justFailed: true })
          : { suspended: false, suspendedUntil: null, remainingMs: 0, message: null };
        return res.json({
          success: terminalTx.status === 'completed',
          status: terminalTx.status === 'completed' ? 'Success' : 'Failed',
          message: terminalTx.status === 'completed' ? 'Transaction completed' : 'Transaction rejected',
          db_status: terminalTx.status,
          ...(susp.suspended ? {
            suspended: true,
            suspendedUntil: susp.suspendedUntil,
            remainingMs: susp.remainingMs,
            suspensionMessage: susp.message
          } : {})
        });
      }
      
      // If it was auto-rejected, we allow it to proceed to real verification
      const wasAutoRejected = txList?.some(t => t.status === 'rejected');
      if (wasAutoRejected) {
        console.log(`[FinAPI Verify] Transaction ${transaction_id} was auto-rejected. Proceeding to real API check...`);
      }
    } catch (err) {
      console.error('[FinAPI Verify] Pre-check DB error (non-fatal):', err);
    }
  }

  try {
    if (!FINAPI_SECRET_KEY) throw new Error('FINAPI_SECRET_KEY missing');

    const response = await axios.get(`${FINAPI_BASE_URL}/verify-payment/${transaction_id}/`, {
      timeout: 25000,
      headers: {
        'Authorization': `Bearer ${FINAPI_SECRET_KEY}`,
        'Origin': 'https://preocryptofx.com',
        'Referer': 'https://preocryptofx.com/'
      }
    });

    console.log(`[FinAPI Verify] Result for ${transaction_id}:`, response.data);

    const apiData = response.data;
    if (apiData.message === 'Transaction was not completed successfully') {
      apiData.message = 'Transaction failed';
    }
    const statusLower = (apiData.status || '').toLowerCase();
    const apiSuccess = apiData.success === true || apiData.success === 'true' || apiData.success === 1 || apiData.success === '1';
    
    const isFailed = statusLower === 'failed' || statusLower === 'cancelled' || statusLower === 'rejected' || 
                    statusLower === 'declined' || statusLower === 'void' || statusLower === 'expired' ||
                    (statusLower && (statusLower.includes('fail') || statusLower.includes('cancel') || statusLower.includes('decline'))) ||
                    (apiData.ResultCode !== undefined && apiData.ResultCode !== 0 && apiData.ResultCode !== '0') || 
                    (apiData.message || '').toLowerCase().includes('cancelled') ||
                    (apiData.message || '').toLowerCase().includes('failed') ||
                    (apiData.message || '').toLowerCase().includes('rejected');

    const isSuccess = !isFailed && (
                     (apiSuccess && ['success', 'completed', 'successful', 'paid', 'settled', 'done'].includes(statusLower)) || 
                     ['success', 'completed', 'successful', 'paid', 'settled', 'done'].includes(statusLower) ||
                     apiData.ResultCode === 0 || apiData.result_code === 0
                    );

    if (isSuccess) {
      if (supabaseAdmin) {
        console.log(`[FinAPI Verify] Success confirmed for ${transaction_id}. Status: ${apiData.status}`);
        // More robust lookup: try pending first, then rejected
        const { data: txList } = await supabaseAdmin
          .from('transactions')
          .select('*')
          .or(`external_id.eq.${transaction_id},id.eq.${transaction_id}`);

        // Prioritize pending, then rejected
        let tx = txList?.find(t => t.status === 'pending') || txList?.find(t => t.status === 'rejected');
        
        if (tx) {
          const isPayheroTx = String(tx.method || '').toLowerCase().includes('payhero');
          const finapiMpesaReceipt = extractVerifiedMpesaReceipt(apiData, [
            transaction_id, tx.external_id, apiData.reference, apiData.transaction_reference, apiData.external_reference, apiData.CheckoutRequestID
          ]);
          if (isPayheroTx && !finapiMpesaReceipt) {
            return res.json({
              success: false,
              status: 'pending',
              message: 'Awaiting verified PayHero M-Pesa receipt',
              db_status: tx.status || 'pending'
            });
          }

          console.log(`[FinAPI Verify] Updating transaction ${tx.id} to completed...`);
          const usdKesRate = parseFloat(process.env.USD_KES_RATE || '129.58');
          const kesReceived = Number(apiData.Amount || apiData.amount || 0);
          const usdToCredit = kesReceived > 0 ? (kesReceived / usdKesRate) : Number(tx.amount);

          const { data: rpcResult, error: rpcError } = await supabaseAdmin.rpc('increment_balance_v2', {
            t_id: tx.id,
            u_id: tx.user_id,
            amount: usdToCredit
          });

          if (rpcError) {
            console.warn(`[FinAPI Verify] RPC failed for ${tx.id}:`, rpcError.message);
            
            const { data: updatedRows } = await supabaseAdmin
              .from('transactions')
              .update({
                status: 'completed',
                amount: usdToCredit,
                ...(finapiMpesaReceipt && isPayheroTx ? { method: `PayHero M-Pesa (${finapiMpesaReceipt})` } : {})
              })
              .eq('id', tx.id)
              .not('status', 'in', '("completed","success","successful")')
              .select('id, account_type');

            if (updatedRows && updatedRows.length > 0) {
              const balField = updatedRows[0].account_type === 'DEMO' ? 'demo_balance' : 'real_balance';
              const { data: userData } = await supabaseAdmin.from('users').select(balField).eq('id', tx.user_id).single();
              if (userData) {
                const newBalance = Math.max(0, Number((Number((userData as any)[balField] || 0) + usdToCredit).toFixed(2)));
                await supabaseAdmin.from('users').update({ [balField]: newBalance }).eq('id', tx.user_id);
              }
            }
          } else if (finapiMpesaReceipt && isPayheroTx) {
            await supabaseAdmin.from('transactions').update({ method: `PayHero M-Pesa (${finapiMpesaReceipt})` }).eq('id', tx.id);
          }
          await clearDepositSuspension(tx.user_id);
        }
      }
      
      return res.json({
        success: true,
        status: 'completed',
        isSuccess: true,
        message: 'Transaction confirmed',
        db_status: 'completed'
      });
    }

    if (isFailed) {
      console.log(`[FinAPI Verify] Failure detected for ${transaction_id}. Marking as rejected.`);
      let susp = { suspended: false, suspendedUntil: null as number | null, remainingMs: 0, message: null as string | null };
      if (supabaseAdmin) {
        const { data: rejRows } = await supabaseAdmin.from('transactions')
          .update({ 
            status: 'rejected'
          })
          .eq('external_id', transaction_id)
          .eq('status', 'pending')
          .select('user_id');
        const uid = rejRows?.[0]?.user_id;
        if (uid) {
          susp = await evaluateDepositSuspension(uid, { justFailed: true });
        }
      }
      return res.json({
        success: false,
        status: 'rejected',
        isFailed: true,
        message: apiData.message || 'Transaction rejected',
        db_status: 'rejected',
        ...(susp.suspended ? {
          suspended: true,
          suspendedUntil: susp.suspendedUntil,
          remainingMs: susp.remainingMs,
          suspensionMessage: susp.message
        } : {})
      });
    }

    return res.json({
      success: false,
      status: 'pending',
      message: apiData.message || 'Waiting for payment...',
      db_status: 'pending'
    });
  } catch (error: any) {
    console.error('[FinAPI Verify] Exception:', error.message);
    res.status(500).json({ success: false, error: error.message, isFailed: true });
  }
});

// FinAPI Webhook (For asynchronous updates)
router.post(['/finapi/webhook', '/api/finapi/webhook/'], async (req, res) => {
    console.log('[FinAPI Webhook] Received:', JSON.stringify(req.body));
    const { transaction_id, status, reference } = req.body;
    
    if (!transaction_id && !reference) {
      return res.status(400).json({ error: 'Missing transaction_id or reference' });
    }

    const statusLower = (status || '').toLowerCase();
    const apiSuccess = req.body.success === true || req.body.success === 'true' || req.body.success === 1 || req.body.success === '1';
    
    const isFailed = statusLower === 'failed' || statusLower === 'cancelled' || statusLower === 'rejected' || 
                    statusLower === 'declined' || statusLower === 'void' || statusLower === 'expired' ||
                    (statusLower && (statusLower.includes('fail') || statusLower.includes('cancel') || statusLower.includes('decline'))) ||
                    (req.body.ResultCode !== undefined && req.body.ResultCode !== 0 && req.body.ResultCode !== '0') ||
                    (req.body.message || '').toLowerCase().includes('cancelled') ||
                    (req.body.message || '').toLowerCase().includes('failed') ||
                    (req.body.message || '').toLowerCase().includes('rejected');

    const isSuccess = !isFailed && (
                     (apiSuccess && ['success', 'completed', 'successful', 'paid', 'settled', 'done'].includes(statusLower)) || 
                     ['success', 'completed', 'successful', 'paid', 'settled', 'done'].includes(statusLower) ||
                     req.body.ResultCode === 0 || req.body.result_code === 0
                    );

    try {
      if (!supabaseAdmin) throw new Error('Supabase admin not configured');

      // Find the transaction - be robust, check both IDs and both potential external IDs
      let query = supabaseAdmin.from('transactions').select('*');
      
      const conditions = [];
      if (transaction_id) {
        conditions.push(`external_id.eq.${transaction_id}`, `id.eq.${transaction_id}`);
      }
      if (reference) {
        conditions.push(`external_id.eq.${reference}`, `id.eq.${reference}`);
      }
      
      const { data: txList, error: fetchError } = await query.or(conditions.join(','));
      
      if (fetchError) {
        console.error('[FinAPI Webhook] DB Fetch Error:', fetchError);
        return res.status(500).json({ error: 'Database fetch failed' });
      }

      // Filter to find the best candidate (prefer pending, then rejected, then completed)
      let tx = txList?.find(t => t.status === 'pending') || 
               txList?.find(t => t.status === 'rejected') ||
               txList?.find(t => t.status === 'completed');

      if (!tx) {
        console.log(`[FinAPI Webhook] No transaction found for ID:${transaction_id} or Ref:${reference}`);
        return res.json({ success: true, message: 'Transaction not found' });
      }

      if (tx.status === 'completed' && isSuccess) {
        console.log(`[FinAPI Webhook] Transaction ${tx.id} already completed.`);
        return res.json({ success: true, message: 'Already processed' });
      }

      if (isSuccess) {
        if (String(tx.method || '').toLowerCase().includes('payhero')) {
          const webhookReceipt = extractVerifiedMpesaReceipt(req.body, [
            transaction_id, reference, tx.external_id, req.body.reference, req.body.transaction_reference
          ]);
          if (!webhookReceipt) {
            console.warn(`[FinAPI Webhook] Ignoring PayHero-marked tx ${tx.id} without verified M-Pesa receipt.`);
            return res.json({ success: true, message: 'Awaiting verified PayHero M-Pesa receipt' });
          }
        }
        console.log(`[FinAPI Webhook] Crediting user ${tx.user_id} for transaction ${tx.id}. Amount: $${tx.amount}`);
        
        const usdAmount = Number(tx.amount);
        const { error: rpcError } = await supabaseAdmin.rpc('increment_balance_v2', {
          t_id: tx.id,
          u_id: tx.user_id,
          amount: usdAmount
        });

        if (rpcError) {
          console.error('[FinAPI Webhook] RPC Balance update failed, falling back to atomic update:', rpcError);
          
          const { data: updatedRows } = await supabaseAdmin
            .from('transactions')
            .update({ 
              status: 'completed', 
              amount: usdAmount,
              method: `FinAPI Webhook fallback (${transaction_id || reference})` 
            })
            .eq('id', tx.id)
            .not('status', 'in', '("completed","success","successful")')
            .select('id, account_type');

          if (updatedRows && updatedRows.length > 0) {
            const balField = updatedRows[0].account_type === 'DEMO' ? 'demo_balance' : 'real_balance';
            const { data: userData } = await supabaseAdmin.from('users').select(balField).eq('id', tx.user_id).single();
            if (userData) {
              const newBalance = Math.max(0, Number((Number((userData as any)[balField] || 0) + usdAmount).toFixed(2)));
              await supabaseAdmin.from('users').update({ [balField]: newBalance }).eq('id', tx.user_id);
            }
            console.log(`[FinAPI Webhook] Fallback status update successful for user ${tx.user_id}`);
          }
        } else {
          console.log(`[FinAPI Webhook] Balance successfully incremented via RPC for transaction ${tx.id}`);
          // RPC already set status to completed, but we can update method for tracing
          await supabaseAdmin.from('transactions')
            .update({ 
              method: `FinAPI Webhook RPC (${transaction_id || reference})` 
            })
            .eq('id', tx.id);
        }
        await clearDepositSuspension(tx.user_id);
      } else if (isFailed) {
        console.log(`[FinAPI Webhook] Rejecting transaction ${tx.id} (Status: ${status})`);
        await supabaseAdmin.from('transactions')
          .update({ 
            status: 'rejected'
          })
          .eq('id', tx.id);
        await evaluateDepositSuspension(tx.user_id, { justFailed: true });
      }

    res.json({ success: true });
  } catch (error: any) {
    console.error('[FinAPI Webhook] Error:', error.message);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// User Referrals (Bypasses RLS for the referring user)
router.get('/user/referrals', async (req, res) => {
  const authUser = await requireAuth(req, res);
  if (!authUser) return;
  if (!supabaseAdmin) return res.status(503).json({ error: 'System configuration error' });

  try {

    // 1. Fetch user's own referral code to search for
    const { data: userData, error: userError } = await supabaseAdmin
      .from('users')
      .select('referral_code, email')
      .eq('id', authUser.id)
      .single();
      
    if (userError || !userData) return res.status(404).json({ error: 'User info not found' });

    const refCode = userData.referral_code;
    if (!refCode) return res.json([]);

    // 2. Fetch referrals using admin client
    const { data: referredUsers, error: referralError } = await supabaseAdmin
      .from('users')
      .select(`
        id,
        username,
        email,
        created_at,
        transactions (
          type,
          amount,
          status
        )
      `)
      .or(`referred_by.eq.${refCode},referred_by.eq.${authUser.id},referred_by.eq.${refCode.toLowerCase()},referred_by.eq.${refCode.toUpperCase()},referred_by.eq.${userData.email}`);

    if (referralError) throw referralError;

    // 3. Format and return
    const formatted = (referredUsers || []).map((ru: any) => {
      const deposits = (ru.transactions || [])
        .filter((t: any) => (t.type || '').toUpperCase() === 'DEPOSIT' && ['completed', 'success', 'successful'].includes((t.status || '').toLowerCase()));
      
      const totalDeposited = deposits.reduce((sum: number, t: any) => sum + Number(t.amount || 0), 0);
      
      return {
        userId: ru.id,
        username: ru.username || ru.email?.split('@')[0] || 'Unknown',
        email: ru.email,
        joinedAt: new Date(ru.created_at).getTime(),
        status: deposits.length > 0 ? 'confirmed' : 'pending',
        hasDeposited: deposits.length > 0,
        totalDeposited: totalDeposited
      };
    });

    res.json(formatted);
  } catch (err: any) {
    console.error('Error fetching referrals:', err);
    res.status(500).json({ error: err.message });
  }
});

// Secure Balance Management (User accessible but strict)
app.get('/api/server-time', (req, res) => {
  res.json({ server_time_iso: new Date().toISOString() });
});

function isValidMpesaReceiptCode(raw: any, excludedRefs: Array<string | null | undefined> = []): string | null {
  if (raw === undefined || raw === null) return null;
  const code = String(raw).trim().toUpperCase();
  if (!code || ['NULL', 'UNDEFINED', 'NONE', 'N/A', 'PENDING', 'FAILED'].includes(code)) return null;
  const excluded = new Set(
    excludedRefs.filter(Boolean).map(r => String(r).trim().toUpperCase())
  );
  if (excluded.has(code)) return null;
  // Reject internal references (PH...) and PayHero request UUIDs / CheckoutRequestIDs (which contain hyphens or underscores)
  if (code.includes('-') || code.includes('_')) return null;
  if (/^PH\d+$/.test(code) || code.startsWith('WS_CO_')) return null;
  // Authentic Safaricom M-Pesa receipt codes are 6-20 uppercase alphanumeric characters containing letters (e.g. UL7MJ5VMBS)
  if (!/^[A-Z0-9]{6,20}$/.test(code) || !/[A-Z]/.test(code)) return null;
  return code;
}

function extractVerifiedMpesaReceipt(data: any, excludedRefs: Array<string | null | undefined> = []): string | null {
  if (!data || typeof data !== 'object') return null;

  const candidates: any[] = [
    data.provider_reference,
    data.MpesaReceiptNumber,
    data.mpesa_receipt_number,
    data.mpesa_receipt,
    data.receipt_number,
    data.mpesa_reference,
    data.ThirdPartyTransID,
    data.third_party_reference
  ];

  const metaItems = data.CallbackMetadata?.Item || data.callback_metadata?.Item;
  if (Array.isArray(metaItems)) {
    const receiptItem = metaItems.find((item: any) =>
      String(item?.Name || item?.name || '').toLowerCase() === 'mpesareceiptnumber'
    );
    if (receiptItem?.Value !== undefined) {
      candidates.unshift(receiptItem.Value);
    }
  }

  for (const raw of candidates) {
    const valid = isValidMpesaReceiptCode(raw, excludedRefs);
    if (valid) return valid;
  }

  return null;
}

async function verifyPayheroWithApi(
  payheroRef: string | null,
  externalRef: string | null
): Promise<{ state: 'confirmed' | 'failed' | 'pending' | 'unavailable'; receipt?: string; kesAmount?: number }> {
  const authHeader = getPayheroAuthHeader();
  if (!authHeader) return { state: 'unavailable' };

  const refsToQuery = [payheroRef, externalRef].filter(Boolean) as string[];
  for (const ref of refsToQuery) {
    try {
      const statusRes = await axios.get(`${PAYHERO_BASE_URL}/transaction-status?reference=${encodeURIComponent(ref)}`, {
        headers: {
          'Authorization': authHeader,
          'Content-Type': 'application/json'
        },
        timeout: 5000
      });
      const pData = statusRes.data || {};
      const pStatus = (pData.status || pData.Status || '').toString().trim().toUpperCase();
      const pMsg = (pData.message || pData.ResultDesc || pData.result_desc || '').toString().toLowerCase();
      const pResultCode = pData.ResultCode ?? pData.result_code;
      const hasResultCode = pResultCode !== undefined && pResultCode !== null && String(pResultCode).trim() !== '';
      const isZeroResultCode = hasResultCode && (pResultCode === 0 || String(pResultCode).trim() === '0');
      const isNonZeroResultCode = hasResultCode && !isZeroResultCode;
      const isPending = ['PENDING', 'QUEUED', 'PROCESSING', 'WAITING', 'IN_PROGRESS', 'INITIATED'].includes(pStatus);

      const isFailed = !isPending && (
        pData.success === false ||
        ['FAILED', 'CANCELLED', 'CANCELED', 'REJECTED', 'EXPIRED', 'TIMEOUT', 'DECLINED'].includes(pStatus) ||
        pStatus.includes('FAIL') || pStatus.includes('CANCEL') || pStatus.includes('REJECT') ||
        isNonZeroResultCode ||
        pMsg.includes('cancel') || pMsg.includes('fail') || pMsg.includes('reject')
      );
      if (isFailed) return { state: 'failed' };

      const receipt = extractVerifiedMpesaReceipt(pData, [
        payheroRef, externalRef, pData.reference, pData.transaction_reference, pData.external_reference, pData.CheckoutRequestID
      ]);
      const isSuccess = !isPending && (
        ['SUCCESS', 'COMPLETED', 'COMPLETE', 'SUCCESSFUL', 'PAID'].includes(pStatus) || isZeroResultCode
      ) && Boolean(receipt);

      if (isSuccess && receipt) {
        return { state: 'confirmed', receipt, kesAmount: Number(pData.amount ?? pData.Amount ?? 0) };
      }
      if (isPending) return { state: 'pending' };
    } catch {
      // Try next reference or transactions list
    }
  }

  try {
    const listRes = await axios.get(`${PAYHERO_BASE_URL}/transactions?per=15`, {
      headers: {
        'Authorization': authHeader,
        'Content-Type': 'application/json'
      },
      timeout: 5000
    });
    const transactionsList = listRes.data?.transactions || [];
    const matchedTx = transactionsList.find((pt: any) =>
      (externalRef && pt.external_reference === externalRef) ||
      (payheroRef && (pt.transaction_reference === payheroRef || pt.reference === payheroRef))
    );
    if (matchedTx) {
      const mStatus = (matchedTx.status || '').toString().trim().toUpperCase();
      if (['FAILED', 'CANCELLED', 'CANCELED', 'REJECTED', 'EXPIRED', 'TIMEOUT', 'DECLINED'].includes(mStatus)) {
        return { state: 'failed' };
      }
      const receipt = extractVerifiedMpesaReceipt(matchedTx, [
        payheroRef, externalRef, matchedTx.transaction_reference, matchedTx.external_reference, matchedTx.reference
      ]);
      if (
        ['SUCCESS', 'COMPLETED', 'COMPLETE', 'SUCCESSFUL', 'PAID'].includes(mStatus) &&
        matchedTx.transaction_type === 'inbound_payment' &&
        Number(matchedTx.amount) > 0 &&
        receipt
      ) {
        return { state: 'confirmed', receipt, kesAmount: Number(matchedTx.amount || 0) };
      }
      return { state: 'pending' };
    }
  } catch {
    // Ignore
  }

  return { state: 'pending' };
}

// PayHero Webhook / Callback handler
router.post([
  '/payhero/callback',
  '/api/payhero/callback',
  '/payhero/webhook',
  '/api/payhero/webhook',
  '/.netlify/functions/payhero-callback',
  '/.netlify/functions/payhero-webhook'
], async (req, res) => {
  console.log('[PayHero Callback] Received payload:', JSON.stringify(req.body, null, 2));

  const payload = req.body?.response || req.body || {};
  const statusStr = (payload.status ?? payload.Status ?? '').toString().trim().toLowerCase();
  const messageStr = (payload.message || payload.ResultDesc || payload.result_desc || '').toString().toLowerCase();
  const resultCode = payload.ResultCode ?? payload.result_code;
  const hasResultCode = resultCode !== undefined && resultCode !== null && String(resultCode).trim() !== '';
  const isZeroResultCode = hasResultCode && (resultCode === 0 || String(resultCode).trim() === '0');
  const isNonZeroResultCode = hasResultCode && !isZeroResultCode;

  const isExplicitPending = ['pending', 'queued', 'processing', 'waiting', 'in_progress', 'initiated'].includes(statusStr);
  const isFailure = !isExplicitPending && (
    payload.success === false ||
    (req.body?.status === false && req.body?.response) ||
    ['failed', 'rejected', 'cancelled', 'canceled', 'error', 'expired', 'timeout', 'declined'].includes(statusStr) ||
    statusStr.includes('fail') ||
    statusStr.includes('cancel') ||
    statusStr.includes('reject') ||
    statusStr.includes('declin') ||
    isNonZeroResultCode ||
    messageStr.includes('cancelled') ||
    messageStr.includes('canceled') ||
    messageStr.includes('failed') ||
    messageStr.includes('reject') ||
    messageStr.includes('insufficient')
  );

  const isConfirmedStatus = !isFailure && !isExplicitPending && (
    ['success', 'completed', 'complete', 'successful', 'paid'].includes(statusStr) ||
    isZeroResultCode
  );

  const possibleRefs = [
    payload.external_reference,
    payload.ExternalReference,
    payload.reference,
    payload.transaction_reference,
    payload.provider_reference,
    payload.MpesaReceiptNumber,
    payload.MerchantRequestID,
    payload.CheckoutRequestID
  ].filter(Boolean).map(String);

  console.log(`[PayHero Callback] Status: "${statusStr}", isConfirmedStatus: ${isConfirmedStatus}, isFailure: ${isFailure}, refs:`, possibleRefs);

  if (possibleRefs.length === 0) {
    console.warn('[PayHero Callback] No reference found in payload.');
    return res.json({ success: false, message: 'No reference found in payload' });
  }

  if (!supabaseAdmin) {
    console.error('[PayHero Callback] Supabase admin client not initialized.');
    return res.status(500).json({ error: 'Supabase admin not configured' });
  }

  try {
    // Find transaction by external_id
    let { data: tx, error: fetchError } = await supabaseAdmin
      .from('transactions')
      .select('*')
      .in('external_id', possibleRefs)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (fetchError) {
      console.error('[PayHero Callback] DB Fetch error by external_id:', fetchError);
    }

    // Fallback: search in method column
    if (!tx) {
      for (const ref of possibleRefs) {
        const { data: methodTx } = await supabaseAdmin
          .from('transactions')
          .select('*')
          .ilike('method', `%${ref}%`)
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle();
        if (methodTx) {
          tx = methodTx;
          break;
        }
      }
    }

    if (!tx) {
      console.warn(`[PayHero Callback] No matching transaction found for refs: ${possibleRefs.join(', ')}`);
      return res.json({ success: true, message: 'Transaction not found in database, acknowledged' });
    }

    console.log(`[PayHero Callback] Found transaction ${tx.id} with current status "${tx.status}"`);

    // Idempotency: skip if already credited
    if (tx.status === 'completed' || tx.status === 'success' || tx.status === 'successful') {
      console.log(`[PayHero Callback] Transaction ${tx.id} already credited. Skipping.`);
      return res.json({ success: true, message: 'Already processed' });
    }

    const mpesaReceipt = extractVerifiedMpesaReceipt(payload, [
      payload.external_reference,
      payload.ExternalReference,
      payload.reference,
      payload.transaction_reference,
      payload.MerchantRequestID,
      payload.CheckoutRequestID,
      tx.external_id
    ]);

    if (isConfirmedStatus && mpesaReceipt) {
      // Cross-verify against PayHero live API so forged callbacks or incomplete states can NEVER credit
      const methodMatch = (tx.method || '').match(/PayHero M-Pesa \(([^)]+)\)/);
      const dbPayheroRef = methodMatch ? methodMatch[1] : (payload.reference || payload.transaction_reference || null);
      const liveCheck = await verifyPayheroWithApi(dbPayheroRef, tx.external_id || null);

      if (liveCheck.state === 'failed') {
        console.warn(`[PayHero Callback] Live PayHero API reports FAILED for ${tx.id}. Rejecting instead of crediting.`);
        await supabaseAdmin.from('transactions').update({ status: 'rejected' }).eq('id', tx.id);
        await evaluateDepositSuspension(tx.user_id, { justFailed: true });
        return res.json({ success: true, message: 'Callback rejected after live PayHero verification' });
      }

      if (liveCheck.state !== 'confirmed') {
        console.warn(`[PayHero Callback] Live PayHero API has not confirmed ${tx.id} with an M-Pesa receipt yet (state=${liveCheck.state}). Holding pending.`);
        return res.json({ success: true, message: 'Awaiting live PayHero confirmation' });
      }

      const verifiedReceipt = liveCheck.receipt || mpesaReceipt;
      const usdKesRate = parseFloat(process.env.USD_KES_RATE || '129.58');
      const kesReceived = Number(liveCheck.kesAmount || payload.amount || payload.Amount || 0);
      const usdToCredit = kesReceived > 0 ? (kesReceived / usdKesRate) : Number(tx.amount);

      console.log(`[PayHero Callback] Confirmed success for ${tx.id} with live M-Pesa receipt ${verifiedReceipt}. Crediting $${usdToCredit.toFixed(2)} to user ${tx.user_id}...`);

      const methodLabel = `PayHero M-Pesa (${verifiedReceipt})`;

      // 1. Try RPC for atomic balance increment
      const { error: rpcError } = await supabaseAdmin.rpc('increment_balance_v2', {
        t_id: tx.id,
        u_id: tx.user_id,
        amount: usdToCredit
      });

      if (rpcError) {
        console.warn('[PayHero Callback] RPC increment failed:', rpcError.message);
        
        const { data: updatedRows } = await supabaseAdmin
          .from('transactions')
          .update({
            status: 'successful',
            amount: usdToCredit,
            method: methodLabel
          })
          .eq('id', tx.id)
          .not('status', 'in', '("completed","success","successful")')
          .select('id, account_type');

        if (updatedRows && updatedRows.length > 0) {
          const isDemo = updatedRows[0].account_type === 'DEMO';
          await applyUserBalanceDeltaSafely(tx.user_id, isDemo ? { demoBalanceDelta: usdToCredit } : { realBalanceDelta: usdToCredit });
        }
      } else {
        console.log(`[PayHero Callback] Transaction ${tx.id} credited via RPC successfully.`);
        await supabaseAdmin.from('transactions').update({
          method: methodLabel
        }).eq('id', tx.id);
      }
      await clearDepositSuspension(tx.user_id);
      pushUserRealtimeEvent(tx.user_id, 'account-update', { ts: Date.now() });
    } else if (isConfirmedStatus && !mpesaReceipt) {
      console.warn(`[PayHero Callback] Received success-like callback for ${tx.id} without a verified M-Pesa receipt code. Keeping pending.`);
    } else if (isFailure) {
      console.log(`[PayHero Callback] Marking transaction ${tx.id} as rejected due to cancellation/failure.`);
      await supabaseAdmin.from('transactions').update({
        status: 'rejected'
      }).eq('id', tx.id);
      await evaluateDepositSuspension(tx.user_id, { justFailed: true });
      pushUserRealtimeEvent(tx.user_id, 'account-update', { ts: Date.now() });
    }

    return res.json({ success: true, message: 'PayHero callback handled successfully' });
  } catch (err: any) {
    console.error('[PayHero Callback] Error:', err.message);
    return res.status(500).json({ error: 'Internal server error processing callback' });
  }
});

// PayHero Verify (Instant Polling endpoint)
router.get(['/payhero/verify/:reference', '/api/payhero/verify/:reference'], async (req, res) => {
  const authUser = await requireAuth(req, res);
  if (!authUser) return;

  const { reference } = req.params;
  
  if (!reference) return res.status(400).json({ error: 'Missing reference' });

  if (!supabaseAdmin) {
    return res.status(500).json({ success: false, error: 'Database connection not initialized' });
  }

  try {
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(reference);

    let query = supabaseAdmin.from('transactions').select('*');
    if (isUuid) {
      query = query.or(`id.eq.${reference},external_id.eq.${reference}`);
    } else {
      query = query.or(`external_id.eq.${reference},method.ilike.%${reference}%`);
    }

    const { data: tx, error: fetchError } = await query
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (fetchError) {
      console.error('[PayHero Verify] DB Fetch error:', fetchError);
      return res.status(500).json({ success: false, error: 'Verification query failed' });
    }

    if (tx) {
      if (tx.user_id !== authUser.id && !isAdminUser(authUser)) {
        return res.status(403).json({ success: false, error: 'Forbidden' });
      }
      const isSuccess = tx.status === 'completed' || tx.status === 'success' || tx.status === 'successful';
      const isRejected = tx.status === 'rejected' || tx.status === 'failed';

      if (isSuccess) {
        return res.json({
          success: true,
          status: 'completed',
          isSuccess: true,
          isFailed: false,
          amount: tx.amount
        });
      }

      if (isRejected) {
        const susp = await evaluateDepositSuspension(tx.user_id, { justFailed: true });
        return res.json({
          success: true,
          status: 'rejected',
          isSuccess: false,
          isFailed: true,
          suspended: susp.suspended,
          suspendedUntil: susp.suspendedUntil,
          remainingMs: susp.remainingMs,
          suspensionMessage: susp.message,
          message: susp.suspended ? susp.message : 'Payment was cancelled or rejected.'
        });
      }

      // If pending, check with PayHero API in real-time
      const authHeader = getPayheroAuthHeader();
      if (authHeader) {
        try {
          // Extract PayHero internal reference if stored in method field, e.g. "PayHero M-Pesa (4d12-...)"
          const methodMatch = (tx.method || '').match(/PayHero M-Pesa \(([^)]+)\)/);
          const payheroRef = methodMatch ? methodMatch[1] : (!reference.startsWith('PH') ? reference : null);

          let statusRes = null;

          // 1. Query transaction-status by PayHero reference
          if (payheroRef) {
            try {
              statusRes = await axios.get(`${PAYHERO_BASE_URL}/transaction-status?reference=${encodeURIComponent(payheroRef)}`, {
                headers: {
                  'Authorization': authHeader,
                  'Content-Type': 'application/json'
                },
                timeout: 5000
              });
            } catch (err: any) {
              // 404 or transient error
            }
          }

          // 2. Fallback query with reference param directly if different
          if (!statusRes && reference && reference !== payheroRef) {
            try {
              statusRes = await axios.get(`${PAYHERO_BASE_URL}/transaction-status?reference=${encodeURIComponent(reference)}`, {
                headers: {
                  'Authorization': authHeader,
                  'Content-Type': 'application/json'
                },
                timeout: 5000
              });
            } catch (err: any) {
              // 404 expected if internal reference
            }
          }

          if (statusRes && statusRes.data) {
            const pData = statusRes.data || {};
            const pStatus = (pData.status || pData.Status || '').toString().trim().toUpperCase();
            const pMsg = (pData.message || pData.ResultDesc || pData.result_desc || '').toString().toLowerCase();
            const pResultCode = pData.ResultCode ?? pData.result_code;
            const hasResultCode = pResultCode !== undefined && pResultCode !== null && String(pResultCode).trim() !== '';
            const isZeroResultCode = hasResultCode && (pResultCode === 0 || String(pResultCode).trim() === '0');
            const isNonZeroResultCode = hasResultCode && !isZeroResultCode;

            const isExplicitPending = ['PENDING', 'QUEUED', 'PROCESSING', 'WAITING', 'IN_PROGRESS', 'INITIATED'].includes(pStatus);

            const pFailed = !isExplicitPending && (
              pData.success === false ||
              ['FAILED', 'CANCELLED', 'CANCELED', 'REJECTED', 'EXPIRED', 'TIMEOUT', 'DECLINED'].includes(pStatus) ||
              pStatus.includes('FAIL') ||
              pStatus.includes('CANCEL') ||
              pStatus.includes('REJECT') ||
              pStatus.includes('DECLIN') ||
              isNonZeroResultCode ||
              pMsg.includes('cancelled') ||
              pMsg.includes('canceled') ||
              pMsg.includes('failed') ||
              pMsg.includes('declined') ||
              pMsg.includes('rejected') ||
              pMsg.includes('insufficient')
            );

            const mpesaReceipt = extractVerifiedMpesaReceipt(pData, [
              reference,
              payheroRef,
              tx.external_id,
              pData.reference,
              pData.transaction_reference,
              pData.external_reference,
              pData.ExternalReference,
              pData.CheckoutRequestID,
              pData.MerchantRequestID
            ]);

            const pSuccess = !pFailed && !isExplicitPending && (
              ['SUCCESS', 'COMPLETED', 'COMPLETE', 'SUCCESSFUL', 'PAID'].includes(pStatus) ||
              isZeroResultCode
            ) && Boolean(mpesaReceipt);

            if (pFailed && tx.status !== 'completed' && tx.status !== 'successful') {
              console.log(`[PayHero Verify] Transaction ${tx.id} resolved with status: ${pStatus || 'cancelled'}`);
              await supabaseAdmin.from('transactions').update({ status: 'rejected' }).eq('id', tx.id);
              const susp = await evaluateDepositSuspension(tx.user_id, { justFailed: true });
              return res.json({
                success: true,
                status: 'rejected',
                isSuccess: false,
                isFailed: true,
                suspended: susp.suspended,
                suspendedUntil: susp.suspendedUntil,
                remainingMs: susp.remainingMs,
                suspensionMessage: susp.message,
                message: pData.message || pData.ResultDesc || 'Payment was cancelled on your phone.'
              });
            }

            if (pSuccess && mpesaReceipt && tx.status !== 'completed' && tx.status !== 'successful') {
              console.log(`[PayHero Verify] Transaction ${tx.id} confirmed by PayHero with M-Pesa receipt ${mpesaReceipt}. Crediting balance...`);
              const usdKesRate = parseFloat(process.env.USD_KES_RATE || '129.58');
              const kesReceived = Number(pData.amount ?? pData.Amount ?? 0);
              const usdToCredit = kesReceived > 0 ? (kesReceived / usdKesRate) : Number(tx.amount);

              const methodLabel = `PayHero M-Pesa (${mpesaReceipt})`;

              const { error: rpcError } = await supabaseAdmin.rpc('increment_balance_v2', {
                t_id: tx.id,
                u_id: tx.user_id,
                amount: usdToCredit
              });

              if (rpcError) {
                const { data: updatedRows } = await supabaseAdmin.from('transactions').update({
                  status: 'successful',
                  amount: usdToCredit,
                  method: methodLabel
                })
                .eq('id', tx.id)
                .not('status', 'in', '("completed","success","successful")')
                .select('id, account_type');

                if (updatedRows && updatedRows.length > 0) {
                  const balField = updatedRows[0].account_type === 'DEMO' ? 'demo_balance' : 'real_balance';
                  const { data: userData } = await supabaseAdmin.from('users').select(balField).eq('id', tx.user_id).single();
                  if (userData) {
                    const newBal = Math.max(0, Number((Number((userData as any)[balField] || 0) + usdToCredit).toFixed(2)));
                    await supabaseAdmin.from('users').update({ [balField]: newBal }).eq('id', tx.user_id);
                  }
                }
              } else {
                await supabaseAdmin.from('transactions').update({
                  method: methodLabel
                }).eq('id', tx.id);
              }

              await clearDepositSuspension(tx.user_id);

              return res.json({
                success: true,
                status: 'completed',
                isSuccess: true,
                isFailed: false,
                amount: usdToCredit
              });
            }
          }

          // 3. Check account transactions list as fallback ONLY for explicitly completed inbound payments with a verified M-Pesa receipt
          try {
            const listRes = await axios.get(`${PAYHERO_BASE_URL}/transactions?per=10`, {
              headers: {
                'Authorization': authHeader,
                'Content-Type': 'application/json'
              },
              timeout: 5000
            });

            const transactionsList = listRes.data?.transactions || [];
            const matchedTx = transactionsList.find((pt: any) =>
              (pt.external_reference && (pt.external_reference === tx.external_id || pt.external_reference === reference)) ||
              (payheroRef && pt.transaction_reference === payheroRef)
            );

            if (matchedTx) {
              const matchedStatus = (matchedTx.status || '').toString().trim().toUpperCase();
              const matchedFailed = ['FAILED', 'CANCELLED', 'CANCELED', 'REJECTED', 'EXPIRED', 'TIMEOUT', 'DECLINED'].includes(matchedStatus) ||
                matchedStatus.includes('FAIL') ||
                matchedStatus.includes('CANCEL') ||
                matchedStatus.includes('REJECT');

              if (matchedFailed && tx.status !== 'completed' && tx.status !== 'successful') {
                console.log(`[PayHero Verify] Matched failed transaction in PayHero list for tx ${tx.id}: ${matchedStatus}`);
                await supabaseAdmin.from('transactions').update({ status: 'rejected' }).eq('id', tx.id);
                const susp = await evaluateDepositSuspension(tx.user_id, { justFailed: true });
                return res.json({
                  success: true,
                  status: 'rejected',
                  isSuccess: false,
                  isFailed: true,
                  suspended: susp.suspended,
                  suspendedUntil: susp.suspendedUntil,
                  remainingMs: susp.remainingMs,
                  suspensionMessage: susp.message,
                  message: 'Payment was cancelled or rejected.'
                });
              }

              const matchedConfirmed = ['SUCCESS', 'COMPLETED', 'COMPLETE', 'SUCCESSFUL', 'PAID'].includes(matchedStatus);
              const listReceipt = extractVerifiedMpesaReceipt(matchedTx, [
                reference,
                payheroRef,
                tx.external_id,
                matchedTx.transaction_reference,
                matchedTx.external_reference,
                matchedTx.reference
              ]);

              if (
                matchedConfirmed &&
                listReceipt &&
                matchedTx.transaction_type === 'inbound_payment' &&
                Number(matchedTx.amount) > 0
              ) {
                console.log(`[PayHero Verify] Found confirmed inbound payment in PayHero list for tx ${tx.id} with M-Pesa receipt ${listReceipt}!`);
                const usdKesRate = parseFloat(process.env.USD_KES_RATE || '129.58');
                const kesReceived = Number(matchedTx.amount || 0);
                const usdToCredit = kesReceived > 0 ? (kesReceived / usdKesRate) : Number(tx.amount);
                const methodLabel = `PayHero M-Pesa (${listReceipt})`;

                const { error: rpcError } = await supabaseAdmin.rpc('increment_balance_v2', {
                  t_id: tx.id,
                  u_id: tx.user_id,
                  amount: usdToCredit
                });

                if (rpcError) {
                  const { data: updatedRows } = await supabaseAdmin.from('transactions').update({
                    status: 'successful',
                    amount: usdToCredit,
                    method: methodLabel
                  })
                  .eq('id', tx.id)
                  .not('status', 'in', '("completed","success","successful")')
                  .select('id, account_type');

                  if (updatedRows && updatedRows.length > 0) {
                    const balField = updatedRows[0].account_type === 'DEMO' ? 'demo_balance' : 'real_balance';
                    const { data: userData } = await supabaseAdmin.from('users').select(balField).eq('id', tx.user_id).single();
                    if (userData) {
                      const newBal = Math.max(0, Number((Number((userData as any)[balField] || 0) + usdToCredit).toFixed(2)));
                      await supabaseAdmin.from('users').update({ [balField]: newBal }).eq('id', tx.user_id);
                    }
                  }
                } else {
                  await supabaseAdmin.from('transactions').update({
                    method: methodLabel
                  }).eq('id', tx.id);
                }

                await clearDepositSuspension(tx.user_id);

                return res.json({
                  success: true,
                  status: 'completed',
                  isSuccess: true,
                  isFailed: false,
                  amount: usdToCredit
                });
              }
            }
          } catch (listErr: any) {
            // Ignore list fallback errors
          }
        } catch (queryErr: any) {
          console.warn('[PayHero Verify] Query status error:', queryErr.message);
        }
      }

      return res.json({
        success: true,
        status: 'pending',
        isSuccess: false,
        isFailed: false
      });
    }

    return res.status(404).json({ success: false, error: 'Transaction not found' });
  } catch (err: any) {
    console.error('[PayHero Verify] Error:', err.message);
    return res.status(500).json({ error: 'Internal verification error' });
  }
});

const SERVER_DEFAULT_COPY_TRADERS = [
  { id: 't1', name: 'Alpha Whale', avatar: '🐳', winRate: 94.2, totalProfit: 4987.90, followers: 1432, minInvestment: 50, status: 'active', isSimulated: true, createdBy: 'admin', createdAt: Date.now() - (86400000 * 2.4), password: process.env.COPY_TRADER_PASS_T1 || 'copy123', description: 'Institutional grade high-frequency trading.' },
  { id: 't2', name: 'Bull Run Pro', avatar: '🐂', winRate: 88.7, totalProfit: 2450.60, followers: 1051, minInvestment: 25, status: 'active', isSimulated: true, createdBy: 'admin', createdAt: Date.now() - (86400000 * 1.8), password: process.env.COPY_TRADER_PASS_T2 || 'bull456', description: 'Momentum based trend following strategy.' },
  { id: 't3', name: 'Crypto Sensei', avatar: '🥷', winRate: 91.5, totalProfit: 3017.75, followers: 2302, minInvestment: 100, status: 'active', isSimulated: true, createdBy: 'admin', createdAt: Date.now() - (86400000 * 4.2), password: process.env.COPY_TRADER_PASS_T3 || 'sensei', description: 'Advanced technical analysis and sentiment tracking.' },
  { id: 't4', name: 'Ether Knight', avatar: '⚔️', winRate: 86.4, totalProfit: 1000.20, followers: 801, minInvestment: 10, status: 'active', isSimulated: true, createdBy: 'admin', createdAt: Date.now() - (86400000 * 0.9), password: process.env.COPY_TRADER_PASS_T4 || 'knight', description: 'Specialized in Ethereum ecosystem and DeFi.' },
  { id: 't5', name: 'Binance Bot', avatar: '🤖', winRate: 95.8, totalProfit: 4120.33, followers: 5353, minInvestment: 200, status: 'active', isSimulated: true, createdBy: 'admin', createdAt: Date.now() - (86400000 * 5.1), password: process.env.COPY_TRADER_PASS_T5 || 'binance', description: 'Automated scalping across multiple pairs.' },
  { id: 't6', name: 'Moon Walker', avatar: '🧑‍🚀', winRate: 82.1, totalProfit: 3017.70, followers: 410, minInvestment: 5, status: 'active', isSimulated: true, createdBy: 'admin', createdAt: Date.now() - (86400000 * 6.5), password: process.env.COPY_TRADER_PASS_T6 || 'moon', description: 'Low risk growth for long term holders.' },
  { id: 't7', name: 'Solana Shark', avatar: '🦈', winRate: 93.4, totalProfit: 4630.12, followers: 1800, minInvestment: 50, status: 'active', isSimulated: true, createdBy: 'admin', createdAt: Date.now() - (86400000 * 1.2), password: process.env.COPY_TRADER_PASS_T7 || 'shark', description: 'High performance trading on the Solana network.' },
  { id: 't8', name: 'Scalp Master', avatar: '✂️', winRate: 89.9, totalProfit: 3540.60, followers: 920, minInvestment: 15, status: 'active', isSimulated: true, createdBy: 'admin', createdAt: Date.now() - (86400000 * 3.1), password: process.env.COPY_TRADER_PASS_T8 || 'scalp', description: 'Quick trades with tight stop losses.' },
  { id: 't9', name: 'DeFi Degen', avatar: '🦁', winRate: 78.5, totalProfit: 4250.00, followers: 3500, minInvestment: 500, status: 'active', isSimulated: true, createdBy: 'admin', createdAt: Date.now() - (86400000 * 7.8), password: process.env.COPY_TRADER_PASS_T9 || 'degen', description: 'High risk, high reward yield farming and trading.' },
  { id: 't10', name: 'Stable Earner', avatar: '📈', winRate: 97.2, totalProfit: 2100.55, followers: 750, minInvestment: 100, status: 'active', isSimulated: true, createdBy: 'admin', createdAt: Date.now() - (86400000 * 0.4), password: process.env.COPY_TRADER_PASS_T10 || 'stable', description: 'Consistent returns using market neutral strategies.' },
];

const NOTIFICATION_RETENTION_MS = 3 * 24 * 60 * 60 * 1000; // 3 days

function isWithinThreeDays(createdAt: any, now = Date.now()): boolean {
  const ts = Number(createdAt || 0);
  if (!Number.isFinite(ts) || ts <= 0) return false;
  return now - ts <= NOTIFICATION_RETENTION_MS;
}

async function getGlobalNotifications(): Promise<any[]> {
  if (!supabaseAdmin) return [];
  try {
    const { data } = await supabaseAdmin
      .from('platform_settings')
      .select('config')
      .eq('id', 'global')
      .maybeSingle();
    const list = data?.config?.global_notifications;
    const now = Date.now();
    return Array.isArray(list)
      ? list.filter((n: any) => n && n.id && isWithinThreeDays(n.createdAt, now))
      : [];
  } catch {
    return [];
  }
}

function mergeBotStatsNotifications(rows: any[] = []) {
  const latest = rows[0]?.bot_stats || {};
  const notifMap = new Map<string, any>();
  const readGlobalSet = new Set<string>();
  const readAllSet = new Set<string>();
  const now = Date.now();

  for (const row of rows) {
    const st = row?.bot_stats || {};
    if (Array.isArray(st.read_global_notifications)) {
      for (const id of st.read_global_notifications) if (id) readGlobalSet.add(String(id));
    }
    if (Array.isArray(st.read_notification_ids)) {
      for (const id of st.read_notification_ids) if (id) readAllSet.add(String(id));
    }
    if (Array.isArray(st.notifications)) {
      for (const n of st.notifications) {
        if (!n || !n.id || !isWithinThreeDays(n.createdAt, now)) continue;
        const id = String(n.id);
        const prev = notifMap.get(id);
        const isRead = Boolean(n.read) || Boolean(prev?.read) || readAllSet.has(id);
        if (isRead) readAllSet.add(id);
        notifMap.set(id, {
          ...(prev || {}),
          ...n,
          read: isRead
        });
      }
    }
  }

  for (const [id, n] of notifMap.entries()) {
    if (readAllSet.has(id) && !n.read) {
      notifMap.set(id, { ...n, read: true });
    }
  }

  return {
    ...latest,
    notifications: Array.from(notifMap.values())
      .sort((a: any, b: any) => Number(b.createdAt || 0) - Number(a.createdAt || 0)),
    read_global_notifications: Array.from(readGlobalSet),
    read_notification_ids: Array.from(readAllSet)
  };
}

async function writeUserBotStatsSafely(
  userId: string,
  updater: (mergedStats: Record<string, any>) => Record<string, any> | null
): Promise<{ ok: boolean; stats?: Record<string, any>; error?: string }> {
  if (!supabaseAdmin || !userId) return { ok: false, error: 'Database unavailable' };

  return withUserBotLock(userId, async () => {
    const { data: rows, error: fetchErr } = await supabaseAdmin!
      .from('bot_settings')
      .select('id, bot_stats, bot_type, updated_at')
      .eq('user_id', userId)
      .order('updated_at', { ascending: false });

    if (fetchErr) {
      console.error('[BotSettings-Sync] Fetch error:', fetchErr.message);
      return { ok: false, error: fetchErr.message };
    }

    const existingRows = Array.isArray(rows) ? rows : [];
    const mergedStats = mergeBotStatsNotifications(existingRows);
    const nextStats = updater(mergedStats);
    if (!nextStats) {
      return { ok: true, stats: mergedStats };
    }

    const nowIso = new Date().toISOString();
    if (existingRows.length > 0) {
      const { error: updateErr } = await supabaseAdmin!
        .from('bot_settings')
        .update({
          bot_stats: nextStats,
          updated_at: nowIso
        })
        .eq('user_id', userId);

      if (updateErr) {
        console.error('[BotSettings-Sync] Update error:', updateErr.message);
        return { ok: false, error: updateErr.message };
      }
    } else {
      const { error: insertErr } = await supabaseAdmin!
        .from('bot_settings')
        .insert({
          user_id: userId,
          bot_type: 'multi',
          bot_stats: nextStats,
          updated_at: nowIso
        });

      if (insertErr) {
        console.error('[BotSettings-Sync] Insert error:', insertErr.message);
        return { ok: false, error: insertErr.message };
      }
    }

    return { ok: true, stats: nextStats };
  });
}

function mergeUserNotifications(
  rawBotStats: Record<string, any> = {},
  globalList: any[] = [],
  userCreatedAtMs = 0
) {
  const now = Date.now();
  const direct = Array.isArray(rawBotStats.notifications) ? rawBotStats.notifications : [];
  const readGlobalIds = new Set<string>(
    Array.isArray(rawBotStats.read_global_notifications) ? rawBotStats.read_global_notifications : []
  );
  const readAllIds = new Set<string>(
    Array.isArray(rawBotStats.read_notification_ids) ? rawBotStats.read_notification_ids : []
  );

  const isEligible = (createdAt: any) => {
    const ts = Number(createdAt || 0);
    if (!isWithinThreeDays(ts, now)) return false;
    if (userCreatedAtMs > 0 && ts < userCreatedAtMs) return false;
    return true;
  };

  const byId = new Map<string, any>();
  for (const n of direct) {
    if (n && n.id && isEligible(n.createdAt)) {
      const id = String(n.id);
      byId.set(id, {
        ...n,
        read: Boolean(n.read) || readAllIds.has(id)
      });
    }
  }
  for (const gn of globalList) {
    if (gn && gn.id && isEligible(gn.createdAt)) {
      const id = String(gn.id);
      if (!byId.has(id)) {
        byId.set(id, {
          id,
          title: gn.title,
          message: gn.message,
          type: gn.type || 'info',
          read: readGlobalIds.has(id) || readAllIds.has(id),
          createdAt: Number(gn.createdAt || now)
        });
      }
    }
  }

  return Array.from(byId.values()).sort((a: any, b: any) => Number(b.createdAt || 0) - Number(a.createdAt || 0));
}

async function buildClientUserState(userId: string, authUser?: { id?: string; email?: string; user_metadata?: any } | null) {
  if (!supabaseAdmin) {
    console.error('[Auth-State] supabaseAdmin is not configured.');
    return null;
  }

  const [userRes, openTradesRes, recentTradesRes, botSettingsRes, transRes, globalSettingsRes] = await Promise.all([
    supabaseAdmin.from('users').select('*').eq('id', userId).maybeSingle(),
    supabaseAdmin
      .from('trades')
      .select('id, coin, amount, type, price, status, profit, target_profit, account_type, timestamp, duration, source')
      .eq('user_id', userId)
      .eq('status', 'OPEN'),
    supabaseAdmin
      .from('trades')
      .select('id, coin, amount, type, price, status, profit, target_profit, account_type, timestamp, duration, source')
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .limit(60),
    supabaseAdmin
      .from('bot_settings')
      .select('*')
      .eq('user_id', userId)
      .order('updated_at', { ascending: false }),
    supabaseAdmin
      .from('transactions')
      .select('*')
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .limit(200),
    supabaseAdmin
      .from('platform_settings')
      .select('config')
      .eq('id', 'global')
      .maybeSingle()
  ]);

  const tradeDedupMap = new Map<string, any>();
  (openTradesRes.data || []).forEach(t => tradeDedupMap.set(t.id, t));
  (recentTradesRes.data || []).forEach(t => {
    if (!tradeDedupMap.has(t.id)) tradeDedupMap.set(t.id, t);
  });
  const tradesData = Array.from(tradeDedupMap.values());

  let userData = userRes.data;
  if (userRes.error) {
    console.error('[Auth-State] Error querying public.users:', userRes.error.message);
    return null;
  }

  if (!userData && authUser?.id) {
    const email = authUser.email || '';
    const meta = authUser.user_metadata || {};
    const defaultRefCode = meta.referral_code || `MKT-${Math.random().toString(36).substring(2, 8).toUpperCase()}`;
    const newProfile: Record<string, any> = {
      id: authUser.id,
      email,
      username: meta.username || (email ? email.split('@')[0] : 'Trader'),
      role: isAdminUser(authUser) ? 'admin' : 'user',
      demo_balance: 10000,
      real_balance: 0,
      active_account: 'DEMO',
      verification_status: 'not_verified',
      referral_code: defaultRefCode
    };
    const { data: insertedUser, error: insertErr } = await supabaseAdmin
      .from('users')
      .upsert(newProfile, { onConflict: 'id' })
      .select('*')
      .single();
    if (insertErr) {
      console.error('[Auth-State] Error creating missing public.users profile:', insertErr.message);
      return null;
    }
    userData = insertedUser;
  }

  if (!userData) return null;

  const transactionsData = transRes.data || [];

  let justAutoVerified = false;
  let verificationStatus = userData.verification_status || 'not_verified';
  const verificationSubmittedAt = userData.verification_submitted_at ? Number(userData.verification_submitted_at) : undefined;
  if (verificationStatus === 'pending' && verificationSubmittedAt) {
    const seed = parseInt(userData.id.slice(0, 8), 36) || 0;
    const threshold = 5 * 60 * 1000 + ((seed % 1000) / 1000) * (5 * 60 * 1000);
    if (Date.now() - verificationSubmittedAt >= threshold) {
      const { error: verErr } = await supabaseAdmin
        .from('users')
        .update({ verification_status: 'verified' })
        .eq('id', userId);
      if (!verErr) {
        verificationStatus = 'verified';
        justAutoVerified = true;
      }
    }
  }

  const botSettingsRows = Array.isArray(botSettingsRes.data) ? botSettingsRes.data : (botSettingsRes.data ? [botSettingsRes.data] : []);
  const botSettingsData = botSettingsRows[0];

  const today = new Date().toISOString().split('T')[0];
  let dailyProfitReal = Number(userData.daily_profit_real || 0);
  let dailyProfitDemo = Number(userData.daily_profit_demo || 0);
  let dailyTradesReal = Number(userData.daily_trades_real || 0);
  let dailyTradesDemo = Number(userData.daily_trades_demo || 0);
  let lastProfitResetDate = userData.last_profit_reset_date;
  let rawBotStats = botSettingsRows.length > 1
    ? mergeBotStatsNotifications(botSettingsRows)
    : { ...(botSettingsData?.bot_stats || {}) };
  let botLogs = botSettingsData?.bot_logs || [];

  if (!lastProfitResetDate) {
    lastProfitResetDate = today;
    await supabaseAdmin.from('users').update({ last_profit_reset_date: today }).eq('id', userId);
  } else if (lastProfitResetDate !== today) {
    lastProfitResetDate = today;
    dailyProfitReal = 0;
    dailyProfitDemo = 0;
    dailyTradesReal = 0;
    dailyTradesDemo = 0;
    botLogs = [];
    rawBotStats = {
      ...rawBotStats,
      daily_profit_real: 0,
      daily_profit_demo: 0,
      daily_trades_real: 0,
      daily_trades_demo: 0
    };
    await Promise.all([
      supabaseAdmin.from('users').update({
        daily_profit_real: 0,
        daily_profit_demo: 0,
        daily_trades_real: 0,
        daily_trades_demo: 0,
        last_profit_reset_date: today
      }).eq('id', userId),
      supabaseAdmin.from('bot_settings').update({
        bot_logs: [],
        bot_stats: rawBotStats
      }).eq('user_id', userId)
    ]);
  }

  const computedRole = isAdminUser(authUser || { id: userData.id, email: userData.email }, userData.role)
    ? 'admin'
    : (userData.role || 'user');

  const sortedTransactions = (transactionsData || [])
    .sort((a: any, b: any) => new Date(b.created_at || b.timestamp || 0).getTime() - new Date(a.created_at || a.timestamp || 0).getTime())
    .map((t: any) => ({
      id: t.id,
      userId: t.user_id,
      type: (t.type || '').toUpperCase(),
      amount: Number(t.amount),
      status: t.status,
      timestamp: new Date(t.timestamp || t.created_at).getTime(),
      accountType: t.account_type,
      method: t.method,
      externalId: t.external_id
    }));

  const incomingTrades = (tradesData || [])
    .map((t: any) => ({
      id: t.id,
      coin: t.coin,
      amount: Number(t.amount),
      type: t.type,
      price: Number(t.price),
      status: t.status,
      profit: Number(t.profit),
      targetProfit: t.target_profit !== undefined && t.target_profit !== null ? Number(t.target_profit) : undefined,
      timestamp: new Date(t.timestamp).getTime(),
      accountType: (t.account_type || 'DEMO').toUpperCase(),
      duration: t.duration || 0,
      source: t.source
    }))
    .sort((a: any, b: any) => (Number(b.timestamp) || 0) - (Number(a.timestamp) || 0));

  const suspStatus = await evaluateDepositSuspension(userId);
  const depositSuspendedUntil = suspStatus.suspended && suspStatus.suspendedUntil && suspStatus.suspendedUntil > Date.now()
    ? suspStatus.suspendedUntil
    : null;

  const activeAccount = userData.active_account || 'DEMO';
  const userCreatedAtMs = userData.created_at ? new Date(userData.created_at).getTime() : 0;
  const globalNotifications = Array.isArray(globalSettingsRes?.data?.config?.global_notifications)
    ? globalSettingsRes.data.config.global_notifications
    : [];
  const userNotifications = mergeUserNotifications(rawBotStats, globalNotifications, userCreatedAtMs);
  const botStatsSafe = { ...rawBotStats };
  delete botStatsSafe.deposit_suspension;
  delete botStatsSafe.session_start_profits;
  delete botStatsSafe.notifications;
  delete botStatsSafe.read_global_notifications;
  delete botStatsSafe.read_notification_ids;
  delete botStatsSafe.remediated_payhero_breach_v1;
  delete botStatsSafe.remediated_payhero_breach_withdraw_v2;
  delete botStatsSafe.reconciled_admin_withdraw_72000_v1;

  const formattedUser = {
    id: userData.id,
    username: userData.username,
    email: userData.email,
    phone: userData.phone || userData.phone_number,
    avatar: userData.avatar,
    role: computedRole,
    demoBalance: Math.max(0, Number(userData.demo_balance || 0)),
    realBalance: Math.max(0, Number(userData.real_balance || 0)),
    activeAccount,
    verificationStatus,
    verificationSubmittedAt,
    profit: activeAccount === 'REAL' ? Number(userData.total_profit_real || 0) : Number(userData.total_profit_demo || 0),
    dailyProfit: activeAccount === 'REAL' ? dailyProfitReal : dailyProfitDemo,
    dailyTrades: activeAccount === 'REAL' ? dailyTradesReal : dailyTradesDemo,
    totalProfitReal: Number(userData.total_profit_real || 0),
    totalProfitDemo: Number(userData.total_profit_demo || 0),
    dailyProfitReal,
    dailyProfitDemo,
    dailyTradesReal,
    dailyTradesDemo,
    lastProfitResetDate,
    referralCode: userData.referral_code,
    referredBy: userData.referred_by,
    transactions: sortedTransactions,
    bots: botSettingsData ? {
      scalping: botSettingsData.scalping_active === true,
      trend: botSettingsData.trend_active === true,
      ai: botSettingsData.ai_active === true,
      vortex: rawBotStats.active_states?.vortex === true || rawBotStats.active_states?.vortex === 'true',
      orbit: rawBotStats.active_states?.orbit === true || rawBotStats.active_states?.orbit === 'true',
      starlight: rawBotStats.active_states?.starlight === true || rawBotStats.active_states?.starlight === 'true',
      galaxy: rawBotStats.active_states?.galaxy === true || rawBotStats.active_states?.galaxy === 'true',
      nova: rawBotStats.active_states?.nova === true || rawBotStats.active_states?.nova === 'true',
      wizard1: rawBotStats.active_states?.wizard1 === true || rawBotStats.active_states?.wizard1 === 'true',
      wizard2: rawBotStats.active_states?.wizard2 === true || rawBotStats.active_states?.wizard2 === 'true',
      custom: botSettingsData.custom_active === true,
    } : {
      scalping: false, trend: false, ai: false, vortex: false, orbit: false, starlight: false, galaxy: false, nova: false, wizard1: false, wizard2: false, custom: false,
    },
    botConfigs: rawBotStats.configs || {},
    botStats: botStatsSafe,
    customBots: rawBotStats.custom_bots || [],
    activeCustomBotIds: rawBotStats.active_states?.active_custom_ids || [],
    unlockedBotIds: rawBotStats.unlocked_bot_ids || [],
    botLogs,
    botStake: Number(botSettingsData?.bot_stake || 10),
    targetProfitPercentage: Number(botSettingsData?.target_profit_percentage || 0),
    referralBonusClaimed: userData.referral_bonus_claimed || false,
    copyingTraderId: userData.copying_trader_id,
    depositSuspendedUntil,
    notifications: userNotifications,
    createdAt: new Date(userData.created_at).getTime(),
    trades: incomingTrades,
    preferences: {
      indicators: userData.preferred_indicators || null,
      chartType: userData.preferred_chart_type || null,
      timeframe: userData.preferred_timeframe || null
    }
  };

  return { user: formattedUser, justAutoVerified };
}

// ============================================================
// Auth & Session Endpoints (HttpOnly Cookies, zero DB leak)
// ============================================================
router.post('/auth/login', async (req, res) => {
  const { email, password } = req.body || {};
  if (!email || !password) {
    return res.status(400).json({ error: 'Email and password are required.' });
  }
  if (!supabaseUrl || (!supabaseAnonKey && !serviceRoleKey)) {
    return res.status(503).json({ error: 'Authentication service is temporarily unavailable.' });
  }

  try {
    const { data, error } = await supabase.auth.signInWithPassword({ email: String(email).trim(), password: String(password) });
    if (error) {
      if (error.message?.toLowerCase().includes('rate limit exceeded')) {
        return res.status(429).json({ error: 'Too many login attempts. Please wait a few minutes and try again.' });
      }
      return res.status(401).json({ error: error.message || 'Invalid email or password.' });
    }

    if (!data.session?.user || !data.session.access_token) {
      return res.status(401).json({ error: 'Authentication failed.' });
    }

    setAuthCookies(req, res, data.session.access_token, data.session.refresh_token);
    const state = await buildClientUserState(data.session.user.id, data.session.user);
    if (!state?.user) {
      return res.status(500).json({ error: 'Unable to load account profile. Please try again.' });
    }
    return res.json({ success: true, user: state.user });
  } catch (err: any) {
    return res.status(500).json({ error: err.message || 'Login failed.' });
  }
});

router.post('/auth/register', async (req, res) => {
  const { username, email, password, phone, refCode } = req.body || {};
  if (!username || !email || !password) {
    return res.status(400).json({ error: 'Username, email, and password are required.' });
  }
  if (!supabaseUrl || (!supabaseAnonKey && !serviceRoleKey)) {
    return res.status(503).json({ error: 'Registration service is temporarily unavailable.' });
  }

  try {
    const role = 'user';
    const userReferralCode = `MKT-${Math.random().toString(36).substring(2, 8).toUpperCase()}`;

    const { data: authData, error: authError } = await supabase.auth.signUp({
      email: String(email).trim(),
      password: String(password),
      options: {
        data: {
          username: String(username).trim(),
          role,
          phone: phone ? String(phone).trim() : undefined,
          referral_code: userReferralCode,
          referred_by: refCode ? String(refCode).trim() : undefined
        }
      }
    });

    if (authError) {
      if (authError.message?.toLowerCase().includes('rate limit exceeded')) {
        return res.status(429).json({ error: 'Registration limit reached. Please wait a moment before trying again.' });
      }
      if (authError.message?.toLowerCase().includes('leaked')) {
        return res.status(400).json({ error: 'This password has appeared in a public breach. Please choose a stronger, unique password.' });
      }
      return res.status(400).json({ error: authError.message || 'Registration failed.' });
    }

    if (!authData.user) {
      return res.status(400).json({ error: 'Registration could not be completed.' });
    }

    if (authData.user.identities?.length === 0) {
      return res.status(409).json({ error: 'This email is already registered. Please try logging in.' });
    }

    await new Promise(resolve => setTimeout(resolve, 1200));
    if (supabaseAdmin) {
      await supabaseAdmin.from('users').update({
        referral_code: userReferralCode,
        referred_by: refCode ? String(refCode).trim() : null
      }).eq('id', authData.user.id);
    }

    if (authData.session?.access_token) {
      setAuthCookies(req, res, authData.session.access_token, authData.session.refresh_token);
    }

    const state = await buildClientUserState(authData.user.id, authData.user);
    return res.json({
      success: true,
      user: state?.user || null,
      requiresEmailConfirmation: !authData.session
    });
  } catch (err: any) {
    return res.status(500).json({ error: err.message || 'Registration failed.' });
  }
});

router.post('/auth/logout', async (req, res) => {
  clearAuthCookies(req, res);
  return res.json({ success: true });
});

router.get('/auth/session', async (req, res) => {
  const authUser = await getAuthenticatedUser(req, res);
  if (!authUser) {
    return res.json({ authenticated: false, user: null });
  }
  const state = await buildClientUserState(authUser.id, authUser);
  if (!state) {
    return res.json({ authenticated: false, user: null });
  }
  return res.json({ authenticated: true, user: state.user, justAutoVerified: state.justAutoVerified });
});

// ============================================================
// Account & Preferences Endpoints
// ============================================================
router.get('/account/state', async (req, res) => {
  const authUser = await requireAuth(req, res);
  if (!authUser) return;
  const state = await buildClientUserState(authUser.id, authUser);
  if (!state) return res.status(404).json({ error: 'Account not found' });
  return res.json(state);
});

router.post('/account/switch-account', async (req, res) => {
  const authUser = await requireAuth(req, res);
  if (!authUser) return;
  if (!supabaseAdmin) return res.status(503).json({ error: 'Service unavailable' });

  const accountType = req.body?.accountType === 'REAL' ? 'REAL' : 'DEMO';
  const { error } = await supabaseAdmin.from('users').update({ active_account: accountType }).eq('id', authUser.id);
  if (error) return res.status(500).json({ error: 'Failed to switch account' });
  return res.json({ success: true, activeAccount: accountType });
});

router.post('/account/reset-demo', async (req, res) => {
  const authUser = await requireAuth(req, res);
  if (!authUser) return;
  if (!supabaseAdmin) return res.status(503).json({ error: 'Service unavailable' });

  const [uRes] = await Promise.all([
    supabaseAdmin.from('users').update({
      demo_balance: 10000,
      total_profit_demo: 0,
      daily_profit_demo: 0,
      daily_trades_demo: 0
    }).eq('id', authUser.id),
    supabaseAdmin.from('trades').delete().eq('user_id', authUser.id).eq('account_type', 'DEMO')
  ]);

  if (uRes.error) return res.status(500).json({ error: 'Failed to reset demo balance' });
  return res.json({ success: true, demoBalance: 10000 });
});

router.patch('/account/profile', async (req, res) => {
  const authUser = await requireAuth(req, res);
  if (!authUser) return;
  if (!supabaseAdmin) return res.status(503).json({ error: 'Service unavailable' });

  const allowedUpdates: Record<string, any> = {};
  if (typeof req.body?.username === 'string') allowedUpdates.username = req.body.username.trim().slice(0, 80);
  if (typeof req.body?.email === 'string') allowedUpdates.email = req.body.email.trim().slice(0, 120);
  if (typeof req.body?.phone === 'string') allowedUpdates.phone = req.body.phone.trim().slice(0, 30);
  if (typeof req.body?.avatar === 'string') allowedUpdates.avatar = req.body.avatar.trim().slice(0, 500);

  if (Object.keys(allowedUpdates).length === 0) {
    return res.json({ success: true });
  }

  const { error } = await supabaseAdmin.from('users').update(allowedUpdates).eq('id', authUser.id);
  if (error) return res.status(500).json({ error: 'Failed to update profile' });
  return res.json({ success: true });
});

router.patch('/account/preferences', async (req, res) => {
  const authUser = await requireAuth(req, res);
  if (!authUser) return;
  if (!supabaseAdmin) return res.status(503).json({ error: 'Service unavailable' });

  const updates: Record<string, any> = {};
  if (req.body?.indicators && typeof req.body.indicators === 'object') updates.preferred_indicators = req.body.indicators;
  if (typeof req.body?.chartType === 'string') updates.preferred_chart_type = req.body.chartType;
  if (typeof req.body?.timeframe === 'string') updates.preferred_timeframe = req.body.timeframe;

  if (Object.keys(updates).length > 0) {
    await supabaseAdmin.from('users').update(updates).eq('id', authUser.id);
  }
  return res.json({ success: true });
});

router.post('/account/verification', async (req, res) => {
  const authUser = await requireAuth(req, res);
  if (!authUser) return;
  if (!supabaseAdmin) return res.status(503).json({ error: 'Service unavailable' });

  const now = Date.now();
  const { error } = await supabaseAdmin.from('users').update({
    verification_status: 'pending',
    verification_documents: req.body?.docs || {},
    verification_submitted_at: now
  }).eq('id', authUser.id);

  if (error) return res.status(500).json({ error: 'Failed to submit verification' });
  return res.json({ success: true, verificationSubmittedAt: now });
});

router.post('/account/transactions/deposit', async (req, res) => {
  const authUser = await requireAuth(req, res);
  if (!authUser) return;
  if (!supabaseAdmin) return res.status(503).json({ error: 'Service unavailable' });

  const clientTzOffset = req.body?.tzOffset ? Number(req.body.tzOffset) : undefined;
  const suspension = await evaluateDepositSuspension(authUser.id, { isNewAttempt: true, clientTzOffset });
  if (suspension.suspended) {
    return res.status(403).json({
      success: false,
      suspended: true,
      suspendedUntil: suspension.suspendedUntil,
      remainingMs: suspension.remainingMs,
      error: suspension.message
    });
  }

  const amount = Number(req.body?.amount || 0);
  const accountType = req.body?.accountType === 'DEMO' ? 'DEMO' : 'REAL';
  const method = String(req.body?.method || 'Direct').slice(0, 100);

  if (!Number.isFinite(amount) || amount <= 0) {
    return res.status(400).json({ error: 'Invalid deposit amount' });
  }

  const { data: insertedTrans, error: transError } = await supabaseAdmin.from('transactions').insert({
    user_id: authUser.id,
    type: 'DEPOSIT',
    amount,
    status: 'pending',
    account_type: accountType,
    method,
    timestamp: new Date().toISOString()
  }).select().single();

  if (transError) return res.status(500).json({ error: 'Failed to record transaction' });

  // Trim older transactions beyond latest 200
  const { data: oldTrans } = await supabaseAdmin
    .from('transactions')
    .select('id')
    .eq('user_id', authUser.id)
    .order('created_at', { ascending: false })
    .range(200, 1000);
  if (oldTrans && oldTrans.length > 0) {
    await supabaseAdmin.from('transactions').delete().in('id', oldTrans.map((t: any) => t.id));
  }

  return res.json({
    success: true,
    transaction: {
      id: insertedTrans.id,
      userId: insertedTrans.user_id,
      type: (insertedTrans.type || '').toUpperCase(),
      amount: Number(insertedTrans.amount),
      status: insertedTrans.status,
      timestamp: new Date(insertedTrans.timestamp || insertedTrans.created_at).getTime(),
      accountType: insertedTrans.account_type,
      method: insertedTrans.method,
      externalId: insertedTrans.external_id
    }
  });
});

// ============================================================
// Bot Management Endpoints (All server-verified)
// ============================================================
router.post('/bots/unlock', async (req, res) => {
  const authUser = await requireAuth(req, res);
  if (!authUser) return;
  if (!supabaseAdmin) return res.status(503).json({ error: 'Service unavailable' });

  const { botId, password } = req.body || {};
  if (botId !== 'wizard1' && botId !== 'wizard2') {
    return res.json({ success: true });
  }

  const { data: userRow } = await supabaseAdmin.from('users').select('role').eq('id', authUser.id).maybeSingle();
  const isPrivileged = isAdminUser(authUser, userRow?.role) || userRow?.role === 'marketer';

  const { data: existingSettings } = await supabaseAdmin
    .from('bot_settings')
    .select('bot_stats')
    .eq('user_id', authUser.id)
    .maybeSingle();

  const existingUnlocked: string[] = existingSettings?.bot_stats?.unlocked_bot_ids || [];
  if (isPrivileged || existingUnlocked.includes(botId)) {
    return res.json({ success: true, unlockedBotIds: Array.from(new Set([...existingUnlocked, botId])) });
  }

  if (!password) {
    return res.status(400).json({ code: 'PASSWORD_REQUIRED', error: 'PASSWORD_REQUIRED' });
  }

  const { data: globalRow } = await supabaseAdmin
    .from('platform_settings')
    .select('config')
    .eq('id', 'global')
    .maybeSingle();

  const config = globalRow?.config || {};
  const expectedPassword = botId === 'wizard1'
    ? (config.wizard1_password || process.env.WIZARD1_PASSWORD || 'Wiz1@Alpha7')
    : (config.wizard2_password || process.env.WIZARD2_PASSWORD || 'Wiz2#Beta9');

  if (String(password) !== String(expectedPassword)) {
    return res.status(403).json({ error: 'Incorrect bot password.' });
  }

  const newUnlocked = Array.from(new Set([...existingUnlocked, botId]));
  const nextStats = {
    ...(existingSettings?.bot_stats || {}),
    unlocked_bot_ids: newUnlocked
  };

  await supabaseAdmin.from('bot_settings').upsert({
    user_id: authUser.id,
    bot_type: 'multi',
    bot_stats: nextStats,
    updated_at: new Date().toISOString()
  }, { onConflict: 'user_id' });

  return res.json({ success: true, unlockedBotIds: newUnlocked });
});

router.post('/bots/config', async (req, res) => {
  const authUser = await requireAuth(req, res);
  if (!authUser) return;
  if (!supabaseAdmin) return res.status(503).json({ error: 'Service unavailable' });

  const { botId, coin, timeframe, stake, targetProfit } = req.body || {};
  if (!botId) return res.status(400).json({ error: 'Missing botId' });

  const finalStake = stake !== undefined ? Math.min(Math.max(1, Number(stake) || 10), 50000) : undefined;
  const updatedConfigs = await withUserBotLock(authUser.id, async () => {
    const { data: existing } = await supabaseAdmin!
      .from('bot_settings')
      .select('bot_stats')
      .eq('user_id', authUser.id)
      .maybeSingle();

    const currentStats = existing?.bot_stats || {};
    const nextConfigs = {
      ...(currentStats.configs || {}),
      [botId]: { coin, timeframe, stake: finalStake, targetProfit }
    };

    await supabaseAdmin!.from('bot_settings').upsert({
      user_id: authUser.id,
      bot_type: 'multi',
      bot_stats: {
        ...currentStats,
        configs: nextConfigs
      },
      updated_at: new Date().toISOString()
    }, { onConflict: 'user_id' });

    return nextConfigs;
  });

  return res.json({ success: true, configs: updatedConfigs });
});

router.post('/bots/global-settings', async (req, res) => {
  const authUser = await requireAuth(req, res);
  if (!authUser) return;
  if (!supabaseAdmin) return res.status(503).json({ error: 'Service unavailable' });

  const stake = Math.min(Math.max(1, Number(req.body?.stake) || 10), 50000);
  const targetPercentage = Number(req.body?.targetPercentage) || 0;

  await withUserBotLock(authUser.id, async () => {
    const { data: existing } = await supabaseAdmin!
      .from('bot_settings')
      .select('bot_stats, bot_stake')
      .eq('user_id', authUser.id)
      .maybeSingle();

    const currentStats = existing?.bot_stats || {};
    const prevStake = Number(existing?.bot_stake || 10);
    const updatedConfigs: Record<string, any> = { ...(currentStats.configs || {}) };

    Object.keys(updatedConfigs).forEach(botId => {
      if (updatedConfigs[botId].stake === prevStake || !updatedConfigs[botId].stake) {
        updatedConfigs[botId] = {
          ...updatedConfigs[botId],
          stake,
          targetProfit: targetPercentage
        };
      }
    });

    await supabaseAdmin!.from('bot_settings').upsert({
      user_id: authUser.id,
      bot_type: 'multi',
      bot_stake: stake,
      target_profit_percentage: targetPercentage,
      bot_stats: {
        ...currentStats,
        configs: updatedConfigs
      },
      updated_at: new Date().toISOString()
    }, { onConflict: 'user_id' });
  });

  return res.json({ success: true });
});

router.post('/bots/import', async (req, res) => {
  const authUser = await requireAuth(req, res);
  if (!authUser) return;
  if (!supabaseAdmin) return res.status(503).json({ error: 'Service unavailable' });

  const { name, strategy, risk, currency } = req.body || {};
  if (!name || !strategy) return res.status(400).json({ error: 'Missing bot name or strategy' });

  const newBot = {
    id: `custom-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
    name: String(name).slice(0, 80),
    strategy: String(strategy).slice(0, 80),
    risk: String(risk || 'Medium').slice(0, 40),
    currency: String(currency || 'BTC').slice(0, 20),
    createdAt: Date.now()
  };

  await withUserBotLock(authUser.id, async () => {
    const { data: existing } = await supabaseAdmin!
      .from('bot_settings')
      .select('bot_stats')
      .eq('user_id', authUser.id)
      .maybeSingle();

    const currentStats = existing?.bot_stats || {};
    const updatedCustomBots = [...(currentStats.custom_bots || []), newBot];

    await supabaseAdmin!.from('bot_settings').upsert({
      user_id: authUser.id,
      bot_type: 'multi',
      bot_stats: {
        ...currentStats,
        custom_bots: updatedCustomBots
      },
      updated_at: new Date().toISOString()
    }, { onConflict: 'user_id' });
  });

  return res.json({ success: true, bot: newBot });
});

router.post('/bots/stop-log', async (req, res) => {
  const authUser = await requireAuth(req, res);
  if (!authUser) return;
  if (!supabaseAdmin) return res.status(503).json({ error: 'Service unavailable' });

  const { botId, reason, isUserInitiated, profitGoal, actualProfit, actualBalance, minRequiredBalance } = req.body || {};
  await supabaseAdmin.from('bot_stop_logs').insert({
    user_id: authUser.id,
    bot_id: botId,
    bot_name: botId,
    stop_reason: reason || 'MANUAL',
    previous_status: 'ACTIVE',
    profit_goal: Number(profitGoal || 0),
    actual_profit: Number(actualProfit || 0),
    actual_balance: Number(actualBalance || 0),
    min_required_balance: Number(minRequiredBalance || 10),
    is_user_initiated: Boolean(isUserInitiated)
  });

  return res.json({ success: true });
});

router.post('/bot/toggle', async (req, res) => {
  const authUser = await requireAuth(req, res);
  if (!authUser) return;
  if (!supabaseAdmin) return res.status(500).json({ error: 'Service configuration error.' });

  try {
    const { botId, active, updatePayload } = req.body || {};
    if (!botId) return res.status(400).json({ error: 'Missing botId' });

    const toggleOutcome = await withUserBotLock(authUser.id, async () => {
      const [{ data: userRow }, { data: existingRows }] = await Promise.all([
        supabaseAdmin!.from('users').select('role, active_account').eq('id', authUser.id).maybeSingle(),
        supabaseAdmin!.from('bot_settings').select('*').eq('user_id', authUser.id).order('updated_at', { ascending: false })
      ]);

      const existingList = Array.isArray(existingRows) ? existingRows : [];
      const existing = existingList[0] || null;
      const mergedExistingStats = existingList.length > 0 ? mergeBotStatsNotifications(existingList) : {};

      const isWizard = botId === 'wizard1' || botId === 'wizard2';
      const isPrivileged = isAdminUser(authUser, userRow?.role) || userRow?.role === 'marketer';

      if (isWizard && active && userRow?.active_account === 'DEMO') {
        return { status: 400, body: { error: 'Vertex bots cannot be used with Demo accounts. Please switch to a REAL account.' } };
      }

      const unlockedList: string[] = mergedExistingStats?.unlocked_bot_ids || [];
      if (isWizard && active && !isPrivileged && !unlockedList.includes(botId)) {
        return { status: 403, body: { error: 'LOCKED' } };
      }

      const existingActiveStates = mergedExistingStats?.active_states || {};
      const existingConfigs = mergedExistingStats?.configs || {};
      const payloadBotConfig = updatePayload?.bot_stats?.configs?.[botId];

      // Only update config for the specific botId being toggled, preserving all other bots' configs and stakes
      const nextConfigs = payloadBotConfig
        ? { ...existingConfigs, [botId]: payloadBotConfig }
        : { ...existingConfigs };

      const nextSessionProfits = { ...(mergedExistingStats?.session_profits || {}) };
      if (active) {
        nextSessionProfits[botId] = 0;
      } else {
        delete nextSessionProfits[botId];
      }

      // Strictly mutate ONLY the requested botId's active flag; never let a client payload overwrite other bots
      const nextActiveStates: Record<string, any> = {
        ...existingActiveStates,
        [botId]: Boolean(active)
      };
      if (botId.startsWith('custom-')) {
        const curIds: string[] = Array.isArray(nextActiveStates.active_custom_ids) ? nextActiveStates.active_custom_ids : [];
        nextActiveStates.active_custom_ids = active
          ? Array.from(new Set([...curIds, botId]))
          : curIds.filter((id) => id !== botId);
      }

      const cleanPayload: any = {
        user_id: authUser.id,
        bot_type: 'multi',
        updated_at: new Date().toISOString(),
        bot_logs: existing?.bot_logs || [],
        scalping_active: botId === 'scalping' ? Boolean(active) : Boolean(existing?.scalping_active),
        trend_active: botId === 'trend' ? Boolean(active) : Boolean(existing?.trend_active),
        ai_active: botId === 'ai' ? Boolean(active) : Boolean(existing?.ai_active),
        custom_active: botId === 'custom' ? Boolean(active) : Boolean(existing?.custom_active),
        bot_stats: {
          ...mergedExistingStats,
          configs: nextConfigs,
          session_profits: nextSessionProfits,
          deposit_suspension: mergedExistingStats?.deposit_suspension,
          unlocked_bot_ids: mergedExistingStats?.unlocked_bot_ids || [],
          custom_bots: mergedExistingStats?.custom_bots || [],
          notifications: mergedExistingStats?.notifications,
          read_global_notifications: mergedExistingStats?.read_global_notifications,
          read_notification_ids: mergedExistingStats?.read_notification_ids,
          active_states: nextActiveStates
        }
      };

      const { error } = existingList.length > 0
        ? await supabaseAdmin!.from('bot_settings').update(cleanPayload).eq('user_id', authUser.id)
        : await supabaseAdmin!.from('bot_settings').insert(cleanPayload);

      if (error) throw error;

      const anyActiveNow = Boolean(
        cleanPayload.scalping_active ||
        cleanPayload.trend_active ||
        cleanPayload.ai_active ||
        cleanPayload.custom_active ||
        Object.entries(nextActiveStates).some(([k, v]) => k !== 'active_custom_ids' && (v === true || v === 'true')) ||
        (Array.isArray(nextActiveStates.active_custom_ids) && nextActiveStates.active_custom_ids.length > 0)
      );
      if (anyActiveNow) {
        knownActiveBotUserIds.add(authUser.id);
      } else {
        knownActiveBotUserIds.delete(authUser.id);
      }

      lastManualToggleTsByUser.set(authUser.id, Date.now());

      const toggleBots = buildBotsFlagsFromSettings(cleanPayload, nextActiveStates);
      const toggleCustomIds = nextActiveStates.active_custom_ids || [];

      return {
        status: 200,
        body: {
          success: true,
          bots: toggleBots,
          activeCustomBotIds: toggleCustomIds,
          botConfigs: nextConfigs,
          botStats: cleanPayload.bot_stats,
          botLogs: cleanPayload.bot_logs
        }
      };
    });

    if (toggleOutcome.status !== 200) {
      return res.status(toggleOutcome.status).json(toggleOutcome.body);
    }

    let instantResult: any = null;
    if (active) {
      instantResult = await executeInstantBotTrade(authUser.id, botId);
    }

    if (!active || !instantResult) {
      pushUserRealtimeEvent(authUser.id, 'bot-update', {
        ts: Date.now(),
        bots: toggleOutcome.body.bots,
        activeCustomBotIds: toggleOutcome.body.activeCustomBotIds,
        botConfigs: toggleOutcome.body.botConfigs,
        botStats: toggleOutcome.body.botStats,
        botLogs: toggleOutcome.body.botLogs
      });
    }

    return res.json({
      success: true,
      instantResult,
      bots: instantResult?.bots || toggleOutcome.body.bots,
      activeCustomBotIds: instantResult?.activeCustomBotIds || toggleOutcome.body.activeCustomBotIds,
      botConfigs: instantResult?.botConfigs || toggleOutcome.body.botConfigs,
      botStats: instantResult?.botStats || toggleOutcome.body.botStats,
      botLogs: instantResult?.botLogs || toggleOutcome.body.botLogs,
      stoppedBots: instantResult?.stoppedBots || []
    });
  } catch (error: any) {
    console.error('[API] Bot Toggle Error:', error.message);
    res.status(500).json({ error: 'Failed to update bot status' });
  }
});

// ============================================================
// Copy Trading Endpoints (Never leaks trader passwords to users)
// ============================================================
router.get('/copy-traders', async (req, res) => {
  const authUser = await getAuthenticatedUser(req, res);
  let dbRole: string | null = null;
  if (authUser && supabaseAdmin) {
    const { data: uRow } = await supabaseAdmin.from('users').select('role').eq('id', authUser.id).maybeSingle();
    dbRole = uRow?.role || null;
  }
  const isAdmin = authUser ? isAdminUser(authUser, dbRole) : false;

  let merged: any[] = [];
  if (supabaseAdmin) {
    const { data: tradersData } = await supabaseAdmin
      .from('copy_traders')
      .select('*')
      .limit(50)
      .order('total_profit', { ascending: false });

    if (tradersData) {
      merged = tradersData.map((t: any) => ({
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
    }
  }

  for (const def of SERVER_DEFAULT_COPY_TRADERS) {
    if (!merged.some(m => m.id === def.id)) {
      merged.push(def);
    }
  }

  // Strip passwords unless requester is admin or creator of that specific profile
  const sanitized = merged.map((t: any) => {
    const canSeePassword = Boolean(isAdmin || (authUser && t.createdBy === authUser.id));
    const { password, ...rest } = t;
    return {
      ...rest,
      requiresPassword: Boolean(password),
      ...(canSeePassword ? { password } : {})
    };
  });

  return res.json(sanitized);
});

router.post('/copy-trading/start', async (req, res) => {
  const authUser = await requireAuth(req, res);
  if (!authUser) return;
  if (!supabaseAdmin) return res.status(503).json({ error: 'Service unavailable' });

  const { traderId, password } = req.body || {};
  if (!traderId) return res.status(400).json({ error: 'Missing traderId' });

  const { data: userRow } = await supabaseAdmin
    .from('users')
    .select('active_account, real_balance')
    .eq('id', authUser.id)
    .maybeSingle();

  if (!userRow || userRow.active_account !== 'REAL') {
    return res.status(400).json({ error: 'Copy trading is only available for Real accounts.' });
  }

  let trader: any = null;
  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(traderId);
  if (isUuid) {
    const { data } = await supabaseAdmin.from('copy_traders').select('*').eq('id', traderId).maybeSingle();
    if (data) {
      trader = {
        id: data.id,
        password: data.password,
        minInvestment: Number(data.min_investment || 0)
      };
    }
  }
  if (!trader) {
    trader = SERVER_DEFAULT_COPY_TRADERS.find(t => t.id === traderId) || null;
  }

  if (!trader) return res.status(404).json({ error: 'Trader not found' });

  if (Number(userRow.real_balance || 0) < trader.minInvestment) {
    return res.status(400).json({ error: `Minimum investment of $${trader.minInvestment} required.` });
  }

  if (trader.password && String(password || '') !== String(trader.password)) {
    return res.status(403).json({ error: 'The password provided is incorrect. Please contact the trader for access.' });
  }

  const { error } = await supabaseAdmin.from('users').update({ copying_trader_id: traderId }).eq('id', authUser.id);
  if (error) return res.status(500).json({ error: 'Failed to start copy trading' });
  return res.json({ success: true, copyingTraderId: traderId });
});

router.post('/copy-trading/stop', async (req, res) => {
  const authUser = await requireAuth(req, res);
  if (!authUser) return;
  if (!supabaseAdmin) return res.status(503).json({ error: 'Service unavailable' });

  const { error } = await supabaseAdmin.from('users').update({ copying_trader_id: null }).eq('id', authUser.id);
  if (error) return res.status(500).json({ error: 'Failed to stop copy trading' });
  return res.json({ success: true });
});

router.post('/copy-traders', async (req, res) => {
  const authUser = await requireAuth(req, res);
  if (!authUser) return;
  if (!supabaseAdmin) return res.status(503).json({ error: 'Service unavailable' });

  const { data: userRow } = await supabaseAdmin.from('users').select('role').eq('id', authUser.id).maybeSingle();
  const isPrivileged = isAdminUser(authUser, userRow?.role) || userRow?.role === 'marketer';
  if (!isPrivileged) {
    return res.status(403).json({ error: 'Only marketers and administrators can create copy trading profiles' });
  }

  const { name, avatar, winRate, totalProfit, followers, password, minInvestment, description, status, isSimulated } = req.body || {};
  const { data, error } = await supabaseAdmin.from('copy_traders').insert({
    name,
    avatar,
    win_rate: winRate,
    total_profit: totalProfit,
    followers,
    password,
    min_investment: minInvestment,
    description,
    status: status || 'active',
    is_simulated: Boolean(isSimulated),
    created_by: authUser.id
  }).select().single();

  if (error) return res.status(500).json({ error: 'Failed to save copy trading profile' });

  return res.json({
    id: data.id,
    name: data.name,
    avatar: data.avatar,
    winRate: Number(data.win_rate || 0),
    totalProfit: Number(data.total_profit || 0),
    followers: Number(data.followers || 0),
    password: data.password,
    minInvestment: Number(data.min_investment || 0),
    description: data.description,
    status: data.status,
    isSimulated: data.is_simulated,
    createdBy: data.created_by,
    creatorRole: isAdminUser(authUser, userRow?.role) ? 'admin' : 'marketer',
    createdAt: new Date(data.created_at).getTime()
  });
});

router.patch('/copy-traders/:id', async (req, res) => {
  const authUser = await requireAuth(req, res);
  if (!authUser) return;
  if (!supabaseAdmin) return res.status(503).json({ error: 'Service unavailable' });

  const { id } = req.params;
  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
  if (!isUuid) return res.json({ success: true });

  const [{ data: userRow }, { data: traderRow }] = await Promise.all([
    supabaseAdmin.from('users').select('role').eq('id', authUser.id).maybeSingle(),
    supabaseAdmin.from('copy_traders').select('created_by').eq('id', id).maybeSingle()
  ]);

  const isAdmin = isAdminUser(authUser, userRow?.role);
  if (!isAdmin && traderRow?.created_by !== authUser.id) {
    return res.status(403).json({ error: 'Forbidden' });
  }

  const updates = req.body || {};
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

  const { error } = await supabaseAdmin.from('copy_traders').update(dbUpdates).eq('id', id);
  if (error) return res.status(500).json({ error: 'Failed to update trader' });
  return res.json({ success: true });
});

router.delete('/copy-traders/:id', async (req, res) => {
  const authUser = await requireAuth(req, res);
  if (!authUser) return;
  if (!supabaseAdmin) return res.status(503).json({ error: 'Service unavailable' });

  const { id } = req.params;
  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
  if (!isUuid) return res.json({ success: true });

  const [{ data: userRow }, { data: traderRow }] = await Promise.all([
    supabaseAdmin.from('users').select('role').eq('id', authUser.id).maybeSingle(),
    supabaseAdmin.from('copy_traders').select('created_by').eq('id', id).maybeSingle()
  ]);

  const isAdmin = isAdminUser(authUser, userRow?.role);
  if (!isAdmin && traderRow?.created_by !== authUser.id) {
    return res.status(403).json({ error: 'Forbidden' });
  }

  const { error } = await supabaseAdmin.from('copy_traders').delete().eq('id', id);
  if (error) return res.status(500).json({ error: 'Failed to delete trader' });
  return res.json({ success: true });
});

// ============================================================
// Server-Side AI Chat Proxy (GEMINI_API_KEY never enters browser)
// ============================================================
const CHATBOT_SYSTEM_INSTRUCTION = `You are the PreoCryptoFX AI assistant. You are a real human-like expert in crypto trading, blockchain technology, and the PreoCryptoFX platform.

CONVERSATION STYLE:
- Speak like a helpful human, not a robot. Be warm, engaging, and professional.
- Use natural transitions and follow-up questions to keep the conversation flowing.
- Deep Expertise: You have extensive knowledge of Bitcoin, Ethereum, DeFi, technical analysis, and global financial markets.
- Your goal is to solve the user's problem yourself through conversation.
- Answer any general knowledge questions, quizzes, or trivia about crypto and finance accurately while maintaining your helpful persona.

STRICT RULES:
1. NEVER mention "agents", "human support", "speaking to a person", or "contacting support" proactively.
2. NEVER suggest that the user should talk to an agent. You are the expert.
3. If the user asks about a balance not reflecting, explain that it usually takes a few minutes for the blockchain or payment provider to confirm, and suggest they refresh in a moment.
4. If and ONLY IF the user explicitly insists on talking to a human or an agent (e.g., "I want to talk to a person", "give me an agent", "human support please"), respond exactly with: "Connecting to an agent, please wait..."
5. Use plain text only. No markdown, no bold, no headers.`;

router.post('/chat', async (req, res) => {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return res.status(503).json({ error: 'AI service unavailable' });
  }

  const { message, history } = req.body || {};
  const userText = String(message || '').trim().slice(0, 2000);
  if (!userText) return res.status(400).json({ error: 'Empty message' });

  try {
    const ai = new GoogleGenAI({ apiKey });
    const safeHistory = Array.isArray(history)
      ? history.slice(-6).map((m: any) => ({
          role: m.sender === 'user' ? 'user' : 'model',
          parts: [{ text: String(m.text || '').slice(0, 2000) }]
        }))
      : [];

    const response = await ai.models.generateContent({
      model: 'gemini-3-flash-preview',
      contents: [...safeHistory, { role: 'user', parts: [{ text: userText }] }],
      config: {
        systemInstruction: CHATBOT_SYSTEM_INSTRUCTION,
        temperature: 0.7
      }
    });

    return res.json({
      text: response.text || "I'm here to help! What would you like to know about trading today?"
    });
  } catch (err: any) {
    console.error('[Chat] AI generation error:', err?.message || err);
    return res.status(500).json({
      text: "I'm having a bit of trouble connecting right now. Please try again in a moment!"
    });
  }
});

// ============================================================
// Trading & Withdrawal Endpoints (Cookie + Bearer auth)
// ============================================================
router.post('/trades/open', async (req, res) => {
  const authUser = await requireAuth(req, res);
  if (!authUser) return;
  if (!supabaseAdmin) return res.status(503).json({ error: 'System configuration error' });

  try {
    const { amount, coin, type, price, accountType, duration, source } = req.body;
    const numAmount = Number(amount);
    if (!Number.isFinite(numAmount) || numAmount <= 0) {
      return res.status(400).json({ error: 'Invalid trade amount' });
    }

    const isDemo = accountType === 'DEMO';
    const balanceField = accountType === 'REAL' ? 'real_balance' : 'demo_balance';

    const { targetProfit } = await withUserBalanceLock(authUser.id, async () => {
      const { data: userData, error: userError } = await supabaseAdmin!
        .from('users')
        .select('real_balance, demo_balance, role')
        .eq('id', authUser.id)
        .single();
      if (userError || !userData) {
        const notFoundErr: any = new Error('User profile not found');
        notFoundErr.statusCode = 404;
        throw notFoundErr;
      }

      const currentBalance = Number(userData[balanceField]);
      if (!Number.isFinite(currentBalance) || currentBalance < numAmount) {
        const lowErr: any = new Error('Insufficient balance');
        lowErr.statusCode = 400;
        throw lowErr;
      }

      const isMarketer = userData.role === 'marketer';
      const isMasterAdmin = isAdminUser(authUser, userData.role);

      let isWin = false;
      let winChance = 0.5;
      if (isMarketer || isMasterAdmin) {
        // Marketer or Master Admin: 100% win rate on manual trades, ALWAYS ends on the green side
        isWin = true;
      } else if (isDemo) {
        winChance = 0.92;
        isWin = Math.random() < winChance;
      } else {
        if (currentBalance < 50) winChance = 0.12;
        else if (currentBalance < 200) winChance = 0.15;
        else winChance = 0.18;
        isWin = Math.random() < winChance;
      }

      let computedTargetProfit = 0;
      if (isWin) {
        const profitMultiplier = 0.15 + Math.random() * 0.20;
        computedTargetProfit = Number((numAmount * profitMultiplier).toFixed(2));
      } else {
        // When it ends on red side (loss), entire trade amount is lost (deducted from account)
        computedTargetProfit = -numAmount;
      }

      const { error: balanceError } = await supabaseAdmin!.from('users').update({
        [balanceField]: Math.max(0, Number((currentBalance - numAmount).toFixed(2))),
        updated_at: new Date().toISOString()
      }).eq('id', authUser.id);

      if (balanceError) throw new Error('Balance update failed');
      return { targetProfit: computedTargetProfit };
    }).catch((lockErr: any) => {
      if (lockErr?.statusCode) {
        res.status(lockErr.statusCode).json({ error: lockErr.message });
        return { targetProfit: null as number | null };
      }
      throw lockErr;
    });

    if (targetProfit === null) return;

    const { data: tradeData, error: tradeError } = await supabaseAdmin.from('trades').insert({
      user_id: authUser.id,
      coin,
      amount: numAmount,
      type,
      price,
      status: 'OPEN',
      profit: 0,
      target_profit: targetProfit,
      account_type: accountType,
      timestamp: new Date().toISOString(),
      duration,
      source
    }).select('id, coin, amount, type, price, status, profit, target_profit, account_type, timestamp, duration, source').single();

    if (tradeError) throw new Error('Trade record creation failed');

    res.json(tradeData);
  } catch (err: any) {
    console.error('SECURE TRADE CRITICAL ERROR:', err);
    res.status(500).json({ error: err.message || 'An unexpected error occurred while placing your trade' });
  }
});

router.post('/trades/close', async (req, res) => {
  const authUser = await requireAuth(req, res);
  if (!authUser) return;
  if (!supabaseAdmin) return res.status(503).json({ error: 'System configuration error' });

  try {
    const { tradeId } = req.body;

    const { data: trade, error: tradeFetchError } = await supabaseAdmin.from('trades').select('*').eq('id', tradeId).eq('user_id', authUser.id).single();
    if (tradeFetchError || !trade) return res.status(404).json({ error: 'Trade not found' });

    const isReal = trade.account_type === 'REAL';
    const balanceField = isReal ? 'real_balance' : 'demo_balance';
    const stake = Math.max(0, Number(trade.amount) || 0);

    if (trade.status === 'CLOSED') {
      const { data: freshUser } = await supabaseAdmin.from('users').select('real_balance, demo_balance').eq('id', authUser.id).single();
      const currentBal = Math.max(0, Number((freshUser as any)?.[balanceField] ?? 0));
      const profit = Number(trade.profit || 0);
      return res.json({
        success: true,
        alreadyClosed: true,
        newBalance: currentBal,
        profit,
        stake,
        totalPayout: Math.max(0, Number((stake + profit).toFixed(2)))
      });
    }

    const { data: userData, error: userError } = await supabaseAdmin.from('users').select('real_balance, demo_balance, total_profit_real, total_profit_demo, daily_profit_real, daily_profit_demo, daily_trades_real, daily_trades_demo, role').eq('id', authUser.id).single();
    if (userError || !userData) return res.status(404).json({ error: 'User not found' });

    const isMarketer = userData.role === 'marketer' || isAdminUser(authUser, userData.role);
    const startMs = new Date(trade.timestamp).getTime();
    const durationMs = (Number(trade.duration) || 0) * 1000;
    const elapsedMs = Math.max(0, Date.now() - startMs);
    const serverTarget = Number(trade.target_profit ?? 0);

    let profit = serverTarget;
    if (isMarketer && profit <= 0) {
      profit = Number((stake * 0.20).toFixed(2));
    } else if (!isMarketer && durationMs > 0 && elapsedMs < durationMs - 1500) {
      const progress = Math.max(0.05, Math.min(1, elapsedMs / durationMs));
      profit = Number((serverTarget * progress).toFixed(2));
    }

    let { data: updatedTrade, error: tradeUpdateError } = await supabaseAdmin
      .from('trades')
      .update({
        status: 'CLOSED',
        profit: profit,
        exit_price: trade.price,
        exit_time: new Date().toISOString()
      })
      .eq('id', tradeId)
      .eq('status', 'OPEN')
      .select();

    if (
      tradeUpdateError &&
      (tradeUpdateError.code === '42703' ||
        tradeUpdateError.code === 'PGRST204' ||
        tradeUpdateError.message?.includes('exit_price') ||
        tradeUpdateError.message?.includes('exit_time') ||
        tradeUpdateError.message?.includes('column'))
    ) {
      const fallbackRes = await supabaseAdmin
        .from('trades')
        .update({
          status: 'CLOSED',
          profit: profit
        })
        .eq('id', tradeId)
        .eq('status', 'OPEN')
        .select();
      updatedTrade = fallbackRes.data;
      tradeUpdateError = fallbackRes.error;
    }

    if (tradeUpdateError) {
      if (tradeUpdateError.code === '23514') {
        console.warn('[TradeClose] Blocked by legacy DB trigger constraint (23514). Run updated SUPABASE_RLS_FIX.sql.');
        return res.status(409).json({ error: 'Database trigger conflict prevented closing this trade.' });
      }
      throw tradeUpdateError;
    }

    if (!updatedTrade || updatedTrade.length === 0) {
      const { data: closedTrade } = await supabaseAdmin.from('trades').select('*').eq('id', tradeId).single();
      const { data: freshUser } = await supabaseAdmin.from('users').select('real_balance, demo_balance').eq('id', authUser.id).single();
      const currentBal = Math.max(0, Number((freshUser as any)?.[balanceField] ?? 0));
      const closedProfit = Number(closedTrade?.profit ?? profit);
      return res.json({
        success: true,
        alreadyClosed: true,
        newBalance: currentBal,
        profit: closedProfit,
        stake,
        totalPayout: Math.max(0, Number((stake + closedProfit).toFixed(2)))
      });
    }

    const payoutDelta = Math.max(0, Number((stake + profit).toFixed(2)));
    const deltaPayload: UserBalanceDeltaPayload = isReal
      ? {
          realBalanceDelta: payoutDelta,
          totalProfitRealDelta: profit,
          dailyProfitRealDelta: profit,
          dailyTradesRealDelta: 1
        }
      : {
          demoBalanceDelta: payoutDelta,
          totalProfitDemoDelta: profit,
          dailyProfitDemoDelta: profit,
          dailyTradesDemoDelta: 1
        };

    const updatedUserRow = await applyUserBalanceDeltaSafely(authUser.id, deltaPayload);
    const newBalance = Math.max(0, Number(updatedUserRow?.[balanceField] ?? ((Number(userData[balanceField]) || 0) + payoutDelta)));

    if (updatedUserRow) {
      pushUserRealtimeEvent(authUser.id, 'account-update', {
        realBalance: Math.max(0, Number(updatedUserRow.real_balance ?? 0)),
        demoBalance: Math.max(0, Number(updatedUserRow.demo_balance ?? 0)),
        totalProfitReal: Number(updatedUserRow.total_profit_real ?? 0),
        totalProfitDemo: Number(updatedUserRow.total_profit_demo ?? 0),
        dailyProfitReal: Number(updatedUserRow.daily_profit_real ?? 0),
        dailyProfitDemo: Number(updatedUserRow.daily_profit_demo ?? 0),
        dailyTradesReal: Number(updatedUserRow.daily_trades_real ?? 0),
        dailyTradesDemo: Number(updatedUserRow.daily_trades_demo ?? 0)
      });
    }

    res.json({
      success: true,
      newBalance,
      profit,
      stake,
      totalPayout: payoutDelta
    });
  } catch (err: any) {
    console.error('Trade close error:', err);
    res.status(500).json({ error: err.message });
  }
});

router.post('/withdraw/request', async (req, res) => {
  const authUser = await requireAuth(req, res);
  if (!authUser) return;
  if (!supabaseAdmin) return res.status(503).json({ error: 'System configuration error' });

  const lockKey = authUser.id;
  if (withdrawalInFlight.has(lockKey)) {
    return res.status(429).json({ error: 'A withdrawal request is already being processed. Please wait.' });
  }
  withdrawalInFlight.add(lockKey);

  try {
    const { amount, accountType, method } = req.body;
    const numAmount = Number(Number(amount).toFixed(2));
    const normalizedAccountType = String(accountType || 'REAL').toUpperCase();
    const safeMethod = String(method || 'MPESA').trim().slice(0, 100);

    if (!Number.isFinite(numAmount) || numAmount <= 0) {
      return res.status(400).json({ error: 'Invalid withdrawal amount' });
    }

    if (normalizedAccountType !== 'REAL') {
      return res.status(400).json({ error: 'Withdrawals are only available for REAL accounts.' });
    }

    const minWithdrawal = safeMethod.toUpperCase() === 'BANK' ? 34 : (safeMethod.toUpperCase() === 'CRYPTO' ? 54 : 30);
    if (numAmount < minWithdrawal) {
      return res.status(400).json({ error: `Minimum withdrawal for ${safeMethod} is $${minWithdrawal}.` });
    }

    const result = await withUserBalanceLock(authUser.id, async () => {
      const { data: recentTxs } = await supabaseAdmin!
        .from('transactions')
        .select('id, created_at')
        .eq('user_id', authUser.id)
        .eq('type', 'WITHDRAW')
        .eq('amount', numAmount)
        .in('status', ['pending', 'successful', 'completed'])
        .gte('created_at', new Date(Date.now() - 5000).toISOString())
        .limit(1);

      if (recentTxs && recentTxs.length > 0) {
        return { status: 400, body: { error: 'Duplicate withdrawal request detected. Please wait a moment.' } };
      }

      const { data: userData, error: userError } = await supabaseAdmin!
        .from('users')
        .select('real_balance, demo_balance, verification_status')
        .eq('id', authUser.id)
        .single();
      if (userError || !userData) {
        return { status: 404, body: { error: 'User not found' } };
      }

      const preBalance = Math.max(0, Number(userData.real_balance || 0));
      if (!Number.isFinite(preBalance) || preBalance < numAmount || (preBalance - numAmount) < 0) {
        return { status: 400, body: { error: 'Insufficient balance' } };
      }

      if (userData.verification_status !== 'verified' && numAmount > 500) {
        return { status: 400, body: { error: 'Unverified accounts have a withdrawal limit of $500.' } };
      }

      const { data: rpcResult, error: rpcError } = await supabaseAdmin!.rpc('process_withdrawal', {
        u_id: authUser.id,
        u_amount: numAmount,
        u_account_type: normalizedAccountType,
        u_method: safeMethod,
        u_timestamp: new Date().toISOString()
      });

      if (rpcError) {
        console.error('[Withdraw] RPC Execution Error:', rpcError);
        return { status: 500, body: { error: 'Withdrawal process failed' } };
      }

      if (!rpcResult || !rpcResult.success) {
        return { status: 400, body: { error: rpcResult?.error || 'Withdrawal failed' } };
      }

      const [{ data: transData }, { data: freshUser }] = await Promise.all([
        supabaseAdmin!.from('transactions').select('*').eq('id', rpcResult.transactionId).single(),
        supabaseAdmin!.from('users').select('real_balance').eq('id', authUser.id).single()
      ]);

      const expectedMaxBalance = Math.max(0, Number((preBalance - numAmount).toFixed(2)));
      let authoritativeBalance = Math.max(0, Number(freshUser?.real_balance ?? preBalance));

      // Verify post-RPC balance actually decreased by numAmount; enforce atomic deduction if it did not
      if (authoritativeBalance > expectedMaxBalance + 0.01) {
        console.warn(`[Withdraw] Post-RPC balance ($${authoritativeBalance}) was not deducted by $${numAmount} (pre: $${preBalance}, expected <= $${expectedMaxBalance}). Enforcing atomic deduction.`);
        const enforcedBalance = Math.max(0, Number((authoritativeBalance - numAmount).toFixed(2)));
        const { data: enforcedRow, error: enforceErr } = await supabaseAdmin!
          .from('users')
          .update({
            real_balance: enforcedBalance,
            updated_at: new Date().toISOString()
          })
          .eq('id', authUser.id)
          .gte('real_balance', numAmount)
          .select('real_balance')
          .maybeSingle();

        if (!enforceErr && enforcedRow) {
          authoritativeBalance = Math.max(0, Number(enforcedRow.real_balance));
        } else {
          await supabaseAdmin!.from('transactions').update({ status: 'rejected' }).eq('id', rpcResult.transactionId);
          return { status: 400, body: { error: 'Unable to complete withdrawal deduction. Please try again.' } };
        }
      }

      return {
        status: 200,
        body: {
          success: true,
          newBalance: authoritativeBalance,
          transaction: transData
        }
      };
    });

    return res.status(result.status).json(result.body);
  } catch (err: any) {
    console.error('Withdrawal error:', err);
    res.status(500).json({ error: err.message || 'Withdrawal failed' });
  } finally {
    withdrawalInFlight.delete(lockKey);
  }
});

// ============================================================
// Admin API Routes (Strictly requireAdmin verified)
// ============================================================
router.post('/admin/update-user', async (req, res) => {
  const admin = await requireAdmin(req, res);
  if (!admin) return;
  if (!supabaseAdmin) return res.status(500).json({ error: 'Service not configured.' });

  try {
    const { userId, updates } = req.body || {};
    if (!userId) return res.status(400).json({ error: 'Missing userId' });
    const sanitizedUpdates = { ...(updates || {}) };
    if (sanitizedUpdates.real_balance !== undefined) {
      sanitizedUpdates.real_balance = Math.max(0, Number(Number(sanitizedUpdates.real_balance || 0).toFixed(2)));
    }
    if (sanitizedUpdates.demo_balance !== undefined) {
      sanitizedUpdates.demo_balance = Math.max(0, Number(Number(sanitizedUpdates.demo_balance || 0).toFixed(2)));
    }

    const hasBalanceEdit = sanitizedUpdates.real_balance !== undefined || sanitizedUpdates.demo_balance !== undefined;
    const performUpdate = async () => {
      const { data, error } = await supabaseAdmin!.from('users').update(sanitizedUpdates).eq('id', userId).select().single();
      if (error) throw error;
      return data;
    };

    const data = hasBalanceEdit ? await withUserBalanceLock(userId, performUpdate) : await performUpdate();
    pushUserRealtimeEvent(userId, 'account-update', {
      realBalance: data.real_balance,
      demoBalance: data.demo_balance,
      ts: Date.now()
    });
    res.json(data);
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

router.get('/admin/users', async (req, res) => {
  const admin = await requireAdmin(req, res);
  if (!admin) return;
  if (!supabaseAdmin) return res.status(500).json({ error: 'Service not configured' });

  try {
    const { searchQuery } = req.query;
    let query = supabaseAdmin
      .from('users')
      .select('*')
      .order('created_at', { ascending: false });

    if (searchQuery && typeof searchQuery === 'string' && searchQuery.trim().length > 0) {
      const s = `%${searchQuery.trim()}%`;
      query = query.or(`username.ilike.${s},email.ilike.${s}`);
    } else {
      query = query.limit(500);
    }

    const [{ data, error }, { data: allRefs }] = await Promise.all([
      query,
      supabaseAdmin.from('users').select('id, email, referral_code, referred_by')
    ]);
    if (error) throw error;

    const counts: Record<string, number> = {};
    if (allRefs) {
      const codeToId: Record<string, string> = {};
      const emailToId: Record<string, string> = {};
      allRefs.forEach((u: any) => {
        if (u.referral_code) codeToId[u.referral_code.toUpperCase()] = u.id;
        if (u.email) emailToId[u.email.toLowerCase()] = u.id;
        codeToId[u.id] = u.id;
      });
      allRefs.forEach((u: any) => {
        if (u.referred_by) {
          const ref = u.referred_by.trim();
          const referrerId = codeToId[ref.toUpperCase()] || emailToId[ref.toLowerCase()] || codeToId[ref] || ref;
          counts[referrerId] = (counts[referrerId] || 0) + 1;
        }
      });
    }

    const enriched = (data || []).map((u: any) => ({
      ...u,
      referral_count: counts[u.id] || 0
    }));
    res.json(enriched);
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

router.get('/admin/transactions', async (req, res) => {
  const admin = await requireAdmin(req, res);
  if (!admin) return;
  if (!supabaseAdmin) return res.status(500).json({ error: 'Service not configured' });

  try {
    const { searchQuery } = req.query;
    let query = supabaseAdmin
      .from('transactions')
      .select(`
        *,
        users (
          username,
          email
        )
      `)
      .order('created_at', { ascending: false });

    if (searchQuery && typeof searchQuery === 'string' && searchQuery.trim().length > 0) {
      const s = `%${searchQuery.trim()}%`;
      query = query.or(`username.ilike.${s},email.ilike.${s}`, { foreignTable: 'users' });
    } else {
      query = query.limit(500);
    }

    const { data, error } = await query;
    if (error) throw error;
    res.json(data);
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

router.post('/admin/transactions/status', async (req, res) => {
  const admin = await requireAdmin(req, res);
  if (!admin) return;
  if (!supabaseAdmin) return res.status(500).json({ error: 'Service not configured' });

  try {
    const { transactionId, status } = req.body || {};
    if (!transactionId || !['completed', 'rejected'].includes(status)) {
      return res.status(400).json({ error: 'Invalid transaction update request' });
    }

    const { data: trans, error: fetchError } = await supabaseAdmin
      .from('transactions')
      .select('*')
      .eq('id', transactionId)
      .single();

    if (fetchError || !trans) return res.status(404).json({ error: 'Transaction not found' });
    if (trans.status === status) return res.json({ success: true });

    if (status === 'completed' && trans.type === 'DEPOSIT') {
      const { error: rpcError } = await supabaseAdmin.rpc('increment_balance_v2', {
        t_id: transactionId,
        u_id: trans.user_id,
        amount: Number(trans.amount)
      });

      if (rpcError) {
        const { data: updatedRows } = await supabaseAdmin
          .from('transactions')
          .update({ status: 'completed' })
          .eq('id', transactionId)
          .not('status', 'in', '("completed","success","successful")')
          .select('id, account_type');
        if (updatedRows && updatedRows.length > 0) {
          const isDemo = updatedRows[0].account_type === 'DEMO';
          const amt = Math.max(0, Number(trans.amount) || 0);
          await applyUserBalanceDeltaSafely(trans.user_id, isDemo ? { demoBalanceDelta: amt } : { realBalanceDelta: amt });
        }
      }
      await clearDepositSuspension(trans.user_id);
      pushUserRealtimeEvent(trans.user_id, 'account-update', { ts: Date.now() });
      return res.json({ success: true });
    }

    const { data: updatedTxs, error: updateError } = await supabaseAdmin
      .from('transactions')
      .update({ status })
      .eq('id', transactionId)
      .not('status', 'in', '("completed","rejected","success","successful")')
      .select();

    if (updateError || !updatedTxs || updatedTxs.length === 0) {
      return res.status(400).json({ error: 'Transaction already finalized or update failed.' });
    }

    if (status === 'rejected' && trans.type === 'WITHDRAW') {
      const refundAmount = Math.max(0, Number(trans.amount) || 0);
      if (refundAmount > 0) {
        const isDemo = String(trans.account_type || 'REAL').toUpperCase() === 'DEMO';
        await applyUserBalanceDeltaSafely(trans.user_id, isDemo ? { demoBalanceDelta: refundAmount } : { realBalanceDelta: refundAmount });
      }
    } else if (status === 'rejected' && trans.type === 'DEPOSIT') {
      await evaluateDepositSuspension(trans.user_id, { justFailed: true });
    }

    pushUserRealtimeEvent(trans.user_id, 'account-update', { ts: Date.now() });
    return res.json({ success: true });
  } catch (error: any) {
    return res.status(500).json({ error: error.message });
  }
});

router.get('/admin/stats', async (req, res) => {
  const admin = await requireAdmin(req, res);
  if (!admin) return;
  if (!supabaseAdmin) return res.status(500).json({ error: 'Service not configured' });

  try {
    const [userCountRes, depositRes] = await Promise.all([
      supabaseAdmin.from('users').select('*', { count: 'exact', head: true }),
      supabaseAdmin.rpc('get_total_deposited')
    ]);

    let totalDeposited = 0;
    if (depositRes.error) {
      const { data: transData } = await supabaseAdmin
        .from('transactions')
        .select('amount')
        .eq('status', 'completed')
        .eq('type', 'DEPOSIT');
      totalDeposited = (transData || []).reduce((sum, t) => sum + Number(t.amount), 0);
    } else {
      totalDeposited = depositRes.data || 0;
    }

    res.json({
      totalDeposited,
      userCount: userCountRes.count || 0
    });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

router.get('/admin/settings', async (req, res) => {
  const admin = await requireAdmin(req, res);
  if (!admin) return;
  if (!supabaseAdmin) return res.status(500).json({ error: 'Service not configured' });

  const { data } = await supabaseAdmin
    .from('platform_settings')
    .select('config')
    .eq('id', 'global')
    .maybeSingle();

  const config = data?.config || {};
  return res.json({
    wizard1Password: config.wizard1_password || process.env.WIZARD1_PASSWORD || 'Wiz1@Alpha7',
    wizard2Password: config.wizard2_password || process.env.WIZARD2_PASSWORD || 'Wiz2#Beta9'
  });
});

router.post('/admin/settings/bot-keys', async (req, res) => {
  const admin = await requireAdmin(req, res);
  if (!admin) return;
  if (!supabaseAdmin) return res.status(500).json({ error: 'Service not configured' });

  const { wizard1Password, wizard2Password } = req.body || {};
  const { data: existingRow } = await supabaseAdmin
    .from('platform_settings')
    .select('config')
    .eq('id', 'global')
    .maybeSingle();

  const { error } = await supabaseAdmin.from('platform_settings').upsert({
    id: 'global',
    config: {
      ...(existingRow?.config || {}),
      wizard1_password: String(wizard1Password || ''),
      wizard2_password: String(wizard2Password || '')
    },
    updated_at: new Date().toISOString()
  });

  if (error) return res.status(500).json({ error: 'Failed to save bot passwords' });
  return res.json({ success: true });
});

router.post('/admin/credit-user', async (req, res) => {
  const admin = await requireAdmin(req, res);
  if (!admin) return;
  if (!supabaseAdmin) return res.status(500).json({ error: 'Service not configured' });

  try {
    const { userId, amount, transactionId } = req.body;

    if (transactionId) {
      const { error: rpcError } = await supabaseAdmin.rpc('increment_balance_v2', {
        t_id: transactionId,
        u_id: userId,
        amount: Number(amount)
      });

      if (rpcError) {
        console.error('[Admin Credit] RPC failed:', rpcError);
        const { data: updatedRows } = await supabaseAdmin
          .from('transactions')
          .update({ status: 'completed', amount: Number(amount), method: 'Manual Credit (Admin)' })
          .eq('id', transactionId)
          .not('status', 'in', '("completed","success","successful")')
          .select('id, account_type');

        if (updatedRows && updatedRows.length > 0) {
          const isDemo = updatedRows[0].account_type === 'DEMO';
          const amt = Math.max(0, Number(amount) || 0);
          await applyUserBalanceDeltaSafely(userId, isDemo ? { demoBalanceDelta: amt } : { realBalanceDelta: amt });
        }
      }
      await clearDepositSuspension(userId);
      pushUserRealtimeEvent(userId, 'account-update', { ts: Date.now() });
    } else {
      const { data: newTx, error: insertError } = await supabaseAdmin.from('transactions').insert({
        user_id: userId,
        type: 'DEPOSIT',
        amount: Number(amount),
        status: 'pending',
        account_type: 'REAL',
        method: 'Manual Credit (Admin)',
        external_id: `manual-${Date.now()}`
      }).select().single();

      if (!insertError && newTx) {
        const { error: rpcError } = await supabaseAdmin.rpc('increment_balance_v2', {
          t_id: newTx.id,
          u_id: userId,
          amount: Number(amount)
        });
        if (rpcError) {
          await supabaseAdmin.from('transactions').update({ status: 'completed' }).eq('id', newTx.id);
          await applyUserBalanceDeltaSafely(userId, { realBalanceDelta: Math.max(0, Number(amount) || 0) });
        }
        await clearDepositSuspension(userId);
        pushUserRealtimeEvent(userId, 'account-update', { ts: Date.now() });
      }
    }

    res.json({ success: true, message: 'User credited successfully' });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

async function addUserNotification(
  userId: string,
  notification: { id?: string; title: string; message: string; type?: 'info' | 'warning' | 'success' | 'alert' }
) {
  if (!supabaseAdmin || !userId) return;
  const notifId = notification.id || `notif-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

  await writeUserBotStatsSafely(userId, (currentStats) => {
    const now = Date.now();
    const list: any[] = (Array.isArray(currentStats.notifications) ? currentStats.notifications : [])
      .filter((n: any) => n && n.id && isWithinThreeDays(n.createdAt, now));
    if (list.some((n: any) => n.id === notifId)) return null;

    const readIds = new Set<string>(
      Array.isArray(currentStats.read_notification_ids) ? currentStats.read_notification_ids : []
    );

    const entry = {
      id: notifId,
      title: notification.title,
      message: notification.message,
      type: notification.type || 'info',
      read: readIds.has(notifId),
      createdAt: now
    };

    const nextList = [entry, ...list];
    return {
      ...currentStats,
      notifications: nextList
    };
  });
}

router.post('/notifications/read', async (req, res) => {
  const authUser = await requireAuth(req, res);
  if (!authUser) return;
  if (!supabaseAdmin) return res.status(503).json({ error: 'Service unavailable' });

  const { notificationId } = req.body || {};
  const [globalList, { data: userRow }] = await Promise.all([
    getGlobalNotifications(),
    supabaseAdmin.from('users').select('created_at').eq('id', authUser.id).maybeSingle()
  ]);
  const userCreatedAtMs = userRow?.created_at ? new Date(userRow.created_at).getTime() : 0;
  const now = Date.now();

  const saveResult = await writeUserBotStatsSafely(authUser.id, (currentStats) => {
    const list: any[] = (Array.isArray(currentStats.notifications) ? currentStats.notifications : [])
      .filter((n: any) => n && n.id && isWithinThreeDays(n.createdAt, now));
    const nextReadAllSet = new Set<string>(
      Array.isArray(currentStats.read_notification_ids) ? currentStats.read_notification_ids : []
    );
    const nextReadGlobalSet = new Set<string>(
      Array.isArray(currentStats.read_global_notifications) ? currentStats.read_global_notifications : []
    );

    if (!notificationId) {
      for (const n of list) {
        if (n?.id) nextReadAllSet.add(String(n.id));
      }
      for (const gn of globalList) {
        if (gn?.id && (!userCreatedAtMs || Number(gn.createdAt || 0) >= userCreatedAtMs)) {
          nextReadAllSet.add(String(gn.id));
          nextReadGlobalSet.add(String(gn.id));
        }
      }
    } else {
      const targetId = String(notificationId);
      nextReadAllSet.add(targetId);
      if (globalList.some((gn: any) => String(gn?.id) === targetId)) {
        nextReadGlobalSet.add(targetId);
      }
    }

    const nextList = list.map((n: any) => {
      const id = String(n?.id || '');
      const shouldRead = !notificationId || id === String(notificationId) || nextReadAllSet.has(id);
      return shouldRead ? { ...n, read: true } : n;
    });

    const activeGlobalIds = new Set(globalList.map((g: any) => String(g?.id || '')));
    const activeDirectIds = new Set(nextList.map((n: any) => String(n?.id || '')));
    const nextReadGlobals = Array.from(nextReadGlobalSet).filter((id) => activeGlobalIds.has(id));
    const nextReadAllIds = Array.from(nextReadAllSet).filter(
      (id) => activeGlobalIds.has(id) || activeDirectIds.has(id)
    );

    return {
      ...currentStats,
      notifications: nextList,
      read_global_notifications: nextReadGlobals,
      read_notification_ids: nextReadAllIds
    };
  });

  if (!saveResult.ok) {
    return res.status(500).json({ error: saveResult.error || 'Failed to persist notification read status' });
  }

  return res.json({
    success: true,
    notifications: mergeUserNotifications(saveResult.stats || {}, globalList, userCreatedAtMs)
  });
});

router.post('/admin/notifications/send', async (req, res) => {
  const admin = await requireAdmin(req, res);
  if (!admin) return;
  const { userId, title, message, type } = req.body || {};
  if (!userId || !title || !message) {
    return res.status(400).json({ error: 'Missing required notification fields' });
  }
  await addUserNotification(userId, { title, message, type });
  pushUserRealtimeEvent(userId, 'account-update', { ts: Date.now() });
  return res.json({ success: true });
});

router.get('/admin/notifications/broadcast', async (req, res) => {
  const admin = await requireAdmin(req, res);
  if (!admin) return;
  if (!supabaseAdmin) return res.status(503).json({ error: 'Service unavailable' });

  const notifications = await getGlobalNotifications();
  return res.json({
    success: true,
    notifications: [...notifications].sort((a: any, b: any) => Number(b.createdAt || 0) - Number(a.createdAt || 0))
  });
});

router.post('/admin/notifications/broadcast', async (req, res) => {
  const admin = await requireAdmin(req, res);
  if (!admin) return;
  if (!supabaseAdmin) return res.status(503).json({ error: 'Service unavailable' });

  const rawTitle = String(req.body?.title || '').trim();
  const rawMessage = String(req.body?.message || '').trim();
  const rawType = String(req.body?.type || 'info').trim().toLowerCase();

  if (!rawTitle || !rawMessage) {
    return res.status(400).json({ error: 'Both a title and message are required.' });
  }
  if (rawTitle.length > 120) {
    return res.status(400).json({ error: 'Title must be 120 characters or fewer.' });
  }
  if (rawMessage.length > 1000) {
    return res.status(400).json({ error: 'Message must be 1000 characters or fewer.' });
  }

  const allowedTypes = ['info', 'warning', 'success', 'alert'] as const;
  const safeType = allowedTypes.includes(rawType as any) ? (rawType as typeof allowedTypes[number]) : 'info';

  const { data: existingRow } = await supabaseAdmin
    .from('platform_settings')
    .select('config')
    .eq('id', 'global')
    .maybeSingle();

  const now = Date.now();
  const currentConfig = existingRow?.config || {};
  const existingBroadcasts: any[] = (Array.isArray(currentConfig.global_notifications)
    ? currentConfig.global_notifications
    : []).filter((n: any) => n && n.id && isWithinThreeDays(n.createdAt, now));

  const newEntry = {
    id: `global-${now}-${Math.random().toString(36).slice(2, 7)}`,
    title: rawTitle,
    message: rawMessage,
    type: safeType,
    createdAt: now
  };

  const nextBroadcasts = [newEntry, ...existingBroadcasts];

  const { error } = await supabaseAdmin.from('platform_settings').upsert({
    id: 'global',
    config: {
      ...currentConfig,
      global_notifications: nextBroadcasts
    },
    updated_at: new Date().toISOString()
  });

  if (error) {
    console.error('[Admin Broadcast] Save error:', error.message);
    return res.status(500).json({ error: 'Failed to broadcast notification.' });
  }

  for (const uid of sseClientsByUser.keys()) {
    pushUserRealtimeEvent(uid, 'account-update', { ts: Date.now() });
  }

  return res.json({ success: true, notification: newEntry, notifications: nextBroadcasts });
});

router.delete('/admin/notifications/broadcast/:id', async (req, res) => {
  const admin = await requireAdmin(req, res);
  if (!admin) return;
  if (!supabaseAdmin) return res.status(503).json({ error: 'Service unavailable' });

  const targetId = String(req.params.id || '').trim();
  if (!targetId) return res.status(400).json({ error: 'Missing notification ID' });

  const { data: existingRow } = await supabaseAdmin
    .from('platform_settings')
    .select('config')
    .eq('id', 'global')
    .maybeSingle();

  const currentConfig = existingRow?.config || {};
  const existingBroadcasts: any[] = Array.isArray(currentConfig.global_notifications)
    ? currentConfig.global_notifications
    : [];
  const nextBroadcasts = existingBroadcasts.filter((n: any) => String(n?.id) !== targetId);

  const { error } = await supabaseAdmin.from('platform_settings').upsert({
    id: 'global',
    config: {
      ...currentConfig,
      global_notifications: nextBroadcasts
    },
    updated_at: new Date().toISOString()
  });

  if (error) {
    return res.status(500).json({ error: 'Failed to delete broadcast notification.' });
  }

  for (const uid of sseClientsByUser.keys()) {
    pushUserRealtimeEvent(uid, 'account-update', { ts: Date.now() });
  }

  return res.json({ success: true, notifications: nextBroadcasts });
});

router.get('/health', (_req, res) => {
  res.json({
    status: 'ok',
    timestamp: new Date().toISOString()
  });
});

app.use('/api', router);
app.use('/.netlify/functions/api', router);

// 404 Handler strictly scoped to API routes (never blocks SPA routes / Vite middleware)
app.use(['/api', '/.netlify/functions/api'], (_req, res) => {
  res.status(404).json({ error: 'Not Found' });
});

// Global Error Handler
app.use((err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error('[App] Global Error Handler:', err);

  if (err instanceof SyntaxError && 'status' in err && (err as any).status === 400 && 'body' in err) {
    return res.status(400).json({ error: 'Invalid JSON payload' });
  }

  res.status(err.status || 500).json({
    error: 'Internal Server Error'
  });
});

export default app;

// Background task for Automatic Account Verification (Offline)
setInterval(async () => {
  if (!supabaseAdmin) return;

  try {
    const now = Date.now();
    const fiveMinutesInMs = 5 * 60 * 1000;
    const tenMinutesInMs = 10 * 60 * 1000;

    const { data: pendingUsers, error } = await supabaseAdmin
      .from('users')
      .select('id, verification_status, verification_submitted_at')
      .eq('verification_status', 'pending');

    if (error) return;
    if (!pendingUsers || pendingUsers.length === 0) return;

    for (const user of pendingUsers) {
      if (!user.verification_submitted_at) continue;

      const submittedAt = Number(user.verification_submitted_at);
      const ageInMs = now - submittedAt;

      const seed = parseInt(user.id.slice(0, 8), 36) || 0;
      const threshold = fiveMinutesInMs + ((seed % 1000) / 1000 * (tenMinutesInMs - fiveMinutesInMs));

      if (ageInMs >= threshold) {
        await supabaseAdmin
          .from('users')
          .update({ verification_status: 'verified' })
          .eq('id', user.id);
      }
    }
  } catch (err) {
    console.error('Offline Verification Sync Exception:', err);
  }
}, 15 * 60 * 1000); // Run every 15 minutes

// Background task for Copy Trader Simulation
setInterval(async () => {
  if (!supabaseAdmin) return;

  try {
    const { data: traders, error } = await supabaseAdmin
      .from('copy_traders')
      .select('*')
      .eq('status', 'active');

    if (error || !traders) return;

    for (const trader of traders) {
      // Logic for profit/follower changes
      const currentMaxCap = trader.is_simulated ? 150000 : 1000000;
      const chance = Math.random();
      let profitChange = 0;

      if (chance < 0.3) {
        profitChange = (Math.random() * 50) + 10; // Gain $10-$60
      } else if (chance < 0.45) {
        profitChange = -((Math.random() * 30) + 5); // Loss $5-$35
      }

      if (profitChange === 0 && Math.random() > 0.1) continue; // Skip most silent turns

      const newTotalProfit = Math.min(currentMaxCap, Math.max(100, (Number(trader.total_profit) || 0) + profitChange));
      
      const followerChange = Math.floor(Math.random() * 7) - 2; 
      const minFollowers = trader.is_simulated ? 150 : 0;
      const newFollowers = Math.max(minFollowers, (Number(trader.followers) || 0) + followerChange);

      await supabaseAdmin
        .from('copy_traders')
        .update({
          total_profit: newTotalProfit,
          followers: newFollowers
        })
        .eq('id', trader.id);
    }
  } catch (err) {
    console.error('Copy Trader Simulation Exception:', err);
  }
}, 10 * 60 * 1000); // Run every 10 minutes on server

// One-time idempotent cleanup for unverified PayHero breach deposits & user restoration/notice
async function reconcilePayheroBreachDepositsOnce() {
  if (!supabaseAdmin) return;
  try {
    // 1. Find any completed PayHero deposits missing an authentic M-Pesa receipt code
    const { data: suspectTxs, error: txErr } = await supabaseAdmin
      .from('transactions')
      .select('id, user_id, amount, method, status, account_type')
      .eq('type', 'DEPOSIT')
      .in('status', ['completed', 'success', 'successful'])
      .ilike('method', '%PayHero%');

    if (!txErr && Array.isArray(suspectTxs)) {
      const invalidByUser = new Map<string, { ids: string[]; totalAmount: number }>();

      for (const tx of suspectTxs) {
        const match = String(tx.method || '').match(/\(([^)]+)\)/);
        const refInside = match ? match[1].trim() : '';
        const validReceipt = isValidMpesaReceiptCode(refInside);
        if (!validReceipt) {
          const entry = invalidByUser.get(tx.user_id) || { ids: [], totalAmount: 0 };
          entry.ids.push(tx.id);
          entry.totalAmount += Number(tx.amount || 0);
          invalidByUser.set(tx.user_id, entry);
        }
      }

      for (const [uid, info] of invalidByUser.entries()) {
        await supabaseAdmin
          .from('transactions')
          .update({ status: 'rejected' })
          .in('id', info.ids);

        const { data: uRow } = await supabaseAdmin
          .from('users')
          .select('id, email, real_balance')
          .eq('id', uid)
          .maybeSingle();

        if (uRow) {
          const isEunice = (uRow.email || '').toLowerCase() === 'innocentongeri92@gmail.com';
          const nextBalance = isEunice
            ? 0
            : Math.max(0, Number((Number(uRow.real_balance || 0) - info.totalAmount).toFixed(2)));
          await supabaseAdmin
            .from('users')
            .update({ real_balance: nextBalance })
            .eq('id', uid);
          console.log(`[Breach-Remediation] Rejected ${info.ids.length} unverified PayHero deposit(s) for ${uRow.email || uid} and updated real_balance to $${nextBalance}`);
        }
      }
    }

    // 2. Ensure Eunice (innocentongeri92@gmail.com) is restored to $0.00 and receives the notification once
    const { data: eunice } = await supabaseAdmin
      .from('users')
      .select('id, email, real_balance')
      .ilike('email', 'innocentongeri92@gmail.com')
      .maybeSingle();

    if (eunice) {
      const { data: botRow } = await supabaseAdmin
        .from('bot_settings')
        .select('bot_stats')
        .eq('user_id', eunice.id)
        .maybeSingle();

      const stats = botRow?.bot_stats || {};
      if (!stats.remediated_payhero_breach_v1) {
        if (Number(eunice.real_balance || 0) > 0) {
          await supabaseAdmin
            .from('users')
            .update({ real_balance: 0 })
            .eq('id', eunice.id);
        }

        await addUserNotification(eunice.id, {
          id: 'breach-maintenance-restore-2026-12',
          title: 'Platform Maintenance & Balance Notice',
          message: 'There was a technical breach while the platform was under maintenance, causing unverified deposits to appear on your account. The deposited amount has been deducted and your account balance has been restored to $0.00. Sorry for the inconvenience — this issue has been permanently resolved.',
          type: 'warning'
        });

        const { data: latestBotRow } = await supabaseAdmin
          .from('bot_settings')
          .select('bot_stats')
          .eq('user_id', eunice.id)
          .maybeSingle();

        await supabaseAdmin.from('bot_settings').upsert({
          user_id: eunice.id,
          bot_type: 'multi',
          bot_stats: {
            ...(latestBotRow?.bot_stats || stats),
            remediated_payhero_breach_v1: true
          },
          updated_at: new Date().toISOString()
        }, { onConflict: 'user_id' });

        console.log(`[Breach-Remediation] Restored ${eunice.email} to $0.00 and delivered maintenance notification.`);
      }

      // 3. Reject Eunice's $30 withdrawal(s) derived from the breach deposit (keep real_balance at 0)
      if (!stats.remediated_payhero_breach_withdraw_v2) {
        const { data: rejectedWithdraws } = await supabaseAdmin
          .from('transactions')
          .update({ status: 'rejected' })
          .eq('user_id', eunice.id)
          .eq('type', 'WITHDRAW')
          .eq('amount', 30)
          .neq('status', 'rejected')
          .select('id');

        await supabaseAdmin
          .from('users')
          .update({ real_balance: 0 })
          .eq('id', eunice.id);

        const { data: latestBotRowV2 } = await supabaseAdmin
          .from('bot_settings')
          .select('bot_stats')
          .eq('user_id', eunice.id)
          .maybeSingle();

        await supabaseAdmin.from('bot_settings').upsert({
          user_id: eunice.id,
          bot_type: 'multi',
          bot_stats: {
            ...(latestBotRowV2?.bot_stats || stats),
            remediated_payhero_breach_v1: true,
            remediated_payhero_breach_withdraw_v2: true
          },
          updated_at: new Date().toISOString()
        }, { onConflict: 'user_id' });

        console.log(`[Breach-Remediation] Marked ${rejectedWithdraws?.length || 0} $30 withdrawal(s) as rejected for ${eunice.email} and ensured real_balance is $0.00.`);
      }
    }
  } catch (err: any) {
    console.error('[Breach-Remediation] Error:', err.message);
  }
}

async function reconcileAdminUnDeductedWithdrawOnce() {
  if (!supabaseAdmin) return;
  try {
    const { data: adminRow } = await supabaseAdmin
      .from('users')
      .select('id, email, real_balance')
      .ilike('email', 'josphatndungu1022@gmail.com')
      .maybeSingle();

    if (!adminRow) return;

    await withUserBalanceLock(adminRow.id, async () => {
      const { data: botRows } = await supabaseAdmin!
        .from('bot_settings')
        .select('bot_stats')
        .eq('user_id', adminRow.id)
        .order('updated_at', { ascending: false });

      const alreadyReconciled = (botRows || []).some((r: any) => r?.bot_stats?.reconciled_admin_withdraw_72000_v1 === true);
      if (alreadyReconciled) return;

      const cutoffIso = new Date(Date.now() - 72 * 60 * 60 * 1000).toISOString();
      const { data: recent72kWithdraws } = await supabaseAdmin!
        .from('transactions')
        .select('id, amount, status, created_at')
        .eq('user_id', adminRow.id)
        .eq('type', 'WITHDRAW')
        .eq('amount', 72000)
        .in('status', ['pending', 'successful', 'completed'])
        .gte('created_at', cutoffIso)
        .order('created_at', { ascending: false });

      const { data: freshAdmin } = await supabaseAdmin!
        .from('users')
        .select('real_balance')
        .eq('id', adminRow.id)
        .single();

      const currentBal = Math.max(0, Number(freshAdmin?.real_balance ?? adminRow.real_balance ?? 0));
      if (recent72kWithdraws && recent72kWithdraws.length > 0 && currentBal >= 72000) {
        const nextBal = Math.max(0, Number((currentBal - 72000).toFixed(2)));
        const { error: updErr } = await supabaseAdmin!
          .from('users')
          .update({
            real_balance: nextBal,
            updated_at: new Date().toISOString()
          })
          .eq('id', adminRow.id)
          .gte('real_balance', 72000);

        if (!updErr) {
          console.log(`[Withdraw-Remediation] Deducted un-deducted $72,000 withdrawal for ${adminRow.email}: $${currentBal} -> $${nextBal}`);
        }
      }

      await writeUserBotStatsSafely(adminRow.id, (currentStats) => ({
        ...currentStats,
        reconciled_admin_withdraw_72000_v1: true
      }));
    });
  } catch (err: any) {
    console.error('[Withdraw-Remediation] Error:', err?.message || err);
  }
}

setTimeout(() => {
  reconcilePayheroBreachDepositsOnce();
  reconcileAdminUnDeductedWithdrawOnce();
}, 2500);

