import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchEvents, fetchLiveCalls, fetchOpsStats, fetchWorkers } from '../services/kajcallApi';
import { LiveCallRecord, LiveEvent, OpsStats, WorkerProfile } from '../types/kajcall';

/**
 * Polls Spring Boot (:8080) every `intervalMs` for the real operational state:
 * calls (PostgreSQL), workers, event log and KPI counters.
 *
 * `live` is false until the first successful poll and whenever :8080 is
 * unreachable — callers then show an OFFLINE / disconnected state (no mock data).
 */
export function useLiveOpsFeed(intervalMs = 2000, paused = false) {
  const [live, setLive] = useState(false);
  const [calls, setCalls] = useState<LiveCallRecord[]>([]);
  const [workers, setWorkers] = useState<WorkerProfile[]>([]);
  const [events, setEvents] = useState<LiveEvent[]>([]);
  const [stats, setStats] = useState<OpsStats | null>(null);
  const [lastPollMs, setLastPollMs] = useState<number | null>(null);
  const inFlight = useRef<Promise<void> | null>(null);

  const poll = useCallback(async () => {
    try {
      const [c, w, e, s] = await Promise.all([fetchLiveCalls(), fetchWorkers(), fetchEvents(30), fetchOpsStats()]);
      if (c === null) {
        setLive(false);
        return;
      }
      setCalls(c);
      if (w.source === 'live') setWorkers(w.workers);
      if (e) setEvents(e);
      if (s) setStats(s);
      setLive(true);
      setLastPollMs(Date.now());
    } catch {
      setLive(false);
    }
  }, []);

  /**
   * Fetch now. If a poll is already running, wait for it and then poll again,
   * so state read after `await refresh()` always reflects the caller's action.
   */
  const refresh = useCallback(async () => {
    while (inFlight.current) await inFlight.current;
    const p = poll().finally(() => {
      inFlight.current = null;
    });
    inFlight.current = p;
    await p;
  }, [poll]);

  useEffect(() => {
    refresh();
    if (paused) return;
    const id = window.setInterval(() => {
      if (!inFlight.current) refresh();
    }, intervalMs);
    return () => window.clearInterval(id);
  }, [refresh, intervalMs, paused]);

  return { live, calls, workers, events, stats, lastPollMs, refresh };
}
