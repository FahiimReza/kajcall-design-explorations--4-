import React from 'react';
import { RefreshCw, Server, Cpu } from 'lucide-react';
import { motion } from 'motion/react';
import { ServiceHealth } from '../types/kajcall';
import { PANEL_ENTRY_VARIANTS, SubtlePulseDot } from '../lib/animations';

interface ServiceStatusBarProps {
  health: ServiceHealth;
  checking: boolean;
  onRefresh: () => void;
}

export const ServiceStatusBar: React.FC<ServiceStatusBarProps> = ({
  health,
  checking,
  onRefresh,
}) => {
  const springLive = health.springBoot === 'live';
  const mlLive = health.mlService === 'live';

  return (
    <motion.div
      variants={PANEL_ENTRY_VARIANTS}
      initial="initial"
      animate="animate"
      className="bg-[#12161F] border border-[#222938] rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs"
    >
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
        <div className="flex items-center gap-2">
          <Server className="w-3.5 h-3.5 text-slate-400" />
          <span className="text-slate-400 font-medium">Spring Boot (:8080)</span>
          <span className="inline-flex items-center gap-2 font-mono font-semibold tabular-nums">
            <SubtlePulseDot
              active={health.springBoot === 'checking' || springLive}
              colorClass={
                health.springBoot === 'checking'
                  ? 'bg-sky-400'
                  : springLive
                  ? 'bg-emerald-400'
                  : 'bg-rose-500'
              }
            />
            <span className={springLive ? 'text-emerald-400' : health.springBoot === 'checking' ? 'text-sky-300' : 'text-rose-400'}>
              {health.springBoot === 'checking'
                ? 'CHECKING'
                : springLive
                ? `LIVE${health.springLatencyMs ? ` · ${health.springLatencyMs}ms` : ''}`
                : 'OFFLINE'}
            </span>
          </span>
        </div>

        <span className="hidden sm:inline text-slate-600">·</span>

        <div className="flex items-center gap-2">
          <Cpu className="w-3.5 h-3.5 text-slate-400" />
          <span className="text-slate-400 font-medium">FastAPI ML (:8001)</span>
          <span className="inline-flex items-center gap-2 font-mono font-semibold tabular-nums">
            <SubtlePulseDot
              active={health.mlService === 'checking' || mlLive}
              colorClass={
                health.mlService === 'checking'
                  ? 'bg-sky-400'
                  : mlLive
                  ? 'bg-emerald-400'
                  : 'bg-rose-500'
              }
            />
            <span className={mlLive ? 'text-emerald-400' : health.mlService === 'checking' ? 'text-sky-300' : 'text-rose-400'}>
              {health.mlService === 'checking'
                ? 'CHECKING'
                : mlLive
                ? `LIVE${health.mlLatencyMs ? ` · ${health.mlLatencyMs}ms` : ''}`
                : 'OFFLINE'}
            </span>
          </span>
        </div>
      </div>

      <div className="flex items-center gap-3">
        {health.lastCheckedAt && (
          <span className="text-[11px] font-mono text-slate-500 tabular-nums hidden md:inline">
            Checked {health.lastCheckedAt}
          </span>
        )}
        <motion.button
          whileTap={{ scale: 0.96 }}
          onClick={onRefresh}
          disabled={checking}
          className="px-2.5 py-1.5 rounded-lg border border-[#28343C] bg-[#161D22] hover:bg-[#1E272E] text-slate-200 font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60 transition-colors"
        >
          <RefreshCw className={`w-3 h-3 ${checking ? 'animate-spin text-emerald-400' : ''}`} />
          Probe APIs
        </motion.button>
      </div>
    </motion.div>
  );
};
