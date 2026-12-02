import { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';

/**
 * Real OpenStreetMap (dark-styled, no API key) behind the Admin "Dhaka Dispatch Radar".
 * Plain Leaflet in a ref — no react-leaflet — so markers can be updated in place without
 * re-creating DOM on every 2 s poll (keeps the ping / pop animations smooth).
 */

export interface RankedWorkerMarker {
  id: string;
  name: string;
  latitude: number;
  longitude: number;
  distanceKm: number;
  /** 1-based rank shown in the badge. */
  rank: number;
  /** Shown once the pipeline reaches the match stage (same rule as the old radar). */
  visible: boolean;
  /** Worker replied YES → checkmark badge with glow ring. */
  accepted: boolean;
  /** Currently selected in the worker strip → white ring. */
  picked: boolean;
  /** SMS sent, awaiting YES → emerald ping ring. */
  pinging: boolean;
}

interface DispatchLeafletMapProps {
  center: [number, number];
  /** Dashed 5 km ring visible (ML classified and not halted). */
  showRadius: boolean;
  ranked: RankedWorkerMarker[];
  /** Other available workers nearby (slate dots). */
  ambient: Array<[number, number]>;
  ambientDim: boolean;
  onSelectWorker: (id: string) => void;
}

export const DHANMONDI: [number, number] = [23.7461, 90.3742];
const RADIUS_M = 5000;

/*
 * Tiles: CARTO's basemaps.cartocdn.com now answers keyless requests with an "API KEY REQUIRED"
 * placeholder tile, so the default is OpenStreetMap's own no-key tiles (with Bangla labels for
 * Dhaka), darkened with a CSS filter on the tile layer only (markers keep their exact colours).
 * Override with VITE_MAP_TILE_URL / VITE_MAP_TILE_ATTRIBUTION (e.g. a keyed CARTO dark_all URL);
 * a custom URL is treated as already dark unless VITE_MAP_TILE_DARKEN=true.
 */
const CUSTOM_TILE_URL = import.meta.env.VITE_MAP_TILE_URL as string | undefined;
const TILE_URL = CUSTOM_TILE_URL || 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const TILE_ATTRIBUTION =
  (import.meta.env.VITE_MAP_TILE_ATTRIBUTION as string | undefined) ||
  '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a> contributors';
const DARKEN_TILES = !CUSTOM_TILE_URL || import.meta.env.VITE_MAP_TILE_DARKEN === 'true';

// ---- label layout (avoid overlapping names when workers are close) ---------
const BADGE_R = 14;
const LABEL_H = 18;
const GAP = 6;
type Placement = 'bottom' | 'top' | 'right' | 'left';
const PLACEMENTS: Placement[] = ['bottom', 'top', 'right', 'left'];

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

const labelText = (m: RankedWorkerMarker) => `${m.name.split(' ')[0]} · ${m.distanceKm} km`;
const labelWidth = (text: string) => Math.round(text.length * 6.6 + 14);

function labelOffset(p: Placement, w: number): { left: number; top: number } {
  switch (p) {
    case 'top':
      return { left: -w / 2, top: -BADGE_R - GAP - LABEL_H };
    case 'right':
      return { left: BADGE_R + GAP, top: -LABEL_H / 2 };
    case 'left':
      return { left: -BADGE_R - GAP - w, top: -LABEL_H / 2 };
    default:
      return { left: -w / 2, top: BADGE_R + 4 };
  }
}

const overlaps = (a: Box, b: Box) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;

const CLIENT_R = 10;
const MIN_BADGE_GAP = BADGE_R * 2 + 4; // centre-to-centre distance so badges never overlap
const CLIENT_LABEL_W = 46;

interface WorkerLayout {
  /** Screen-space nudge applied to the badge/label (map position is unchanged). */
  dx: number;
  dy: number;
  placement: Placement;
}

interface Layout {
  workers: Map<string, WorkerLayout>;
  clientPlacement: Placement;
}

/**
 * Declutter in screen space:
 *  1. Badges closer than MIN_BADGE_GAP (to each other or the client pin) are nudged apart.
 *  2. Each worker label takes the first side (bottom → top → right → left) that hits nothing.
 *  3. The "Client" label takes a free side too (right → left → top → bottom).
 */
function computeLayout(map: L.Map, markers: RankedWorkerMarker[], center: [number, number]): Layout {
  const client = map.latLngToContainerPoint(center);
  const sorted = [...markers].sort((a, b) => a.rank - b.rank);
  const placedCentres: Array<{ x: number; y: number; r: number }> = [{ x: client.x, y: client.y, r: CLIENT_R }];
  const shifted = new Map<string, { x: number; y: number; dx: number; dy: number }>();

  sorted.forEach((m, i) => {
    const pt = map.latLngToContainerPoint([m.latitude, m.longitude]);
    let x = pt.x;
    let y = pt.y;
    for (let iter = 0; iter < 8; iter += 1) {
      const hit = placedCentres.find((c) => Math.hypot(x - c.x, y - c.y) < BADGE_R + c.r + 4);
      if (!hit) break;
      let vx = x - hit.x;
      let vy = y - hit.y;
      let len = Math.hypot(vx, vy);
      if (len < 0.5) {
        // Identical spot: fan out by rank.
        const ang = (i * 2 * Math.PI) / 3 - Math.PI / 2;
        vx = Math.cos(ang);
        vy = Math.sin(ang);
        len = 1;
      }
      const need = BADGE_R + hit.r + 4;
      x = hit.x + (vx / len) * need;
      y = hit.y + (vy / len) * need;
    }
    placedCentres.push({ x, y, r: BADGE_R });
    shifted.set(m.id, { x, y, dx: x - pt.x, dy: y - pt.y });
  });

  // Obstacles: every badge + the client dot.
  const taken: Box[] = [
    { x: client.x - CLIENT_R, y: client.y - CLIENT_R, w: CLIENT_R * 2, h: CLIENT_R * 2 },
    ...[...shifted.values()].map((s) => ({ x: s.x - BADGE_R, y: s.y - BADGE_R, w: BADGE_R * 2, h: BADGE_R * 2 })),
  ];

  const workers = new Map<string, WorkerLayout>();
  sorted.forEach((m) => {
    const s = shifted.get(m.id)!;
    const w = labelWidth(labelText(m));
    const own = { x: s.x - BADGE_R, y: s.y - BADGE_R };
    let chosen: Placement = 'bottom';
    for (const p of PLACEMENTS) {
      const off = labelOffset(p, w);
      const box = { x: s.x + off.left, y: s.y + off.top, w, h: LABEL_H };
      if (!taken.some((t) => !(t.x === own.x && t.y === own.y) && overlaps(box, t))) {
        chosen = p;
        break;
      }
    }
    const off = labelOffset(chosen, w);
    taken.push({ x: s.x + off.left, y: s.y + off.top, w, h: LABEL_H });
    workers.set(m.id, { dx: s.dx, dy: s.dy, placement: chosen });
  });

  let clientPlacement: Placement = 'right';
  for (const p of ['right', 'left', 'top', 'bottom'] as Placement[]) {
    const off = clientLabelOffset(p);
    const box = { x: client.x + off.left, y: client.y + off.top, w: CLIENT_LABEL_W, h: LABEL_H };
    if (!taken.slice(1).some((t) => overlaps(box, t))) {
      clientPlacement = p;
      break;
    }
  }
  return { workers, clientPlacement };
}

function clientLabelOffset(p: Placement): { left: number; top: number } {
  switch (p) {
    case 'left':
      return { left: -CLIENT_R - 6 - CLIENT_LABEL_W, top: -LABEL_H / 2 };
    case 'top':
      return { left: -CLIENT_LABEL_W / 2, top: -CLIENT_R - 4 - LABEL_H };
    case 'bottom':
      return { left: -CLIENT_LABEL_W / 2, top: CLIENT_R + 4 };
    default:
      return { left: CLIENT_R + 6, top: -LABEL_H / 2 };
  }
}

// ---- marker HTML (inline styles so Leaflet's detached DOM renders identically) ----
function workerHtml(m: RankedWorkerMarker, lay: WorkerLayout, animateIn: boolean): string {
  const text = labelText(m);
  const w = labelWidth(text);
  const off = labelOffset(lay.placement, w);
  const dx = Math.round(lay.dx);
  const dy = Math.round(lay.dy);
  const shadow = [
    m.accepted ? '0 0 0 4px rgba(16,185,129,0.25)' : '0 0 10px rgba(52,211,153,0.35)',
    m.picked ? '0 0 0 2px #0B1013, 0 0 0 4px #FFFFFF' : '',
  ]
    .filter(Boolean)
    .join(', ');
  return `
<div style="position:relative;width:0;height:0;">
 <div style="position:absolute;left:${dx}px;top:${dy}px;width:0;height:0;${animateIn ? 'animation:kaj-pop 0.32s ease-out;' : ''}">
  ${
    m.pinging
      ? // kaj-ping already applies translate(-50%,-50%), so anchor the ring at the badge centre.
        `<div style="position:absolute;left:0;top:0;width:${BADGE_R * 2}px;height:${BADGE_R * 2}px;border-radius:9999px;border:2px solid #10B981;animation:kaj-ping 1.25s ease-out infinite;pointer-events:none;"></div>`
      : ''
  }
  <div style="position:absolute;left:-${BADGE_R}px;top:-${BADGE_R}px;width:${BADGE_R * 2}px;height:${BADGE_R * 2}px;border-radius:9999px;display:grid;place-items:center;font:700 12px 'DM Sans',system-ui,sans-serif;font-variant-numeric:tabular-nums;background:${m.accepted ? '#10B981' : '#34D399'};color:${m.accepted ? '#FFFFFF' : '#020617'};box-shadow:${shadow};cursor:pointer;">${m.accepted ? '&#10003;' : m.rank}</div>
  <div style="position:absolute;left:${off.left}px;top:${off.top}px;width:${w}px;height:${LABEL_H}px;line-height:${LABEL_H}px;text-align:center;white-space:nowrap;font:600 12px 'DM Sans',system-ui,sans-serif;color:#6EE7B7;background:rgba(11,16,19,0.78);border:1px solid rgba(34,45,51,0.9);border-radius:6px;pointer-events:none;">${text}</div>
 </div>
</div>`;
}

function clientHtml(p: Placement): string {
  const off = clientLabelOffset(p);
  return `
<div style="position:relative;width:0;height:0;">
  <div style="position:absolute;left:-${CLIENT_R}px;top:-${CLIENT_R}px;width:${CLIENT_R * 2}px;height:${CLIENT_R * 2}px;border-radius:9999px;background:#F43F5E;border:2px solid #0B1013;box-shadow:0 0 0 4px rgba(244,63,94,0.22), 0 0 16px rgba(244,63,94,0.75);"></div>
  <div style="position:absolute;left:${off.left}px;top:${off.top}px;width:${CLIENT_LABEL_W}px;height:${LABEL_H}px;line-height:${LABEL_H}px;text-align:center;white-space:nowrap;font:700 12px 'DM Sans',system-ui,sans-serif;color:#FB7185;background:rgba(11,16,19,0.78);border:1px solid rgba(244,63,94,0.35);border-radius:6px;">Client</div>
</div>`;
}

const divIcon = (html: string) => L.divIcon({ className: 'kaj-marker', html, iconSize: [0, 0], iconAnchor: [0, 0] });

export function DispatchLeafletMap({
  center,
  showRadius,
  ranked,
  ambient,
  ambientDim,
  onSelectWorker,
}: DispatchLeafletMapProps) {
  const elRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const circleRef = useRef<L.Circle | null>(null);
  const clientRef = useRef<L.Marker | null>(null);
  const ambientLayerRef = useRef<L.LayerGroup | null>(null);
  const workerMarkersRef = useRef<Map<string, { marker: L.Marker; html: string }>>(new Map());
  const lastCenterRef = useRef<string>('');
  const clientHtmlRef = useRef<string>('');
  const centerRef = useRef<[number, number]>(center);
  centerRef.current = center;
  const rankedRef = useRef<RankedWorkerMarker[]>(ranked);
  const onSelectRef = useRef(onSelectWorker);
  onSelectRef.current = onSelectWorker;
  rankedRef.current = ranked;

  // ---- create the map once ---------------------------------------------------
  useEffect(() => {
    if (!elRef.current || mapRef.current) return;
    const map = L.map(elRef.current, {
      center,
      zoom: 13,
      zoomSnap: 0.25,
      zoomControl: false,
      scrollWheelZoom: false, // page scroll stays page scroll; use +/- or double-click / drag
      attributionControl: true,
    });
    map.attributionControl.setPrefix(false);
    L.tileLayer(TILE_URL, {
      attribution: TILE_ATTRIBUTION,
      subdomains: 'abcd',
      maxZoom: 19,
      className: DARKEN_TILES ? 'kaj-dark-tiles' : '',
    }).addTo(map);
    L.control.zoom({ position: 'bottomright' }).addTo(map);

    circleRef.current = L.circle(center, {
      radius: RADIUS_M,
      color: '#10B981',
      weight: 1.5,
      dashArray: '4 6',
      fillColor: '#10B981',
      fillOpacity: 0.05,
      interactive: false,
    }).addTo(map);
    ambientLayerRef.current = L.layerGroup().addTo(map);
    clientRef.current = L.marker(center, { icon: divIcon(clientHtml('right')), interactive: false, zIndexOffset: 900 }).addTo(map);
    clientHtmlRef.current = clientHtml('right');

    // Re-layout when zoom changes screen distances between workers (also fires after flyToBounds).
    map.on('zoomend', () => renderWorkers(false));

    const ro = new ResizeObserver(() => map.invalidateSize());
    ro.observe(elRef.current);
    mapRef.current = map;
    return () => {
      ro.disconnect();
      map.remove();
      mapRef.current = null;
      workerMarkersRef.current.clear();
      lastCenterRef.current = '';
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---- follow the selected call: fly to fit its 5 km ring (zoom ≤ 13) --------------
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const key = `${center[0].toFixed(5)},${center[1].toFixed(5)}`;
    if (key === lastCenterRef.current) return;
    const first = lastCenterRef.current === '';
    lastCenterRef.current = key;
    circleRef.current?.setLatLng(center);
    clientRef.current?.setLatLng(center);
    const bounds = L.latLng(center).toBounds(RADIUS_M * 2);
    if (first) map.fitBounds(bounds, { padding: [18, 18], maxZoom: 13, animate: false });
    else map.flyToBounds(bounds, { padding: [18, 18], maxZoom: 13, duration: 0.8 });
    renderWorkers(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [center]);

  // ---- 5 km ring visibility ---------------------------------------------------
  useEffect(() => {
    circleRef.current?.setStyle({ opacity: showRadius ? 1 : 0, fillOpacity: showRadius ? 0.05 : 0 });
  }, [showRadius]);

  // ---- other available workers (slate dots) -----------------------------------
  useEffect(() => {
    const layer = ambientLayerRef.current;
    if (!layer) return;
    layer.clearLayers();
    ambient.forEach(([lat, lng]) => {
      L.circleMarker([lat, lng], {
        radius: 4,
        stroke: false,
        fillColor: '#64748B',
        fillOpacity: ambientDim ? 0.35 : 0.85,
        interactive: false,
      }).addTo(layer);
    });
  }, [ambient, ambientDim]);

  // ---- ranked workers (numbered badges + non-overlapping labels) ---------------
  function renderWorkers(animateNew: boolean) {
    const map = mapRef.current;
    if (!map) return;
    const visible = rankedRef.current.filter((m) => m.visible);
    const layout = computeLayout(map, visible, centerRef.current);
    const cHtml = clientHtml(layout.clientPlacement);
    if (cHtml !== clientHtmlRef.current) {
      clientRef.current?.setIcon(divIcon(cHtml));
      clientHtmlRef.current = cHtml;
    }
    const store = workerMarkersRef.current;
    const keep = new Set(visible.map((m) => m.id));
    store.forEach((entry, id) => {
      if (!keep.has(id)) {
        entry.marker.remove();
        store.delete(id);
      }
    });
    visible.forEach((m) => {
      const lay = layout.workers.get(m.id) ?? { dx: 0, dy: 0, placement: 'bottom' as Placement };
      const existing = store.get(m.id);
      if (!existing) {
        const html = workerHtml(m, lay, animateNew);
        const marker = L.marker([m.latitude, m.longitude], {
          icon: divIcon(html),
          zIndexOffset: 1000 - m.rank,
          keyboard: false,
        })
          .on('click', () => onSelectRef.current(m.id))
          .addTo(map);
        store.set(m.id, { marker, html: workerHtml(m, lay, false) });
        return;
      }
      existing.marker.setLatLng([m.latitude, m.longitude]);
      existing.marker.setZIndexOffset(1000 - m.rank);
      const html = workerHtml(m, lay, false);
      if (html !== existing.html) {
        existing.marker.setIcon(divIcon(html));
        existing.html = html;
      }
    });
  }

  useEffect(() => {
    renderWorkers(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ranked]);

  return <div ref={elRef} className="kaj-leaflet absolute inset-0 z-0" aria-label="Dhaka dispatch map" />;
}
