import { useCallback, useEffect, useState } from 'react';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import { ViewMode, ServiceHealth } from './types/kajcall';
import { checkServicesHealth } from './services/kajcallApi';
import { AdminMonitor } from './components/admin/AdminMonitor';
import { WorkerDispatchView } from './components/dispatch/WorkerDispatchView';
import { MobileShowcase } from './components/mobile/MobileShowcase';
import { KAJ_SPRING, VIEW_SCALE_VARIANTS } from './lib/animations';

const NAV_TABS: Array<{ id: ViewMode; label: string }> = [
  { id: 'admin', label: 'Admin Monitor' },
  { id: 'dispatch', label: 'Workers & Dispatch' },
  { id: 'mobile', label: 'Mobile & SMS' },
];

export default function App() {
  const [view, setView] = useState<ViewMode>('admin');
  const [checkingHealth, setCheckingHealth] = useState<boolean>(false);
  const [health, setHealth] = useState<ServiceHealth>({
    springBoot: 'checking',
    mlService: 'checking',
    lastCheckedAt: null,
  });

  const refreshHealth = useCallback(async () => {
    setCheckingHealth(true);
    const next = await checkServicesHealth();
    setHealth(next);
    setCheckingHealth(false);
  }, []);

  useEffect(() => {
    refreshHealth();
  }, [refreshHealth]);

  return (
    <MotionConfig reducedMotion="user">
      <div
        className="min-h-screen bg-[#0B0D12] text-[#EDF2F7]"
        style={{
          fontFamily: "'DM Sans', 'Hind Siliguri', system-ui, sans-serif",
        }}
      >
        {/* Top Bar — Clean 3-Zone Contract */}
        <header className="h-16 px-4 sm:px-6 lg:px-8 border-b border-[#1F292E] bg-[#0D1215] flex items-center justify-between gap-6">
          {/* Zone 1: Brand Wordmark */}
          <a
            href="#top"
            onClick={(e) => e.preventDefault()}
            className="text-lg font-bold tracking-tight whitespace-nowrap shrink-0 flex items-center gap-2"
          >
            <span>KajCall</span>
            <span className="text-emerald-400 font-semibold">কাজ কল</span>
          </a>

          {/* Zone 2: Primary Screen Links */}
          <nav aria-label="Primary screen views" className="flex items-center gap-5 sm:gap-7 overflow-x-auto">
            {NAV_TABS.map((tab) => {
              const isActive = view === tab.id;
              return (
                <button
                  key={tab.id}
                  onClick={() => setView(tab.id)}
                  className={`relative py-5 text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    isActive ? 'text-white' : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {tab.label}
                  {isActive && (
                    <motion.span
                      layoutId="kajcall-active-tab-bar"
                      transition={KAJ_SPRING}
                      className="absolute left-0 right-0 bottom-0 h-[2px] bg-emerald-400 rounded-full"
                    />
                  )}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: Single Primary Action */}
          <div className="shrink-0">
            <motion.button
              whileHover={{ scale: 1.02 }}
              whileTap={{ scale: 0.97 }}
              transition={KAJ_SPRING}
              onClick={() =>
                setView(
                  view === 'admin'
                    ? 'dispatch'
                    : view === 'dispatch'
                    ? 'mobile'
                    : 'admin'
                )
              }
              className="min-h-[38px] px-4 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer bg-emerald-500 text-slate-950 hover:bg-emerald-400"
            >
              {view === 'admin'
                ? 'Dispatch Workers'
                : view === 'dispatch'
                ? 'Open Mobile & SMS'
                : 'Open Admin Monitor'}
            </motion.button>
          </div>
        </header>

        {/* Main Active Screen — Smooth Scale-Up View Transition */}
        <main id="top" className="overflow-x-hidden">
          <AnimatePresence mode="wait">
            <motion.div
              key={view}
              variants={VIEW_SCALE_VARIANTS}
              initial="initial"
              animate="animate"
              exit="exit"
              style={{ transformOrigin: '50% 18%' }}
            >
              {view === 'admin' ? (
                <AdminMonitor
                  health={health}
                  checkingHealth={checkingHealth}
                  onRefreshHealth={refreshHealth}
                />
              ) : view === 'dispatch' ? (
                <WorkerDispatchView
                  health={health}
                  checkingHealth={checkingHealth}
                  onRefreshHealth={refreshHealth}
                />
              ) : (
                <MobileShowcase
                  health={health}
                  checkingHealth={checkingHealth}
                  onRefreshHealth={refreshHealth}
                />
              )}
            </motion.div>
          </AnimatePresence>
        </main>
      </div>
    </MotionConfig>
  );
}
