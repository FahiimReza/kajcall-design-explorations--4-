import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Search,
  MapPin,
  Phone,
  Star,
  CheckCircle2,
  Send,
  Cpu,
  RefreshCw,
  AlertTriangle,
  SlidersHorizontal,
  UserCheck,
  Sparkles,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { DHAKA_AREAS, KAJCALL_TRADES } from '../../data/catalog';
import {
  classifyTradeNlp,
  dispatchWorkerJob,
  fetchWorkers,
  toggleWorkerAvailability,
} from '../../services/kajcallApi';
import {
  DispatchStrategy,
  JobDispatchResponse,
  KajCallTrade,
  NlpClassifyResponse,
  ServiceHealth,
  WorkerProfile,
} from '../../types/kajcall';
import { ServiceStatusBar } from '../ServiceStatusBar';
import {
  KAJ_SPRING,
  PANEL_ENTRY_VARIANTS,
  STAGGER_CONTAINER_VARIANTS,
  STAGGER_ITEM_VARIANTS,
  SubtlePulseDot,
} from '../../lib/animations';

interface WorkerDispatchViewProps {
  health: ServiceHealth;
  checkingHealth: boolean;
  onRefreshHealth: () => void;
}

export const WorkerDispatchView: React.FC<WorkerDispatchViewProps> = ({
  health,
  checkingHealth,
  onRefreshHealth,
}) => {
  const [workers, setWorkers] = useState<WorkerProfile[]>([]);
  const [dataSource, setDataSource] = useState<'live' | 'offline'>('offline');
  const [actionError, setActionError] = useState<string | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Filters
  const [search, setSearch] = useState<string>('');
  const [areaFilter, setAreaFilter] = useState<string>('All');
  const [tradeFilter, setTradeFilter] = useState<string>('All');
  const [maxWageBdt, setMaxWageBdt] = useState<number>(1800);
  const [availableOnly, setAvailableOnly] = useState<boolean>(false);

  // Dispatch Form State
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [callerPhone, setCallerPhone] = useState<string>('+880 1712-408900');
  const [jobArea, setJobArea] = useState<string>('Banani');
  const [jobTrade, setJobTrade] = useState<KajCallTrade>('Electrician');
  const [jobTranscript, setJobTranscript] = useState<string>(
    'Bhai room er switchboard e spark kortese, urgent electrician lagbe'
  );
  const [urgency, setUrgency] = useState<'ASAP' | 'Today' | 'Scheduled'>('ASAP');
  const [strategy, setStrategy] = useState<DispatchStrategy>('balanced');
  const [qty, setQty] = useState<number>(1);

  const [classifying, setClassifying] = useState<boolean>(false);
  const [nlpResult, setNlpResult] = useState<NlpClassifyResponse | null>(null);
  const [dispatching, setDispatching] = useState<boolean>(false);
  const [lastDispatch, setLastDispatch] = useState<JobDispatchResponse | null>(null);
  const [dispatchHistory, setDispatchHistory] = useState<JobDispatchResponse[]>([]);

  const loadWorkerRoster = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    const res = await fetchWorkers();
    setWorkers(res.workers);
    setDataSource(res.source);
    if (res.error) {
      setLoadError(res.error);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    loadWorkerRoster();
  }, [loadWorkerRoster]);

  const filteredWorkers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return workers.filter((w) => {
      if (areaFilter !== 'All' && w.area !== areaFilter) return false;
      if (tradeFilter !== 'All' && w.trade !== tradeFilter) return false;
      if (w.dailyWageBdt > maxWageBdt) return false;
      if (availableOnly && !w.available) return false;
      if (!q) return true;
      return (
        w.name.toLowerCase().includes(q) ||
        w.trade.toLowerCase().includes(q) ||
        w.area.toLowerCase().includes(q) ||
        w.phone.toLowerCase().includes(q) ||
        w.skills.some((s) => s.toLowerCase().includes(q))
      );
    });
  }, [workers, search, areaFilter, tradeFilter, maxWageBdt, availableOnly]);

  const stats = useMemo(() => {
    const avail = workers.filter((w) => w.available).length;
    const avgWage =
      workers.length > 0
        ? Math.round(workers.reduce((s, w) => s + w.dailyWageBdt, 0) / workers.length)
        : 0;
    const areas = new Set(workers.map((w) => w.area)).size;
    return { total: workers.length, avail, avgWage, areas };
  }, [workers]);

  const handleToggleAvailability = async (worker: WorkerProfile) => {
    const nextState = !worker.available;
    setWorkers((prev) =>
      prev.map((w) => (w.id === worker.id ? { ...w, available: nextState } : w))
    );
    const res = await toggleWorkerAvailability(worker.id, nextState);
    if (!res.ok) {
      // Roll back: availability only changes when PostgreSQL accepted it.
      setWorkers((prev) => prev.map((w) => (w.id === worker.id ? { ...w, available: worker.available } : w)));
      setActionError(`Could not update ${worker.name} · Spring Boot :8080 offline`);
    }
  };

  const handleToggleSelectWorker = (worker: WorkerProfile) => {
    setSelectedIds((prev) => {
      if (prev.includes(worker.id)) {
        return prev.filter((id) => id !== worker.id);
      }
      return [...prev, worker.id];
    });
    setJobArea(worker.area);
    setJobTrade(worker.trade);
  };

  const handleClassifyTranscript = async () => {
    if (!jobTranscript.trim()) return;
    setClassifying(true);
    const res = await classifyTradeNlp(jobTranscript);
    setNlpResult(res);
    if (res) {
      setJobTrade(res.trade);
      setTradeFilter(res.trade);
      setActionError(null);
    } else {
      setActionError('Trade classification unavailable · FastAPI ML :8001 offline');
    }
    setClassifying(false);
  };

  const handleDispatchJob = async (e: React.FormEvent) => {
    e.preventDefault();
    setDispatching(true);
    const res = await dispatchWorkerJob({
      callerPhone,
      area: jobArea,
      trade: jobTrade,
      transcript: jobTranscript,
      urgency,
      maxDailyWageBdt: maxWageBdt,
      qty,
      strategy,
      preferredWorkerIds: selectedIds.length > 0 ? selectedIds : undefined,
    });
    if (res.status === 'FAILED') {
      setActionError(res.message);
    } else {
      setActionError(null);
      setLastDispatch(res);
      setDispatchHistory((prev) => [res, ...prev].slice(0, 5));
      setSelectedIds([]);
      loadWorkerRoster();
    }
    setDispatching(false);
  };

  const fontStyle: React.CSSProperties = {
    fontFamily: "'DM Sans', 'Hind Siliguri', sans-serif",
  };
  const displayFontStyle: React.CSSProperties = {
    fontFamily: "'Outfit', 'Hind Siliguri', sans-serif",
  };

  return (
    <div
      className="bg-[#0B0D12] text-[#EDF2F7] min-h-[calc(100vh-64px)] p-4 sm:p-6 lg:p-8"
      style={fontStyle}
    >
      <div className="max-w-[1440px] mx-auto space-y-5">
        <ServiceStatusBar
          health={health}
          checking={checkingHealth}
          onRefresh={() => {
            onRefreshHealth();
            loadWorkerRoster();
          }}
        />

        {/* KPI Summary Strip */}
        <motion.section
          variants={PANEL_ENTRY_VARIANTS}
          initial="initial"
          animate="animate"
          className="bg-[#12161F] border border-[#222938] rounded-xl px-5 py-4 flex flex-wrap items-center justify-between gap-6"
        >
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-6 sm:gap-0 flex-1 sm:divide-x divide-[#222938]">
            <div className="sm:pr-6">
              <div className="text-xs text-slate-400">Dhaka Worker Pool</div>
              <div className="mt-0.5 text-2xl font-bold tabular-nums text-white" style={displayFontStyle}>
                {stats.total}
              </div>
            </div>
            <div className="sm:px-6">
              <div className="text-xs text-slate-400 flex items-center gap-2">
                <span>Available Now</span>
                <SubtlePulseDot active={stats.avail > 0} colorClass="bg-emerald-400" sizeClass="w-1.5 h-1.5" />
              </div>
              <div className="mt-0.5 text-2xl font-bold tabular-nums text-emerald-400" style={displayFontStyle}>
                {stats.avail}
              </div>
            </div>
            <div className="sm:px-6">
              <div className="text-xs text-slate-400">Avg Daily Wage</div>
              <div className="mt-0.5 text-2xl font-bold tabular-nums text-white" style={displayFontStyle}>
                ৳{stats.avgWage.toLocaleString()}
              </div>
            </div>
            <div className="sm:px-6">
              <div className="text-xs text-slate-400">Dhaka Wards</div>
              <div className="mt-0.5 text-2xl font-bold tabular-nums" style={displayFontStyle}>
                {stats.areas}
              </div>
            </div>
            <div className="sm:pl-6">
              <div className="text-xs text-slate-400">Pool Source</div>
              <div
                className={`mt-1 text-sm font-mono font-bold ${
                  dataSource === 'live' ? 'text-emerald-400' : 'text-rose-400'
                }`}
              >
                {dataSource === 'live' ? 'Spring :8080' : 'OFFLINE'}
              </div>
            </div>
          </div>

          <motion.button
            whileTap={{ scale: 0.97 }}
            onClick={loadWorkerRoster}
            disabled={loading}
            className="min-h-[38px] px-3.5 rounded-lg border border-[#28343C] bg-[#161D22] hover:bg-[#1E272E] text-xs font-semibold text-slate-100 flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin text-emerald-400' : ''}`} />
            Refresh Workers
          </motion.button>
        </motion.section>

        {/* Backend offline notice (no fallback roster) / failed actions */}
        {actionError && !loadError && (
          <div className="rounded-xl border border-rose-700/50 bg-rose-950/20 px-4 py-3 flex items-center gap-2.5 text-xs text-rose-200">
            <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
            <span>{actionError}</span>
          </div>
        )}
        {loadError && (
          <div className="rounded-xl border border-amber-700/50 bg-amber-950/20 px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-2.5 text-amber-200">
              <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
              <span>
                Spring Boot backend at <code className="font-mono text-amber-300">localhost:8080</code> is offline ({loadError}). No worker data is shown and dispatch is disabled until it reconnects.
              </span>
            </div>
            <button
              onClick={loadWorkerRoster}
              className="px-3 py-1.5 rounded-lg bg-amber-400 text-slate-950 font-semibold hover:bg-amber-300 cursor-pointer whitespace-nowrap shrink-0"
            >
              Retry :8080
            </button>
          </div>
        )}

        {/* Filter Bar */}
        <section className="bg-[#12161F] border border-[#222938] rounded-xl p-4 flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-3 flex-1">
            <div className="relative w-full sm:w-56">
              <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search name, skill, phone..."
                aria-label="Search workers"
                className="w-full min-h-[38px] pl-8 pr-3 rounded-lg border bg-[#0B0D12] border-[#222938] text-xs text-slate-100 placeholder:text-slate-500 outline-none focus:border-emerald-500"
              />
            </div>

            <select
              aria-label="Filter by Dhaka area"
              value={areaFilter}
              onChange={(e) => setAreaFilter(e.target.value)}
              className="min-h-[38px] px-3 rounded-lg border bg-[#0B0D12] border-[#222938] text-xs font-medium text-slate-100"
            >
              <option value="All">All Dhaka Areas</option>
              {DHAKA_AREAS.map((area) => (
                <option key={area} value={area}>
                  {area}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter by trade"
              value={tradeFilter}
              onChange={(e) => setTradeFilter(e.target.value)}
              className="min-h-[38px] px-3 rounded-lg border bg-[#0B0D12] border-[#222938] text-xs font-medium text-slate-100"
            >
              <option value="All">All Trades</option>
              {KAJCALL_TRADES.map((tr) => (
                <option key={tr} value={tr}>
                  {tr}
                </option>
              ))}
            </select>

            <div className="flex items-center gap-2.5 px-3 py-1.5 rounded-lg border border-[#222938] bg-[#0B0D12]">
              <SlidersHorizontal className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              <span className="text-xs text-slate-400 whitespace-nowrap">Max Wage:</span>
              <input
                type="range"
                min={800}
                max={1800}
                step={50}
                value={maxWageBdt}
                onChange={(e) => setMaxWageBdt(Number(e.target.value))}
                aria-label="Max daily wage in BDT"
                className="w-24 accent-emerald-400 cursor-pointer"
              />
              <span className="font-mono text-xs font-bold text-emerald-400 tabular-nums w-14 text-right">
                ৳{maxWageBdt}
              </span>
            </div>

            <button
              onClick={() => setAvailableOnly((v) => !v)}
              className={`min-h-[38px] px-3 rounded-lg border text-xs font-semibold cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
                availableOnly
                  ? 'bg-emerald-500 text-slate-950 border-emerald-500'
                  : 'bg-[#0B0D12] border-[#222938] text-slate-300 hover:border-slate-500'
              }`}
            >
              Available Only
            </button>
          </div>

          <span className="text-xs font-mono text-slate-400 tabular-nums">
            Showing {filteredWorkers.length} of {workers.length}
          </span>
        </section>

        {/* Main Split: Worker Directory (Left 7 cols) + Job Dispatch Console (Right 5 cols) */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Worker Directory Cards */}
          <div className="lg:col-span-7 space-y-3">
            {loading ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {Array.from({ length: 6 }).map((_, i) => (
                  <div
                    key={i}
                    className="h-44 rounded-xl border border-[#222938] bg-[#12161F] animate-pulse p-4"
                  />
                ))}
              </div>
            ) : dataSource === 'offline' ? (
              <div className="bg-[#12161F] border border-[#222938] rounded-xl p-8 text-center space-y-2">
                <div className="text-sm font-semibold text-rose-300">Disconnected · Spring Boot :8080 offline</div>
                <p className="text-xs text-slate-400">
                  The worker roster loads from the backend. Start it with start-kajcall.ps1, then press Refresh Workers.
                </p>
              </div>
            ) : filteredWorkers.length === 0 ? (
              <div className="bg-[#12161F] border border-[#222938] rounded-xl p-8 text-center space-y-3">
                <div className="text-sm font-semibold text-slate-200">
                  No Dhaka workers match your current filters
                </div>
                <p className="text-xs text-slate-400">
                  Try raising the BDT daily wage cap or clearing area/trade filters.
                </p>
                <button
                  onClick={() => {
                    setSearch('');
                    setAreaFilter('All');
                    setTradeFilter('All');
                    setMaxWageBdt(1800);
                    setAvailableOnly(false);
                  }}
                  className="px-4 py-2 rounded-lg bg-emerald-500 text-slate-950 text-xs font-bold cursor-pointer"
                >
                  Reset All Filters
                </button>
              </div>
            ) : (
              <motion.div
                key={`${areaFilter}-${tradeFilter}-${availableOnly}-${loading}`}
                variants={STAGGER_CONTAINER_VARIANTS}
                initial="hidden"
                animate="visible"
                className="grid grid-cols-1 sm:grid-cols-2 gap-4"
              >
                <AnimatePresence mode="popLayout">
                  {filteredWorkers.map((w) => {
                    const isSelected = selectedIds.includes(w.id);
                    return (
                      <motion.div
                        key={w.id}
                        layout="position"
                        variants={STAGGER_ITEM_VARIANTS}
                        whileHover={{ y: -2 }}
                        transition={KAJ_SPRING}
                        className={`rounded-xl border p-4 transition-colors flex flex-col justify-between ${
                          isSelected
                            ? 'bg-[#121E1B] border-emerald-400 ring-1 ring-emerald-400/60'
                            : 'bg-[#12161F] border-[#222938] hover:border-[#344056]'
                        }`}
                      >
                        <div>
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5">
                                <h3 className="text-base font-bold text-white truncate">
                                  {w.name}
                                </h3>
                                {w.verified && (
                                  <CheckCircle2
                                    className="w-4 h-4 text-emerald-400 shrink-0"
                                    aria-label="Verified worker"
                                  />
                                )}
                              </div>
                              <div className="mt-0.5 text-xs text-slate-400">
                                <span className="text-slate-200 font-medium">{w.trade}</span> ·{' '}
                                <span className="inline-flex items-center gap-1">
                                  <MapPin className="w-3 h-3 text-emerald-400" />
                                  {w.area}
                                </span>
                              </div>
                            </div>

                            <div className="text-right shrink-0">
                              <div className="font-mono text-base font-bold text-emerald-400 tabular-nums">
                                ৳{w.dailyWageBdt.toLocaleString()}
                              </div>
                              <div className="text-[11px] text-slate-400">per day</div>
                            </div>
                          </div>

                          <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-300 font-mono tabular-nums">
                            <span className="inline-flex items-center gap-1 text-amber-300">
                              <Star className="w-3.5 h-3.5 fill-current" />
                              {w.rating.toFixed(1)}
                            </span>
                            <span>· {w.completedJobs} jobs</span>
                            <span>· {w.distanceKm} km ({w.etaMin}m)</span>
                          </div>

                          <div className="mt-2.5 text-xs text-slate-400 truncate">
                            {w.skills.join(' · ')}
                          </div>
                        </div>

                        <div className="mt-4 pt-3 border-t border-[#222938] flex items-center justify-between gap-2">
                          <button
                            onClick={() => handleToggleAvailability(w)}
                            className={`px-2.5 py-1.5 rounded-lg border text-xs font-semibold cursor-pointer transition-colors inline-flex items-center gap-1.5 ${
                              w.available
                                ? 'border-emerald-700/60 bg-emerald-950/30 text-emerald-300 hover:bg-emerald-950/60'
                                : 'border-[#2A3346] bg-[#0B0D12] text-slate-400 hover:text-slate-200'
                            }`}
                          >
                            <SubtlePulseDot
                              active={w.available}
                              colorClass={w.available ? 'bg-emerald-400' : 'bg-slate-500'}
                              sizeClass="w-1.5 h-1.5"
                            />
                            {w.available ? 'Available' : 'Busy'}
                          </button>

                          <div className="flex items-center gap-2">
                            <span className="text-[11px] font-mono text-slate-400 flex items-center gap-1 tabular-nums">
                              <Phone className="w-3 h-3" />
                              {w.phone}
                            </span>
                            <motion.button
                              whileTap={{ scale: 0.96 }}
                              onClick={() => handleToggleSelectWorker(w)}
                              className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
                                isSelected
                                  ? 'bg-emerald-400 text-slate-950'
                                  : 'bg-[#1B2230] text-slate-100 hover:bg-emerald-500 hover:text-slate-950'
                              }`}
                            >
                              {isSelected ? 'Selected ✓' : 'Select'}
                            </motion.button>
                          </div>
                        </div>
                      </motion.div>
                    );
                  })}
                </AnimatePresence>
              </motion.div>
            )}
          </div>

          {/* Right Sticky Dispatch & ML Classifier Panel */}
          <div className="lg:col-span-5 space-y-5">
            <form
              onSubmit={handleDispatchJob}
              className="bg-[#12161F] border border-[#222938] rounded-xl p-5 space-y-4"
            >
              <div className="flex items-center justify-between gap-2 pb-3 border-b border-[#222938]">
                <div>
                  <h2 className="text-sm font-bold text-white" style={displayFontStyle}>
                    Create & Dispatch Job
                  </h2>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Classify via FastAPI (:8001) & dispatch SMS via Spring Boot (:8080)
                  </p>
                </div>
                {selectedIds.length > 0 && (
                  <span className="font-mono text-xs font-bold text-emerald-400 tabular-nums">
                    {selectedIds.length} pinned
                  </span>
                )}
              </div>

              <div>
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <label className="text-xs font-semibold text-slate-300">
                    Caller Request (Bangla / Banglish / English)
                  </label>
                  <button
                    type="button"
                    onClick={handleClassifyTranscript}
                    disabled={classifying || !jobTranscript.trim()}
                    className="px-2.5 py-1 rounded-md bg-sky-500/20 border border-sky-500/50 text-sky-300 hover:bg-sky-500/30 text-[11px] font-semibold flex items-center gap-1 cursor-pointer disabled:opacity-50"
                  >
                    <Cpu className="w-3 h-3" />
                    {classifying ? 'Classifying…' : 'Classify Trade (:8001)'}
                  </button>
                </div>
                <textarea
                  rows={2}
                  value={jobTranscript}
                  onChange={(e) => setJobTranscript(e.target.value)}
                  placeholder="e.g. ভাই বাথরুমের কল ভেঙে পানি পড়ছে..."
                  className="w-full p-3 rounded-lg border bg-[#0B0D12] border-[#222938] text-sm text-white placeholder:text-slate-500 outline-none focus:border-emerald-500"
                />

                <AnimatePresence>
                  {nlpResult && (
                    <motion.div
                      key={`${nlpResult.trade}-${nlpResult.confidence}-${nlpResult.latencyMs}`}
                      variants={PANEL_ENTRY_VARIANTS}
                      initial="initial"
                      animate="animate"
                      exit="exit"
                      className="mt-2 p-2.5 rounded-lg border border-sky-500/40 bg-[#0D1522] flex flex-wrap items-center justify-between gap-2 text-xs"
                    >
                      <div className="flex items-center gap-2">
                        <Sparkles className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                        <span className="font-semibold text-white">
                          {nlpResult.trade}
                        </span>
                        <span className="font-mono text-emerald-400 tabular-nums">
                          {nlpResult.confidence}%
                        </span>
                        {nlpResult.implicit_match && (
                          <span className="font-mono text-[11px] text-amber-300">
                            · implicit_match
                          </span>
                        )}
                      </div>
                      <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                        :8001 live · {nlpResult.latencyMs}ms
                      </span>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-400 mb-1">
                    Client Phone
                  </label>
                  <input
                    type="text"
                    value={callerPhone}
                    onChange={(e) => setCallerPhone(e.target.value)}
                    className="w-full min-h-[38px] px-3 rounded-lg border bg-[#0B0D12] border-[#222938] text-xs font-mono text-white outline-none focus:border-emerald-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-400 mb-1">
                    Dhaka Area
                  </label>
                  <select
                    value={jobArea}
                    onChange={(e) => setJobArea(e.target.value)}
                    className="w-full min-h-[38px] px-3 rounded-lg border bg-[#0B0D12] border-[#222938] text-xs text-white"
                  >
                    {DHAKA_AREAS.map((a) => (
                      <option key={a} value={a}>
                        {a}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-400 mb-1">
                    Trade
                  </label>
                  <select
                    value={jobTrade}
                    onChange={(e) => setJobTrade(e.target.value as KajCallTrade)}
                    className="w-full min-h-[38px] px-3 rounded-lg border bg-[#0B0D12] border-[#222938] text-xs text-white"
                  >
                    {KAJCALL_TRADES.map((tr) => (
                      <option key={tr} value={tr}>
                        {tr}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-400 mb-1">
                    Urgency & Strategy
                  </label>
                  <div className="flex gap-1.5">
                    <select
                      value={urgency}
                      onChange={(e) => setUrgency(e.target.value as 'ASAP' | 'Today' | 'Scheduled')}
                      className="flex-1 min-h-[38px] px-2 rounded-lg border bg-[#0B0D12] border-[#222938] text-xs text-white"
                    >
                      <option value="ASAP">ASAP</option>
                      <option value="Today">Today</option>
                      <option value="Scheduled">Scheduled</option>
                    </select>
                    <select
                      value={strategy}
                      onChange={(e) => setStrategy(e.target.value as DispatchStrategy)}
                      className="flex-1 min-h-[38px] px-2 rounded-lg border bg-[#0B0D12] border-[#222938] text-xs text-white"
                    >
                      <option value="balanced">Balanced</option>
                      <option value="fastest">Fastest ETA</option>
                    </select>
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-between gap-3 pt-1">
                <div className="flex items-center gap-2 text-xs text-slate-400">
                  <span>Workers needed:</span>
                  {[1, 2, 3].map((n) => (
                    <button
                      type="button"
                      key={n}
                      onClick={() => setQty(n)}
                      className={`w-7 h-7 rounded-md font-mono font-bold text-xs cursor-pointer ${
                        qty === n
                          ? 'bg-emerald-500 text-slate-950'
                          : 'bg-[#0B0D12] border border-[#222938] text-slate-300'
                      }`}
                    >
                      {n}
                    </button>
                  ))}
                </div>

                <button
                  type="submit"
                  disabled={dispatching || dataSource === 'offline'}
                  className="min-h-[40px] px-4 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-bold flex items-center gap-2 cursor-pointer disabled:opacity-60 transition-colors"
                >
                  <Send className="w-3.5 h-3.5" />
                  {dispatching
                    ? 'Dispatching…'
                    : selectedIds.length > 0
                    ? `Dispatch ${selectedIds.length} Pinned`
                    : 'Dispatch Top Matches'}
                </button>
              </div>
            </form>

            {/* Dispatch Receipt & SMS Output */}
            <AnimatePresence>
              {lastDispatch && (
                <motion.section
                  key={lastDispatch.jobId}
                  variants={PANEL_ENTRY_VARIANTS}
                  initial="initial"
                  animate="animate"
                  exit="exit"
                  className="bg-[#101C18] border border-emerald-500/50 rounded-xl p-5 space-y-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs font-bold text-emerald-400">
                      <SubtlePulseDot active colorClass="bg-emerald-400" sizeClass="w-2 h-2" />
                      <UserCheck className="w-4 h-4" />
                      <span>
                        Job {lastDispatch.jobId} · {lastDispatch.status}
                      </span>
                    </div>
                    <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                      :8080 live · {lastDispatch.timestamp}
                    </span>
                  </div>

                  <div className="text-xs text-slate-200">{lastDispatch.message}</div>

                  <div className="p-3 rounded-lg bg-[#0B0D12] border border-[#222938] text-xs leading-relaxed text-slate-100">
                    <div className="text-[10px] font-mono uppercase tracking-wider text-emerald-400 mb-1">
                      Worker Unicode SMS Payload
                    </div>
                    {lastDispatch.smsPreview}
                  </div>

                  {lastDispatch.matchedWorkers.length > 0 && (
                    <motion.div
                      variants={STAGGER_CONTAINER_VARIANTS}
                      initial="hidden"
                      animate="visible"
                      className="space-y-1.5"
                    >
                      {lastDispatch.matchedWorkers.map((mw, idx) => (
                        <motion.div
                          key={mw.id}
                          variants={STAGGER_ITEM_VARIANTS}
                          className="flex items-center justify-between text-xs px-2.5 py-1.5 rounded bg-[#0B0D12]/80 border border-[#222938]"
                        >
                          <span className="font-medium text-white">
                            {idx + 1}. {mw.name} · {mw.area}
                          </span>
                          <span className="font-mono text-emerald-400 tabular-nums">
                            ৳{mw.dailyWageBdt} · {mw.etaMin}m ETA
                          </span>
                        </motion.div>
                      ))}
                    </motion.div>
                  )}
                </motion.section>
              )}
            </AnimatePresence>

            {/* Recent Dispatch Log */}
            {dispatchHistory.length > 0 && (
              <section className="bg-[#12161F] border border-[#222938] rounded-xl p-4 space-y-2.5">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400">
                  Recent Dispatches
                </h3>
                <div className="divide-y divide-[#222938]">
                  {dispatchHistory.map((item) => (
                    <div
                      key={`${item.jobId}-${item.timestamp}`}
                      className="py-2 first:pt-0 last:pb-0 flex items-center justify-between gap-2 text-xs"
                    >
                      <span className="font-mono font-bold text-white tabular-nums">
                        {item.jobId}
                      </span>
                      <span className="text-slate-300 truncate">
                        {item.matchedWorkers[0]?.trade || 'Job'} → {item.smsSentCount} SMS
                      </span>
                      <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                        {item.timestamp}
                      </span>
                    </div>
                  ))}
                </div>
              </section>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
