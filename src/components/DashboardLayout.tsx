import React, { useState, useRef, useEffect } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { 
  LayoutDashboard, 
  TrendingUp, 
  Bot, 
  History, 
  User as UserIcon, 
  Users,
  HelpCircle, 
  LogOut, 
  Menu, 
  X,
  Bell,
  Sun,
  Moon,
  ShieldCheck,
  Wallet,
  ChevronRight,
  Search,
  AlertTriangle,
  CheckCircle2,
  Info
} from 'lucide-react';
import { useStore } from '../context/StoreContext';
import { cn } from '../lib/utils';
import Chatbot from './Chatbot';

interface DashboardLayoutProps {
  children: React.ReactNode;
}

export default function DashboardLayout({ children }: DashboardLayoutProps) {
  const [isSidebarOpen, setIsSidebarOpen] = useState(true);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [isNotificationsOpen, setIsNotificationsOpen] = useState(false);
  const notificationsRef = useRef<HTMLDivElement>(null);
  const { user, logout, switchAccount, isDarkMode, setIsDarkMode, markNotificationsRead, refreshData } = useStore();
  const location = useLocation();
  const navigate = useNavigate();

  const notifications = user?.notifications || [];
  const unreadCount = notifications.filter((n) => !n.read).length;

  useEffect(() => {
    setIsNotificationsOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    if (!isNotificationsOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (notificationsRef.current && !notificationsRef.current.contains(e.target as Node)) {
        setIsNotificationsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [isNotificationsOpen]);

  const isAdmin = user?.role === 'admin';

  const menuItems = [
    { icon: LayoutDashboard, label: 'Overview', path: '/dashboard' },
    { icon: TrendingUp, label: 'Trade', path: '/trade' },
    { icon: Bot, label: 'Bots', path: '/bots' },
    { icon: Users, label: 'Copy Trading', path: '/copy-trading' },
    { icon: Wallet, label: 'Finances', path: '/transactions' },
    { icon: History, label: 'History', path: '/trades' },
    { icon: UserIcon, label: 'Profile', path: '/profile' },
    ...(isAdmin ? [{ icon: ShieldCheck, label: 'Admin Panel', path: '/admin' }] : []),
  ];

  const bottomItems = [
    { icon: HelpCircle, label: 'Support', path: '/help' },
    { icon: isDarkMode ? Sun : Moon, label: isDarkMode ? 'Light Mode' : 'Dark Mode', onClick: () => setIsDarkMode(!isDarkMode) },
    { icon: Users, label: 'Referrals', path: '/referrals' },
    { icon: LogOut, label: 'Sign Out', onClick: () => { logout(); navigate('/'); } },
  ];

  return (
    <div className="h-full transition-colors duration-300 font-sans flex bg-background text-foreground">
      {/* Sidebar - Desktop */}
      <aside className={cn(
        "hidden lg:flex flex-col border-r transition-all duration-300 ease-in-out shrink-0",
        isSidebarOpen ? "w-64" : "w-20",
        "bg-card border-border"
      )}>
        <div className="h-16 flex items-center px-6 border-b border-transparent shrink-0">
          <div className="flex items-center gap-3">
            <img src="/favicon.svg" alt="Logo" className="w-8 h-8 rounded-lg shrink-0" />
            {isSidebarOpen && <span className="text-xl font-bold tracking-tight whitespace-nowrap text-foreground">PreoCryptoFX</span>}
          </div>
        </div>

        <nav className="flex-1 px-3 py-6 space-y-1 overflow-y-auto custom-scrollbar">
          {menuItems.map((item) => (
            <Link
              key={item.path}
              to={item.path}
              className={cn(
                "flex items-center gap-3 px-3 py-2.5 rounded-xl transition-all group",
                location.pathname === item.path
                  ? "bg-primary/10 text-primary font-bold"
                  : "text-muted-foreground hover:bg-muted/50 hover:text-foreground"
              )}
            >
              <item.icon size={20} className={cn("shrink-0", location.pathname === item.path ? "text-primary" : "text-muted-foreground group-hover:text-foreground")} />
              {isSidebarOpen && <span className="whitespace-nowrap">{item.label}</span>}
            </Link>
          ))}
        </nav>

        <div className="p-3 border-t border-border space-y-1 shrink-0">
          {bottomItems.map((item, i) => (
            <button
              key={i}
              onClick={item.onClick || (() => item.path && navigate(item.path))}
              className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-muted-foreground hover:bg-muted/50 hover:text-foreground transition-all group"
            >
              <item.icon size={20} className="shrink-0 text-muted-foreground group-hover:text-foreground" />
              {isSidebarOpen && <span className="text-sm font-medium whitespace-nowrap">{item.label}</span>}
            </button>
          ))}
        </div>
      </aside>

      {/* Mobile Sidebar Overlay */}
      
        {isMobileMenuOpen && (
          <>
            <div
              onClick={() => setIsMobileMenuOpen(false)}
              className="fixed inset-0 bg-black/50 backdrop-blur-sm z-[200] lg:hidden"
            />
            <aside
              className="fixed inset-y-0 left-0 w-64 z-[210] flex flex-col lg:hidden shadow-2xl bg-card border-r border-border"
            >
              <div 
                className="flex items-center justify-between px-6 border-b border-border shrink-0"
                style={{ paddingTop: 'env(safe-area-inset-top)', height: 'calc(4rem + env(safe-area-inset-top))' }}
              >
                <div className="flex items-center gap-3">
                  <img src="/favicon.svg" alt="Logo" className="w-8 h-8 rounded-lg" />
                  <span className="text-xl font-bold tracking-tight whitespace-nowrap text-foreground">PreoCryptoFX</span>
                </div>
                <button onClick={() => setIsMobileMenuOpen(false)} className="p-2 text-foreground">
                  <X size={20} />
                </button>
              </div>
              <nav className="flex-1 px-3 py-6 space-y-1 overflow-y-auto">
                {menuItems.map((item) => (
                  <Link
                    key={item.path}
                    to={item.path}
                    onClick={() => setIsMobileMenuOpen(false)}
                    className={cn(
                      "flex items-center gap-3 px-3 py-2.5 rounded-xl transition-all",
                      location.pathname === item.path
                        ? "bg-primary/10 text-primary font-bold"
                        : "text-muted-foreground hover:bg-muted/50 hover:text-foreground"
                    )}
                  >
                    <item.icon size={20} />
                    <span>{item.label}</span>
                  </Link>
                ))}
              </nav>
              <div className="p-3 border-t border-border space-y-1">
                {bottomItems.map((item, i) => (
                  <button
                    key={i}
                    onClick={() => {
                      if (item.onClick) item.onClick();
                      else if (item.path) navigate(item.path);
                      setIsMobileMenuOpen(false);
                    }}
                    className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-muted-foreground hover:bg-muted/50 hover:text-foreground transition-all"
                  >
                    <item.icon size={20} />
                    <span className="text-sm font-medium">{item.label}</span>
                  </button>
                ))}
              </div>
            </aside>
          </>
        )}
      

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0 h-full relative bg-background">
        <div 
          className="sticky top-0 z-50 w-full shrink-0 bg-header/90 backdrop-blur-md border-b border-header-border transition-colors duration-300"
          style={{ paddingTop: 'env(safe-area-inset-top)', minHeight: 'env(safe-area-inset-top)' }}
        >
          
          {/* Top Header */}
          <header className={cn(
            "h-16 flex items-center justify-between px-2.5 sm:px-4 lg:px-8 shrink-0 relative z-10 text-header-foreground"
          )}>
          <div className="flex items-center gap-1 sm:gap-3 shrink-0">
            <button 
              onClick={() => {
                if (window.innerWidth >= 1024) setIsSidebarOpen(!isSidebarOpen);
                else setIsMobileMenuOpen(true);
              }}
              className="p-1.5 sm:p-2 hover:bg-header-hover text-header-foreground rounded-lg transition-colors shrink-0"
            >
              <Menu size={20} />
            </button>
            <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
              <img src="/favicon.svg" alt="Logo" className="w-6 h-6 sm:w-7 sm:h-7 rounded-lg shrink-0" />
              <span className="text-xs sm:text-sm font-bold tracking-tight text-header-foreground hidden min-[380px]:inline lg:hidden shrink-0">PreoCryptoFX</span>
            </div>
          </div>

          <div className="flex items-center gap-2 sm:gap-4 lg:gap-6 shrink-0">
            {/* Account Switcher */}
            <div className="flex items-center bg-header-hover rounded-xl p-0.5 sm:p-1 shrink-0">
              <button 
                onClick={() => switchAccount('REAL')}
                className={cn(
                  "px-2 sm:px-3 py-1 rounded-lg text-[10px] font-black transition-all shrink-0",
                  user?.activeAccount === 'REAL' 
                    ? "bg-header text-primary shadow-sm" 
                    : "text-header-muted hover:text-header-foreground"
                )}
              >
                REAL
              </button>
              <button 
                onClick={() => switchAccount('DEMO')}
                className={cn(
                  "px-2 sm:px-3 py-1 rounded-lg text-[10px] font-black transition-all shrink-0",
                  user?.activeAccount === 'DEMO' 
                    ? "bg-header text-primary shadow-sm" 
                    : "text-header-muted hover:text-header-foreground"
                )}
              >
                DEMO
              </button>
            </div>

            {/* Balance */}
            <div className="text-right shrink-0">
              <p className="text-[8px] sm:text-[10px] font-bold text-header-muted uppercase tracking-widest">Balance</p>
              <p className="text-xs sm:text-sm font-bold text-primary tabular-nums">
                ${(user?.activeAccount === 'REAL' ? user?.realBalance : user?.demoBalance)?.toLocaleString(undefined, { minimumFractionDigits: 2 })}
              </p>
            </div>

            <div className="flex items-center gap-1.5 sm:gap-2 shrink-0 relative" ref={notificationsRef}>
              <button
                type="button"
                aria-label="Notifications"
                onClick={() => {
                  setIsNotificationsOpen((prev) => {
                    const next = !prev;
                    if (next) refreshData();
                    return next;
                  });
                }}
                className={cn(
                  "relative w-8 h-8 sm:w-9 sm:h-9 rounded-full flex items-center justify-center border transition-colors shrink-0",
                  unreadCount > 0
                    ? "bg-amber-500/10 border-amber-500/30 text-amber-500 hover:bg-amber-500/20"
                    : "bg-primary/10 border-primary/20 text-primary hover:bg-primary/20"
                )}
              >
                <Bell size={17} />
                {unreadCount > 0 && (
                  <span className="absolute -top-1 -right-1 min-w-[17px] h-[17px] px-1 rounded-full bg-red-600 text-white text-[10px] font-black flex items-center justify-center shadow-sm leading-none">
                    {unreadCount > 9 ? '9+' : unreadCount}
                  </span>
                )}
              </button>

              {isNotificationsOpen && (
                <div className="fixed sm:absolute right-2 sm:right-0 top-16 sm:top-12 w-[calc(100vw-1rem)] sm:w-96 max-h-[75vh] flex flex-col bg-card border border-border rounded-2xl shadow-2xl z-[120] overflow-hidden">
                  <div className="flex items-center justify-between px-4 py-3 border-b border-border bg-muted/30">
                    <div className="flex items-center gap-2">
                      <Bell size={15} className="text-primary" />
                      <span className="text-xs font-bold uppercase tracking-wider text-foreground">
                        Notifications {unreadCount > 0 ? `(${unreadCount})` : ''}
                      </span>
                    </div>
                    {unreadCount > 0 && (
                      <button
                        type="button"
                        onClick={() => markNotificationsRead()}
                        className="text-[11px] font-bold text-primary hover:underline"
                      >
                        Mark all read
                      </button>
                    )}
                  </div>

                  <div className="overflow-y-auto divide-y divide-border">
                    {notifications.length === 0 ? (
                      <div className="py-10 px-4 text-center">
                        <Bell size={28} className="mx-auto mb-2 text-muted-foreground/50" />
                        <p className="text-xs font-semibold text-muted-foreground">No notifications yet</p>
                      </div>
                    ) : (
                      notifications.map((notif) => (
                        <button
                          key={notif.id}
                          type="button"
                          onClick={() => {
                            if (!notif.read) markNotificationsRead(notif.id);
                          }}
                          className={cn(
                            "w-full text-left px-4 py-3.5 transition-colors flex gap-3 items-start hover:bg-muted/40",
                            !notif.read && "bg-amber-500/5"
                          )}
                        >
                          <div
                            className={cn(
                              "w-8 h-8 rounded-xl flex items-center justify-center shrink-0 mt-0.5",
                              notif.type === 'warning' || notif.type === 'alert'
                                ? "bg-amber-500/15 text-amber-500"
                                : notif.type === 'success'
                                ? "bg-emerald-500/15 text-emerald-500"
                                : "bg-primary/15 text-primary"
                            )}
                          >
                            {notif.type === 'warning' || notif.type === 'alert' ? (
                              <AlertTriangle size={16} />
                            ) : notif.type === 'success' ? (
                              <CheckCircle2 size={16} />
                            ) : (
                              <Info size={16} />
                            )}
                          </div>
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center justify-between gap-2">
                              <p className="text-xs font-bold text-foreground truncate">{notif.title}</p>
                              {!notif.read && (
                                <span className="w-2 h-2 rounded-full bg-red-500 shrink-0" />
                              )}
                            </div>
                            <p className="text-xs text-muted-foreground mt-1 leading-relaxed break-words">
                              {notif.message}
                            </p>
                            <p className="text-[10px] text-muted-foreground/70 mt-1.5">
                              {new Date(notif.createdAt).toLocaleString()}
                            </p>
                          </div>
                        </button>
                      ))
                    )}
                  </div>
                </div>
              )}

              <Link to="/profile" className="w-8 h-8 sm:w-9 sm:h-9 rounded-full bg-primary/10 flex items-center justify-center border border-primary/20 shrink-0">
                <UserIcon size={18} className="text-primary" />
              </Link>
            </div>
          </div>
        </header>
      </div>

      {/* Page Content */}
        <main className="flex-1 overflow-y-auto custom-scrollbar p-2.5 sm:p-4 lg:p-8 bg-background">
          <div className="max-w-7xl mx-auto">
            {children}
          </div>
        </main>
      </div>

      <Chatbot />
    </div>
  );
}
