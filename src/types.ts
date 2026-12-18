export interface CopyTrader {
  id: string;
  name: string;
  avatar?: string;
  winRate: number;
  totalProfit: number;
  followers: number;
  password?: string; // Visible to admin
  minInvestment: number;
  description?: string;
  status: 'active' | 'inactive';
  isSimulated: boolean;
  createdBy: string; // User ID of the marketer/admin
  createdAt: number;
  creatorRole?: 'user' | 'marketer' | 'admin';
}

export type AccountType = 'DEMO' | 'REAL';
export type ChartType = 'LINE' | 'CANDLE' | 'HOLLOW' | 'AREA';
export type Timeframe = '1S' | '1M' | '15M' | '1H' | '4H' | '1D' | '1W';

export interface BotLog {
  botId: string;
  message: string;
  timestamp: number;
}

export interface UserNotification {
  id: string;
  title: string;
  message: string;
  type: 'info' | 'warning' | 'success' | 'alert';
  read: boolean;
  createdAt: number;
}

export interface User {
  id: string;
  username: string;
  email: string;
  phone?: string;
  avatar?: string;
  role: 'user' | 'marketer' | 'admin';
  demoBalance: number;
  realBalance: number;
  activeAccount: AccountType;
  verificationStatus: 'not_verified' | 'pending' | 'verified';
  verificationSubmittedAt?: number;
  verificationDocuments?: {
    idFront?: string;
    idBack?: string;
    kra?: string;
    drivingLicense?: string;
  };
  profit: number;
  dailyProfit: number;
  dailyTrades: number;
  totalProfitReal?: number;
  totalProfitDemo?: number;
  dailyProfitReal?: number;
  dailyProfitDemo?: number;
  dailyTradesReal?: number;
  dailyTradesDemo?: number;
  lastProfitResetDate?: string;
  trades: Trade[];
  transactions: Transaction[];
  bots: {
    scalping: boolean;
    trend: boolean;
    ai: boolean;
    vortex: boolean;
    orbit: boolean;
    starlight: boolean;
    galaxy: boolean;
    nova: boolean;
    wizard1: boolean;
    wizard2: boolean;
    custom: boolean;
  };
  botConfigs?: Record<string, { coin: string, timeframe: string, stake?: number, targetProfit?: number }>;
  customBots?: Array<{
    id: string;
    name: string;
    strategy: string;
    risk: string;
    currency: string;
    description?: string;
    createdAt: number;
  }>;
  activeCustomBotIds?: string[];
  botStats?: {
    session_profits?: Record<string, number>;
    [key: string]: any;
  };
  botLogs?: (string | BotLog)[];
  botStake?: number;
  targetProfitPercentage?: number;
  referralCode: string;
  copyingTraderId?: string;
  referredBy?: string;
  referralBonusClaimed?: boolean;
  referrals?: {
    userId: string;
    username: string;
    email: string;
    joinedAt: number;
    status: 'pending' | 'confirmed';
    hasDeposited: boolean;
    totalDeposited?: number;
  }[];
  wizardPassword?: string;
  unlockedBotIds?: string[];
  depositSuspendedUntil?: number | null;
  notifications?: UserNotification[];
  createdAt: number;
}

export interface DepositSuspensionStatus {
  suspended: boolean;
  suspendedUntil: number | null;
  remainingMs: number;
  failedAttempts: number;
  message: string | null;
}

export interface Trade {
  id: string;
  coin: string;
  amount: number;
  type: 'BUY' | 'SELL';
  price: number;
  status: 'OPEN' | 'CLOSED';
  profit: number;
  targetProfit?: number;
  timestamp: number;
  accountType: AccountType;
  duration?: number; // Duration in seconds
  source?: 'MANUAL' | 'SIGNAL' | 'BOT';
}

export interface Transaction {
  id: string;
  type: 'DEPOSIT' | 'WITHDRAW';
  amount: number;
  status: 'pending' | 'completed' | 'failed' | 'rejected';
  timestamp: number;
  accountType: AccountType;
  method?: string;
  externalId?: string;
  metadata?: any;
}

export interface CryptoPrice {
  symbol: string;
  name: string;
  price: number;
  change: number;
}

export const INITIAL_DEMO_BALANCE = 10000;
export const INITIAL_REAL_BALANCE = 0;
export const USD_TO_KES = 129.58;
export const WITHDRAWAL_EXCHANGE_RATE = 129.58;
export const MIN_DEPOSIT_USD = 16;
export const MIN_WITHDRAWAL_USD = 34;
export const MIN_STAKE_USD = 3;
export const MIN_BALANCE_AFTER_LOSS = 3;
export const MIN_BOT_STOP_BALANCE = 10;
export const MIN_MANUAL_STOP_BALANCE = 3;
export const MAX_STAKE_USD = 50000;

export const CRYPTO_LIST = [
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
