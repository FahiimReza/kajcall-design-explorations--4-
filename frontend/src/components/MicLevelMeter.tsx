import React from 'react';
import { useAudioLevel } from '../lib/audio';

interface MicLevelMeterProps {
  stream: MediaStream | null;
  /** Number of bars (default 12). */
  bars?: number;
  className?: string;
  label?: string;
}

/**
 * Real-time mic input meter (Web Audio AnalyserNode) so the operator/caller can see
 * their voice is actually being captured. Shows flat bars when muted or silent.
 */
export const MicLevelMeter: React.FC<MicLevelMeterProps> = ({ stream, bars = 12, className = '', label }) => {
  const level = useAudioLevel(stream);
  const lit = Math.round(level * bars);
  return (
    <div className={`flex items-center gap-1.5 ${className}`} aria-label={label ?? 'Microphone input level'} role="meter"
      aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(level * 100)}>
      <div className="flex items-end gap-[3px] h-4">
        {Array.from({ length: bars }).map((_, i) => (
          <span
            key={i}
            className={`w-[3px] rounded-full transition-[height,background-color] duration-75 ${
              i < lit ? (i > bars * 0.8 ? 'bg-amber-400' : 'bg-emerald-400') : 'bg-white/15'
            }`}
            style={{ height: `${30 + (i / bars) * 70}%` }}
          />
        ))}
      </div>
      {label && <span className="text-[10px] font-mono text-slate-400 tabular-nums">{label}</span>}
    </div>
  );
};
