import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import Supercluster from 'supercluster';
import { formatStarCount, getStarTier } from '../stars';

maplibregl.setWorkerUrl('/maplibre-gl-worker.mjs');

export const OPENFREEMAP_STYLE_URL = 'https://tiles.openfreemap.org/styles/liberty';
export const NAIROBI_CENTER = { lat: -1.2921, lng: 36.8219 };

export type PinRoleCode = 'SP' | 'AG' | 'PU';

export interface GlobalPin {
  key: string;
  kind: 'public' | 'provider';
  role?: PinRoleCode;
  id: string | number;
  userId?: string | null;
  avatarUrl?: string | null;
  name: string;
  trade?: string;
  lat: number;
  lng: number;
  online: boolean;
  starCount?: number;
}

export interface MapAgency {
  id: number;
  userId?: string | null;
  avatarUrl?: string | null;
  role?: PinRoleCode;
  name: string;
  lat: number;
  lng: number;
  branches: { label: string; lat: number; lng: number }[];
  starCount?: number;
}

export interface MapProvider {
  id: number;
  userId?: string | null;
  avatarUrl?: string | null;
  role?: PinRoleCode;
  n: string;
  i: string;
  t: string;
  d: number;
  a: number;
  lat: number;
  lng: number;
  live: boolean;
  subscribed?: boolean;
  posted?: boolean;
  city?: string;
  citiesEstates?: string[];
  starCount?: number;
}

export interface MapCustomer {
  id: string;
  userId?: string | null;
  avatarUrl?: string | null;
  role?: PinRoleCode;
  name: string;
  initials: string;
  distanceM: number;
  lat: number;
  lng: number;
  revealPhone?: boolean;
  phone?: string | null;
  wantedService?: string;
  proposedPrice?: number | null;
  starCount?: number;
}

export interface MapRequest {
  id: string;
  role?: PinRoleCode;
  n: string;
  i: string;
  s: string;
  d: string;
  p: number;
}

export interface LiveMarker {
  lat: number;
  lng: number;
  label?: string;
  angleDeg?: number;
}

export interface NearbySocketUser {
  id: string;
  userId?: string | null;
  providerId?: number | null;
  avatarUrl?: string | null;
  name?: string;
  initials?: string;
  lat: number;
  lng: number;
  distanceM?: number;
  role?: string;
  revealPhone?: boolean;
  phone?: string | null;
  wantedService?: string;
  proposedPrice?: number | null;
  starCount?: number;
}

interface LyftMapProps {
  isSignedIn: boolean;
  activeRole: 'public' | 'provider' | 'admin';
  selfRoleCode?: PinRoleCode;
  tab: 'home' | 'act' | 'al' | 'wal' | 'notif';
  stage: 'home' | 'profile' | 'order' | 'search' | 'arrive' | 'serve' | 'done';
  mode: 'outcall' | 'incall';
  userLat: number;
  userLng: number;
  locationOn: boolean;
  invisible: boolean;
  providerSubscribed: boolean;
  providers: MapProvider[];
  globalPins?: GlobalPin[];
  avatarVersions?: Record<string, number | null>;
  onPickGlobalPin?: (pin: GlobalPin) => void;
  onViewportChange?: (box: { w: number; s: number; e: number; n: number }) => void;
  agencies?: MapAgency[];
  onPickAgency?: (id: number) => void;
  nearbyUsers: NearbySocketUser[];
  nearbyCustomers: MapCustomer[];
  selectedCustomerId: string | null;
  onPickCustomer: (customer: MapCustomer) => void;
  selectedIndex: number;
  query: string;
  providerRequests: MapRequest[];
  onPickProvider: (index: number) => void;
  onPickSelfPublic?: () => void;
  onPickSelfProvider?: () => void;
  onPickNearbyDot?: (u: NearbySocketUser) => void;
  liveMarker: LiveMarker | null;
  routeCoords: [number, number][];
  routeVisible: boolean;
  etaText: string;
}

type UnifiedPin =
  | {
      pinKey: string;
      kind: 'provider';
      lat: number;
      lng: number;
      provider: MapProvider;
      index: number;
      selected: boolean;
      etaMin: number;
      starCount: number;
    }
  | {
      pinKey: string;
      kind: 'customer';
      lat: number;
      lng: number;
      customer: MapCustomer;
      selected: boolean;
      starCount: number;
    }
  | {
      pinKey: string;
      kind: 'nearby';
      lat: number;
      lng: number;
      user: NearbySocketUser;
      starCount: number;
    }
  | {
      pinKey: string;
      kind: 'agency';
      lat: number;
      lng: number;
      agencyId: number;
      label: string;
      starCount: number;
    }
  | {
      pinKey: string;
      kind: 'global';
      lat: number;
      lng: number;
      globalPin: GlobalPin;
      starCount: number;
    }
  | {
      pinKey: string;
      kind: 'req';
      lat: number;
      lng: number;
      req: MapRequest;
      starCount: number;
    };

interface PinPointProps {
  pinKey: string;
}

interface SpiderfyState {
  key: string;
  centerLat: number;
  centerLng: number;
  zoom: number;
  pinKeys: string[];
}

function supportsWebGL2(): boolean {
  try {
    if (typeof window === 'undefined' || !window.WebGL2RenderingContext) return false;
    const c = document.createElement('canvas');
    const gl = c.getContext('webgl2', { failIfMajorPerformanceCaveat: true });
    return Boolean(gl);
  } catch {
    return false;
  }
}

function worldSizeAt(zoom: number): number {
  return 256 * Math.pow(2, zoom);
}

function lngToWorldX(lng: number, worldSize: number): number {
  return ((lng + 180) / 360) * worldSize;
}

function latToWorldY(lat: number, worldSize: number): number {
  const clamped = Math.max(-85.05112878, Math.min(85.05112878, lat));
  const sinLat = Math.sin((clamped * Math.PI) / 180);
  return (0.5 - Math.log((1 + sinLat) / (1 - sinLat)) / (4 * Math.PI)) * worldSize;
}

function worldXToLng(x: number, worldSize: number): number {
  return (x / worldSize) * 360 - 180;
}

function worldYToLat(y: number, worldSize: number): number {
  const n = Math.PI - (2 * Math.PI * y) / worldSize;
  return (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
}

function buildCircleGeoJson(lat: number, lng: number, radiusMeters: number) {
  const coords: [number, number][] = [];
  const steps = 64;
  for (let i = 0; i <= steps; i++) {
    const theta = (i / steps) * Math.PI * 2;
    const dLat = (Math.sin(theta) * radiusMeters) / 111320;
    const dLng = (Math.cos(theta) * radiusMeters) / (111320 * Math.cos((lat * Math.PI) / 180));
    coords.push([lng + dLng, lat + dLat]);
  }
  return {
    type: 'FeatureCollection' as const,
    features: [
      {
        type: 'Feature' as const,
        properties: {},
        geometry: {
          type: 'Polygon' as const,
          coordinates: [coords],
        },
      },
    ],
  };
}

function coordGroupKey(lat: number, lng: number): string {
  return `${lat.toFixed(5)},${lng.toFixed(5)}`;
}

function allPointsCoLocated(pts: { lat: number; lng: number }[]): boolean {
  if (pts.length <= 1) return false;
  const first = pts[0];
  return pts.every((p) => Math.abs(p.lat - first.lat) < 1e-5 && Math.abs(p.lng - first.lng) < 1e-5);
}

function computeSpiderOffsets(count: number): { dx: number; dy: number }[] {
  const out: { dx: number; dy: number }[] = [];
  if (count <= 8) {
    const radius = Math.max(38, Math.min(54, 26 + count * 4));
    for (let i = 0; i < count; i++) {
      const angle = (2 * Math.PI * i) / count - Math.PI / 2;
      out.push({ dx: Math.cos(angle) * radius, dy: Math.sin(angle) * radius });
    }
    return out;
  }
  let angle = -Math.PI / 2;
  const stepPx = 36;
  for (let i = 0; i < count; i++) {
    const radius = 34 + i * 5.5;
    out.push({ dx: Math.cos(angle) * radius, dy: Math.sin(angle) * radius });
    angle += stepPx / radius;
  }
  return out;
}

function computeSpiderLngLat(
  centerLat: number,
  centerLng: number,
  count: number,
  zoom: number
): { lat: number; lng: number; dx: number; dy: number }[] {
  const ws = worldSizeAt(zoom);
  const cx = lngToWorldX(centerLng, ws);
  const cy = latToWorldY(centerLat, ws);
  return computeSpiderOffsets(count).map(({ dx, dy }) => ({
    dx,
    dy,
    lng: worldXToLng(cx + dx, ws),
    lat: worldYToLat(Math.max(0, Math.min(ws, cy + dy)), ws),
  }));
}

function clusterTierClass(count: number): 'sm' | 'md' | 'lg' {
  if (count >= 50) return 'lg';
  if (count >= 10) return 'md';
  return 'sm';
}

function appendStarBadgeDom(parent: HTMLElement, starCount: number) {
  if (!starCount || starCount <= 0) return;
  const tier = getStarTier(starCount);
  const badge = document.createElement('span');
  badge.className = 'ml-star-badge';
  badge.style.color = tier.color;
  badge.textContent = `${tier.tier === 'diamond' ? '◆' : '★'} ${formatStarCount(starCount)}`;
  parent.appendChild(badge);
}

function StarBadgeReact({ count }: { count: number }) {
  if (!count || count <= 0) return null;
  const tier = getStarTier(count);
  return (
    <span className="ml-star-badge" style={{ color: tier.color }}>
      {tier.tier === 'diamond' ? '◆' : '★'} {formatStarCount(count)}
    </span>
  );
}

const ROLE_FULL_NAME: Record<PinRoleCode, string> = {
  SP: 'Service Provider',
  AG: 'Agency',
  PU: 'Public User',
};

function normalizeNearbyRole(role?: string): PinRoleCode {
  if (role === 'AG') return 'AG';
  if (role === 'SP' || role === 'provider' || role === 'driver') return 'SP';
  return 'PU';
}

function roleForUnifiedPin(item: UnifiedPin): PinRoleCode {
  if (item.kind === 'provider') return item.provider.role || 'SP';
  if (item.kind === 'agency') return 'AG';
  if (item.kind === 'customer' || item.kind === 'req') return 'PU';
  if (item.kind === 'nearby') return normalizeNearbyRole(item.user.role);
  return item.globalPin.role === 'AG'
    ? 'AG'
    : item.globalPin.role === 'SP' || item.globalPin.kind === 'provider'
      ? 'SP'
      : 'PU';
}

function singleClusterRole(leaves: UnifiedPin[]): PinRoleCode | null {
  if (!leaves.length) return null;
  const first = roleForUnifiedPin(leaves[0]);
  for (let i = 1; i < leaves.length; i++) {
    if (roleForUnifiedPin(leaves[i]) !== first) return null;
  }
  return first;
}

function setPinRoleChipDom(parent: HTMLElement, role: PinRoleCode) {
  parent.dataset.group = role;
  const existing = parent.querySelector(':scope > .ml-role-chip');
  if (existing) existing.remove();
  const chip = document.createElement('span');
  chip.className = `ml-role-chip ${role.toLowerCase()}`;
  chip.setAttribute('aria-hidden', 'true');
  chip.textContent = role;
  parent.appendChild(chip);
}

function PinRoleChipReact({ role }: { role: PinRoleCode }) {
  return (
    <span className={`ml-role-chip ${role.toLowerCase()}`} aria-hidden="true">
      {role}
    </span>
  );
}

export function LyftMap({
  isSignedIn,
  activeRole,
  selfRoleCode,
  tab,
  stage,
  mode,
  userLat,
  userLng,
  locationOn,
  invisible,
  providerSubscribed,
  providers,
  globalPins,
  onPickGlobalPin,
  onViewportChange,
  agencies,
  onPickAgency,
  nearbyUsers,
  nearbyCustomers,
  selectedCustomerId,
  onPickCustomer,
  selectedIndex,
  query,
  providerRequests,
  onPickProvider,
  onPickSelfPublic,
  onPickSelfProvider,
  onPickNearbyDot,
  liveMarker,
  routeCoords,
  routeVisible,
  etaText,
}: LyftMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const styleReadyRef = useRef(false);

  const userMarkerRef = useRef<maplibregl.Marker | null>(null);
  const userElRef = useRef<HTMLDivElement | null>(null);
  const clusterMarkersRef = useRef<maplibregl.Marker[]>([]);
  const viewportCbRef = useRef(onViewportChange);
  viewportCbRef.current = onViewportChange;
  const liveMarkerObjRef = useRef<maplibregl.Marker | null>(null);
  const lastAutoCenteredRef = useRef<{ lat: number; lng: number }>({
    lat: NAIROBI_CENTER.lat,
    lng: NAIROBI_CENTER.lng,
  });

  const [fallbackMode, setFallbackMode] = useState<boolean>(() => !supportsWebGL2());
  const [fbCenter, setFbCenter] = useState<{ lat: number; lng: number }>({
    lat: NAIROBI_CENTER.lat,
    lng: NAIROBI_CENTER.lng,
  });
  const [fbZoom, setFbZoom] = useState<number>(16);
  const [fbSize, setFbSize] = useState<{ w: number; h: number }>({ w: 480, h: 420 });
  const dragRef = useRef<{
    x: number;
    y: number;
    startCenterX: number;
    startCenterY: number;
    moved: boolean;
  } | null>(null);

  const [mlView, setMlView] = useState<{
    zoom: number;
    bounds: { w: number; s: number; e: number; n: number };
  }>({
    zoom: 16,
    bounds: { w: 36.78, s: -1.33, e: 36.86, n: -1.25 },
  });

  const [spiderfy, setSpiderfy] = useState<SpiderfyState | null>(null);
  const [mapMoved, setMapMoved] = useState(false);

  const browseMap = stage === 'home' || stage === 'profile' || stage === 'order';
  const currentProvider = providers[selectedIndex] || providers[0];

  // Unified list of visible pins (preserves exact existing visibility rules & handlers)
  const unifiedPins = useMemo<UnifiedPin[]>(() => {
    const list: UnifiedPin[] = [];
    if (isSignedIn) {
      const qLower = query.trim().toLowerCase();
      providers.forEach((p, i) => {
        const match =
          !qLower ||
          p.n.toLowerCase().includes(qLower) ||
          p.t.toLowerCase().includes(qLower) ||
          (p.city || '').toLowerCase().includes(qLower) ||
          (p.citiesEstates || []).some((ce) => ce.toLowerCase().includes(qLower));
        const visible =
          activeRole === 'public' && tab === 'home' && !browseMap
            ? i === selectedIndex && !(stage === 'arrive' && mode === 'outcall')
            : match;
        if (!visible) return;
        list.push({
          pinKey: `prov-${p.id}`,
          kind: 'provider',
          lat: p.lat,
          lng: p.lng,
          provider: p,
          index: i,
          selected: i === selectedIndex && browseMap && activeRole === 'public',
          etaMin: Math.max(1, Math.round(p.d / 10)),
          starCount: Number(p.starCount || 0),
        });
      });

      nearbyCustomers.forEach((c) => {
        list.push({
          pinKey: `cust-${c.id}`,
          kind: 'customer',
          lat: c.lat,
          lng: c.lng,
          customer: c,
          selected: selectedCustomerId === c.id,
          starCount: Number(c.starCount || 0),
        });
      });

      nearbyUsers.forEach((u) => {
        list.push({
          pinKey: `near-${u.id}`,
          kind: 'nearby',
          lat: u.lat,
          lng: u.lng,
          user: u,
          starCount: Number(u.starCount || 0),
        });
      });

      (agencies || []).forEach((a) => {
        list.push({
          pinKey: `ag-${a.id}-main`,
          kind: 'agency',
          lat: a.lat,
          lng: a.lng,
          agencyId: a.id,
          label: a.name,
          starCount: Number(a.starCount || 0),
        });
        a.branches.forEach((b, bi) => {
          list.push({
            pinKey: `ag-${a.id}-b-${bi}`,
            kind: 'agency',
            lat: b.lat,
            lng: b.lng,
            agencyId: a.id,
            label: `${a.name} · ${b.label}`,
            starCount: Number(a.starCount || 0),
          });
        });
      });

      const providerIdSet = new Set(providers.map((p) => String(p.id)));
      const nearbyUserIdSet = new Set(nearbyUsers.map((u) => u.userId).filter(Boolean) as string[]);
      (globalPins || []).forEach((pin) => {
        if (pin.kind === 'provider' && providerIdSet.has(String(pin.id))) return;
        if (pin.kind === 'public' && nearbyUserIdSet.has(String(pin.id))) return;
        list.push({
          pinKey: `glob-${pin.key}`,
          kind: 'global',
          lat: pin.lat,
          lng: pin.lng,
          globalPin: pin,
          starCount: Number(pin.starCount || 0),
        });
      });
    }

    if (activeRole === 'provider' && tab === 'home' && locationOn && providerSubscribed) {
      providerRequests.forEach((q, i) => {
        const angle = i * 2.4 + 0.8;
        const rLat = userLat + (Math.sin(angle) * 55) / 111320;
        const rLng =
          userLng + (Math.cos(angle) * 55) / (111320 * Math.cos((userLat * Math.PI) / 180));
        list.push({
          pinKey: `req-${q.id}`,
          kind: 'req',
          lat: rLat,
          lng: rLng,
          req: q,
          starCount: 0,
        });
      });
    }
    return list;
  }, [
    isSignedIn,
    providers,
    query,
    activeRole,
    tab,
    browseMap,
    selectedIndex,
    stage,
    mode,
    nearbyCustomers,
    selectedCustomerId,
    nearbyUsers,
    agencies,
    globalPins,
    locationOn,
    providerSubscribed,
    providerRequests,
    userLat,
    userLng,
  ]);

  const pinByKey = useMemo(() => {
    const map = new Map<string, UnifiedPin>();
    for (const p of unifiedPins) map.set(p.pinKey, p);
    return map;
  }, [unifiedPins]);

  // Supercluster index (radius ~55px, stops clustering past zoom 17 -> individual pins at >= 18)
  const clusterIndex = useMemo(() => {
    const sc = new Supercluster<PinPointProps>({
      radius: 55,
      maxZoom: 17,
      minPoints: 2,
    });
    const features = unifiedPins.map((p) => ({
      type: 'Feature' as const,
      properties: { pinKey: p.pinKey },
      geometry: {
        type: 'Point' as const,
        coordinates: [p.lng, p.lat] as [number, number],
      },
    }));
    sc.load(features);
    return sc;
  }, [unifiedPins]);

  const handlersRef = useRef({
    onPickProvider,
    onPickCustomer,
    onPickNearbyDot,
    onPickAgency,
    onPickGlobalPin,
  });
  handlersRef.current = {
    onPickProvider,
    onPickCustomer,
    onPickNearbyDot,
    onPickAgency,
    onPickGlobalPin,
  };

  const triggerPinClick = useCallback((item: UnifiedPin) => {
    const h = handlersRef.current;
    if (item.kind === 'provider') h.onPickProvider(item.index);
    else if (item.kind === 'customer') h.onPickCustomer(item.customer);
    else if (item.kind === 'nearby') h.onPickNearbyDot?.(item.user);
    else if (item.kind === 'agency') h.onPickAgency?.(item.agencyId);
    else if (item.kind === 'global') h.onPickGlobalPin?.(item.globalPin);
  }, []);

  // Collapse spiderfy if zoomed away
  const activeZoom = fallbackMode ? fbZoom : mlView.zoom;
  useEffect(() => {
    if (spiderfy && Math.abs(activeZoom - spiderfy.zoom) > 0.25) {
      setSpiderfy(null);
    }
  }, [activeZoom, spiderfy]);

  // Compute rendered items: clusters, co-located groups, individual pins, and active spiderfy fan
  const computedRender = useMemo(() => {
    const zoom = fallbackMode ? fbZoom : mlView.zoom;
    const zInt = Math.max(0, Math.min(18, Math.floor(zoom)));
    let bounds = mlView.bounds;
    if (fallbackMode) {
      const ws = worldSizeAt(fbZoom);
      const cx = lngToWorldX(fbCenter.lng, ws);
      const cy = latToWorldY(fbCenter.lat, ws);
      bounds = {
        w: worldXToLng(cx - fbSize.w / 2, ws),
        e: worldXToLng(cx + fbSize.w / 2, ws),
        n: worldYToLat(Math.max(0, cy - fbSize.h / 2), ws),
        s: worldYToLat(Math.min(ws, cy + fbSize.h / 2), ws),
      };
    }

    const padLng = Math.max(0.01, (bounds.e - bounds.w) * 0.25);
    const padLat = Math.max(0.01, (bounds.n - bounds.s) * 0.25);
    const raw = clusterIndex.getClusters(
      [
        Math.max(-180, bounds.w - padLng),
        Math.max(-85, bounds.s - padLat),
        Math.min(180, bounds.e + padLng),
        Math.min(85, bounds.n + padLat),
      ],
      zInt
    );

    const clusters: {
      key: string;
      clusterId?: number;
      lat: number;
      lng: number;
      count: number;
      leaves: UnifiedPin[];
      canZoomExpand: boolean;
    }[] = [];
    const singles: UnifiedPin[] = [];
    const colocateBuckets = new Map<string, UnifiedPin[]>();

    for (const feat of raw) {
      const [lng, lat] = feat.geometry.coordinates;
      const props = feat.properties as {
        cluster?: boolean;
        cluster_id?: number;
        point_count?: number;
        pinKey?: string;
      };
      if (props.cluster && typeof props.cluster_id === 'number') {
        const leaves = clusterIndex
          .getLeaves(props.cluster_id, Infinity)
          .map((lf) => pinByKey.get(lf.properties.pinKey))
          .filter(Boolean) as UnifiedPin[];
        const clusterKey = `cl-${props.cluster_id}`;
        if (spiderfy && spiderfy.key === clusterKey) {
          continue;
        }
        const coLocated = allPointsCoLocated(leaves);
        const expZoom = clusterIndex.getClusterExpansionZoom(props.cluster_id);
        clusters.push({
          key: clusterKey,
          clusterId: props.cluster_id,
          lat,
          lng,
          count: props.point_count || leaves.length,
          leaves,
          canZoomExpand: !coLocated && expZoom <= 17 && zInt < 17,
        });
      } else if (props.pinKey) {
        const item = pinByKey.get(props.pinKey);
        if (!item) continue;
        const gk = `grp-${coordGroupKey(item.lat, item.lng)}`;
        const bucket = colocateBuckets.get(gk) || [];
        bucket.push(item);
        colocateBuckets.set(gk, bucket);
      }
    }

    for (const [gk, items] of colocateBuckets.entries()) {
      if (items.length === 1) {
        singles.push(items[0]);
      } else if (spiderfy && spiderfy.key === gk) {
        continue;
      } else {
        clusters.push({
          key: gk,
          lat: items[0].lat,
          lng: items[0].lng,
          count: items.length,
          leaves: items,
          canZoomExpand: false,
        });
      }
    }

    let spiderItems: { item: UnifiedPin; lat: number; lng: number }[] = [];
    if (spiderfy) {
      const liveItems = spiderfy.pinKeys
        .map((k) => pinByKey.get(k))
        .filter(Boolean) as UnifiedPin[];
      if (liveItems.length >= 2) {
        const pts = computeSpiderLngLat(spiderfy.centerLat, spiderfy.centerLng, liveItems.length, zoom);
        spiderItems = liveItems.map((item, idx) => ({
          item,
          lat: pts[idx].lat,
          lng: pts[idx].lng,
        }));
      }
    }

    return { clusters, singles, spiderItems };
  }, [fallbackMode, fbZoom, fbCenter, fbSize, mlView, clusterIndex, pinByKey, spiderfy]);

  // Initialize MapLibre when WebGL2 is available; fall back gracefully if GPU/WebGL2 initialization fails.
  useEffect(() => {
    if (fallbackMode || !containerRef.current || mapRef.current) return;

    let map: maplibregl.Map;
    try {
      map = new maplibregl.Map({
        container: containerRef.current,
        style: OPENFREEMAP_STYLE_URL,
        center: [36.8219, -1.2921],
        zoom: 16,
        attributionControl: false,
      });
    } catch {
      setFallbackMode(true);
      return;
    }

    map.on('error', (ev) => {
      const msg = String((ev as { error?: { message?: string } })?.error?.message || '');
      if (/webgl|gpu|context/i.test(msg)) {
        setFallbackMode(true);
      }
    });

    const syncViewState = () => {
      const b = map.getBounds();
      const box = { w: b.getWest(), s: b.getSouth(), e: b.getEast(), n: b.getNorth() };
      setMlView({ zoom: map.getZoom(), bounds: box });
      viewportCbRef.current?.(box);
      const c = map.getCenter();
      const dist = Math.hypot(c.lng - userLng, c.lat - userLat);
      setMapMoved(dist > 0.0004);
    };

    map.on('load', () => {
      styleReadyRef.current = true;
      if (!map.getSource('geofence-100m')) {
        map.addSource('geofence-100m', {
          type: 'geojson',
          data: buildCircleGeoJson(userLat, userLng, 100),
        });
        map.addLayer({
          id: 'geofence-fill',
          type: 'fill',
          source: 'geofence-100m',
          paint: { 'fill-color': '#3B82F6', 'fill-opacity': 0.08 },
        });
        map.addLayer({
          id: 'geofence-line',
          type: 'line',
          source: 'geofence-100m',
          paint: {
            'line-color': '#3B82F6',
            'line-width': 1.5,
            'line-dasharray': [3, 3],
          },
        });
      }

      if (!map.getSource('active-route')) {
        map.addSource('active-route', {
          type: 'geojson',
          data: { type: 'FeatureCollection', features: [] },
        });
        map.addLayer({
          id: 'route-core',
          type: 'line',
          source: 'active-route',
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: {
            'line-color': '#FF6B4A',
            'line-width': 4,
            'line-dasharray': [2, 2],
            'line-opacity': 0.9,
          },
        });
      }

      if (!map.getSource('spider-lines')) {
        map.addSource('spider-lines', {
          type: 'geojson',
          data: { type: 'FeatureCollection', features: [] },
        });
        map.addLayer({
          id: 'spider-lines-layer',
          type: 'line',
          source: 'spider-lines',
          layout: { 'line-cap': 'round' },
          paint: {
            'line-color': '#FFFFFF',
            'line-width': 1.5,
            'line-opacity': 0.75,
          },
        });
      }

      syncViewState();
    });

    map.on('moveend', syncViewState);
    map.on('zoomend', syncViewState);
    map.on('click', (e) => {
      const target = e.originalEvent?.target as HTMLElement | null;
      if (target && target.closest('button')) return;
      setSpiderfy(null);
    });

    mapRef.current = map;

    return () => {
      styleReadyRef.current = false;
      userMarkerRef.current?.remove();
      userMarkerRef.current = null;
      clusterMarkersRef.current.forEach((m) => m.remove());
      clusterMarkersRef.current = [];
      liveMarkerObjRef.current?.remove();
      liveMarkerObjRef.current = null;
      map.remove();
      mapRef.current = null;
    };
  }, [fallbackMode]);

  // Fallback mode: track container dimensions, auto-recenter on major GPS jump, and report viewport bounds
  useEffect(() => {
    if (!fallbackMode || !containerRef.current) return;
    const el = containerRef.current;
    const updateSize = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setFbSize({ w: rect.width, h: rect.height });
      }
    };
    updateSize();
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(updateSize);
      ro.observe(el);
      return () => ro.disconnect();
    }
    window.addEventListener('resize', updateSize);
    return () => window.removeEventListener('resize', updateSize);
  }, [fallbackMode]);

  useEffect(() => {
    if (!fallbackMode) return;
    const jumped = Math.hypot(
      userLng - lastAutoCenteredRef.current.lng,
      userLat - lastAutoCenteredRef.current.lat
    );
    if (locationOn && jumped > 0.002) {
      lastAutoCenteredRef.current = { lat: userLat, lng: userLng };
      setFbCenter({ lat: userLat, lng: userLng });
      setFbZoom(16);
      setMapMoved(false);
    }
  }, [fallbackMode, userLat, userLng, locationOn]);

  useEffect(() => {
    if (!fallbackMode) return;
    const ws = worldSizeAt(fbZoom);
    const cx = lngToWorldX(fbCenter.lng, ws);
    const cy = latToWorldY(fbCenter.lat, ws);
    const w = worldXToLng(cx - fbSize.w / 2, ws);
    const e = worldXToLng(cx + fbSize.w / 2, ws);
    const n = worldYToLat(Math.max(0, cy - fbSize.h / 2), ws);
    const s = worldYToLat(Math.min(ws, cy + fbSize.h / 2), ws);
    viewportCbRef.current?.({ w, s, e, n });
    const dist = Math.hypot(fbCenter.lng - userLng, fbCenter.lat - userLat);
    setMapMoved(dist > 0.0004);
  }, [fallbackMode, fbCenter, fbZoom, fbSize, userLat, userLng]);

  const ownRoleCode: PinRoleCode | null =
    activeRole === 'public'
      ? selfRoleCode || 'PU'
      : activeRole === 'provider'
        ? selfRoleCode || 'SP'
        : null;

  // Own marker (blue/yellow/red) + 100 m geofence + auto-recenter when real GPS moves significantly
  useEffect(() => {
    const map = mapRef.current;
    if (!map || fallbackMode) return;

    if (!userElRef.current) {
      const el = document.createElement('div');
      el.className = 'ml-user-pin';
      userElRef.current = el;
    }
    userElRef.current.className = `ml-user-pin${locationOn ? ' on' : ''}${invisible ? ' inv' : ''}${
      stage === 'search' ? ' searching' : ''
    }${activeRole === 'public' ? ' role-public' : activeRole === 'provider' ? ' role-provider' : ''}`;
    userElRef.current.title =
      ownRoleCode === 'AG'
        ? 'Agency pin (tap to view summary)'
        : activeRole === 'public'
          ? 'Public User pin (tap to view details)'
          : activeRole === 'provider'
            ? 'Service Provider pin (tap to view summary)'
            : '';
    if (ownRoleCode) {
      userElRef.current.setAttribute('aria-label', `${ROLE_FULL_NAME[ownRoleCode]}: You`);
      setPinRoleChipDom(userElRef.current, ownRoleCode);
    } else {
      delete userElRef.current.dataset.group;
      userElRef.current.removeAttribute('aria-label');
      userElRef.current.querySelector(':scope > .ml-role-chip')?.remove();
    }
    userElRef.current.onclick =
      activeRole === 'public' && onPickSelfPublic
        ? (ev) => {
            ev.stopPropagation();
            onPickSelfPublic();
          }
        : activeRole === 'provider' && onPickSelfProvider
          ? (ev) => {
              ev.stopPropagation();
              onPickSelfProvider();
            }
          : null;

    if (!userMarkerRef.current) {
      userMarkerRef.current = new maplibregl.Marker({ element: userElRef.current, anchor: 'center' })
        .setLngLat([userLng, userLat])
        .addTo(map);
    } else {
      userMarkerRef.current.setLngLat([userLng, userLat]);
    }

    const jumped = Math.hypot(
      userLng - lastAutoCenteredRef.current.lng,
      userLat - lastAutoCenteredRef.current.lat
    );
    if (locationOn && jumped > 0.002) {
      lastAutoCenteredRef.current = { lat: userLat, lng: userLng };
      map.easeTo({ center: [userLng, userLat], zoom: 16, duration: 600 });
    }

    const updateFence = () => {
      const src = map.getSource('geofence-100m') as maplibregl.GeoJSONSource | undefined;
      if (src) {
        src.setData(buildCircleGeoJson(userLat, userLng, 100));
      }
    };
    if (styleReadyRef.current) updateFence();
  }, [
    fallbackMode,
    userLat,
    userLng,
    locationOn,
    invisible,
    stage,
    activeRole,
    ownRoleCode,
    onPickSelfPublic,
    onPickSelfProvider,
  ]);

  // Arrival line (no external routing API)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || fallbackMode || !styleReadyRef.current) return;
    const src = map.getSource('active-route') as maplibregl.GeoJSONSource | undefined;
    if (!src) return;
    if (routeVisible && routeCoords.length >= 2) {
      src.setData({
        type: 'FeatureCollection',
        features: [
          {
            type: 'Feature',
            properties: {},
            geometry: { type: 'LineString', coordinates: routeCoords },
          },
        ],
      });
    } else {
      src.setData({ type: 'FeatureCollection', features: [] });
    }
  }, [fallbackMode, routeCoords, routeVisible]);

  // Render clustered, co-located, individual, and spiderfied pins + leader lines in MapLibre
  useEffect(() => {
    const map = mapRef.current;
    if (!map || fallbackMode) return;

    clusterMarkersRef.current.forEach((mk) => mk.remove());
    clusterMarkersRef.current = [];

    const createIndividualEl = (item: UnifiedPin): HTMLElement => {
      if (item.kind === 'provider') {
        const p = item.provider;
        const role = p.role || 'SP';
        const el = document.createElement('button');
        el.type = 'button';
        el.className = `ml-pin${item.selected ? ' sel' : ''}`;
        el.title = `${ROLE_FULL_NAME[role]}: ${p.n}`;
        el.setAttribute('aria-label', `${ROLE_FULL_NAME[role]}: ${p.n}`);
        el.onclick = (ev) => {
          ev.stopPropagation();
          triggerPinClick(item);
        };
        const txt = document.createElement('span');
        txt.textContent = p.i;
        el.appendChild(txt);
        if (item.selected) {
          const etaTag = document.createElement('span');
          etaTag.className = 'ml-eta';
          etaTag.textContent = `${item.etaMin} min`;
          el.appendChild(etaTag);
        }
        const dot = document.createElement('span');
        dot.className = `ml-dot${p.live && p.subscribed !== false ? ' live' : ''}`;
        el.appendChild(dot);
        appendStarBadgeDom(el, item.starCount);
        setPinRoleChipDom(el, role);
        return el;
      }

      if (item.kind === 'customer') {
        const c = item.customer;
        const el = document.createElement('button');
        el.type = 'button';
        el.className = `ml-pin cust${item.selected ? ' sel' : ''}`;
        el.title = `Public User: ${c.name}`;
        el.setAttribute('aria-label', `Public User: ${c.name}`);
        el.onclick = (ev) => {
          ev.stopPropagation();
          triggerPinClick(item);
        };
        const txt = document.createElement('span');
        txt.textContent = c.initials;
        el.appendChild(txt);
        appendStarBadgeDom(el, item.starCount);
        setPinRoleChipDom(el, 'PU');
        return el;
      }

      if (item.kind === 'nearby') {
        const u = item.user;
        const role = normalizeNearbyRole(u.role);
        const isPub = role === 'PU';
        const el = document.createElement('button');
        el.type = 'button';
        el.className = `ml-nearby-pin${isPub ? ' public-pin' : ''}`;
        el.style.position = 'relative';
        const labelName = u.name || ROLE_FULL_NAME[role];
        el.title =
          u.distanceM !== undefined
            ? `${ROLE_FULL_NAME[role]}: ${labelName} · ${u.distanceM} m away`
            : `${ROLE_FULL_NAME[role]}: ${labelName}`;
        el.setAttribute('aria-label', `${ROLE_FULL_NAME[role]}: ${labelName}`);
        el.onclick = (ev) => {
          ev.stopPropagation();
          triggerPinClick(item);
        };
        appendStarBadgeDom(el, item.starCount);
        setPinRoleChipDom(el, role);
        return el;
      }

      if (item.kind === 'agency') {
        const el = document.createElement('button');
        el.type = 'button';
        el.title = `Agency: ${item.label}`;
        el.setAttribute('aria-label', `Agency: ${item.label}`);
        el.style.cssText =
          'width:18px;height:18px;border-radius:50%;background:#2563EB;border:3px solid #fff;box-shadow:0 0 0 2px rgba(37,99,235,.45);padding:0;cursor:pointer;position:relative;';
        el.onclick = (ev) => {
          ev.stopPropagation();
          triggerPinClick(item);
        };
        appendStarBadgeDom(el, item.starCount);
        setPinRoleChipDom(el, 'AG');
        return el;
      }

      if (item.kind === 'global') {
        const pin = item.globalPin;
        const role: PinRoleCode =
          pin.role === 'AG'
            ? 'AG'
            : pin.role === 'SP' || pin.kind === 'provider'
              ? 'SP'
              : 'PU';
        const el = document.createElement('button');
        el.type = 'button';
        el.className = `ml-global-pin ${role.toLowerCase()}`;
        el.dataset.group = role;
        el.title = `${ROLE_FULL_NAME[role]}: ${pin.name}${pin.online ? '' : ' (offline)'}`;
        el.setAttribute('aria-label', `${ROLE_FULL_NAME[role]}: ${pin.name}`);
        el.style.filter = pin.online ? 'none' : 'opacity(0.5)';
        el.textContent = role;
        el.onclick = (ev) => {
          ev.stopPropagation();
          triggerPinClick(item);
        };
        appendStarBadgeDom(el, item.starCount);
        return el;
      }

      const el = document.createElement('div');
      el.className = 'ml-pin req';
      el.title = `Public User: ${item.req.n}`;
      el.setAttribute('aria-label', `Public User: ${item.req.n}`);
      const txt = document.createElement('span');
      txt.textContent = item.req.i;
      el.appendChild(txt);
      setPinRoleChipDom(el, 'PU');
      return el;
    };

    // 1. Cluster bubbles (role label appended when all pins share one role)
    for (const cl of computedRender.clusters) {
      const roleTag = singleClusterRole(cl.leaves);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `ml-cluster ${clusterTierClass(cl.count)}${roleTag ? ' has-role' : ''}`;
      btn.textContent = roleTag ? `${cl.count} ${roleTag}` : String(cl.count);
      if (roleTag) btn.dataset.group = roleTag;
      btn.setAttribute(
        'aria-label',
        roleTag ? `${cl.count} ${ROLE_FULL_NAME[roleTag]} pins in cluster` : `${cl.count} pins in cluster`
      );
      btn.title = cl.canZoomExpand ? `Zoom into ${cl.count} pins` : `Expand ${cl.count} co-located pins`;
      btn.onclick = (ev) => {
        ev.stopPropagation();
        if (cl.canZoomExpand && typeof cl.clusterId === 'number') {
          const nextZoom = Math.min(18, clusterIndex.getClusterExpansionZoom(cl.clusterId));
          setSpiderfy(null);
          map.flyTo({ center: [cl.lng, cl.lat], zoom: nextZoom, duration: 420 });
        } else {
          setSpiderfy({
            key: cl.key,
            centerLat: cl.lat,
            centerLng: cl.lng,
            zoom: map.getZoom(),
            pinKeys: cl.leaves.map((lf) => lf.pinKey),
          });
        }
      };
      clusterMarkersRef.current.push(
        new maplibregl.Marker({ element: btn, anchor: 'center' }).setLngLat([cl.lng, cl.lat]).addTo(map)
      );
    }

    // 2. Individual pins
    for (const item of computedRender.singles) {
      const el = createIndividualEl(item);
      clusterMarkersRef.current.push(
        new maplibregl.Marker({ element: el, anchor: 'center' })
          .setLngLat([item.lng, item.lat])
          .addTo(map)
      );
    }

    // 3. Spiderfied center collapse dot + fanned-out pins + leader lines
    if (spiderfy && computedRender.spiderItems.length >= 2) {
      const hub = document.createElement('button');
      hub.type = 'button';
      hub.title = 'Collapse expanded pins';
      hub.setAttribute('aria-label', 'Collapse expanded pins');
      hub.style.cssText =
        'width:14px;height:14px;border-radius:50%;background:#151922;border:2px solid #FFFFFF;padding:0;cursor:pointer;z-index:2;';
      hub.onclick = (ev) => {
        ev.stopPropagation();
        setSpiderfy(null);
      };
      clusterMarkersRef.current.push(
        new maplibregl.Marker({ element: hub, anchor: 'center' })
          .setLngLat([spiderfy.centerLng, spiderfy.centerLat])
          .addTo(map)
      );

      for (const sp of computedRender.spiderItems) {
        const el = createIndividualEl(sp.item);
        clusterMarkersRef.current.push(
          new maplibregl.Marker({ element: el, anchor: 'center' })
            .setLngLat([sp.lng, sp.lat])
            .addTo(map)
        );
      }

      if (styleReadyRef.current) {
        const src = map.getSource('spider-lines') as maplibregl.GeoJSONSource | undefined;
        src?.setData({
          type: 'FeatureCollection',
          features: computedRender.spiderItems.map((sp) => ({
            type: 'Feature',
            properties: {},
            geometry: {
              type: 'LineString',
              coordinates: [
                [spiderfy.centerLng, spiderfy.centerLat],
                [sp.lng, sp.lat],
              ],
            },
          })),
        });
      }
    } else if (styleReadyRef.current) {
      const src = map.getSource('spider-lines') as maplibregl.GeoJSONSource | undefined;
      src?.setData({ type: 'FeatureCollection', features: [] });
    }
  }, [fallbackMode, computedRender, clusterIndex, spiderfy, triggerPinClick]);

  // Moving arrival marker
  useEffect(() => {
    const map = mapRef.current;
    if (!map || fallbackMode) return;

    if (!liveMarker) {
      liveMarkerObjRef.current?.remove();
      liveMarkerObjRef.current = null;
      return;
    }

    const el = document.createElement('div');
    el.className = liveMarker.label ? 'ml-car' : 'ml-user-pin on';
    if (liveMarker.label) {
      if (stage === 'arrive' && currentProvider) {
        const tag = document.createElement('span');
        tag.className = 'ml-car-eta';
        tag.textContent = `${liveMarker.label} · ${etaText}`;
        el.appendChild(tag);
      }
      const body = document.createElement('div');
      body.className = 'ml-car-body';
      body.style.transform = `rotate(${liveMarker.angleDeg ?? 0}deg)`;
      el.appendChild(body);
    }

    if (liveMarkerObjRef.current) {
      liveMarkerObjRef.current.remove();
    }
    liveMarkerObjRef.current = new maplibregl.Marker({ element: el, anchor: 'center' })
      .setLngLat([liveMarker.lng, liveMarker.lat])
      .addTo(map);
  }, [fallbackMode, liveMarker, stage, currentProvider, etaText]);

  // Projection helpers for the 2D fallback map
  const ws = worldSizeAt(fbZoom);
  const centerWorldX = lngToWorldX(fbCenter.lng, ws);
  const centerWorldY = latToWorldY(fbCenter.lat, ws);
  const project = (lat: number, lng: number) => ({
    x: fbSize.w / 2 + (lngToWorldX(lng, ws) - centerWorldX),
    y: fbSize.h / 2 + (latToWorldY(lat, ws) - centerWorldY),
  });

  const metersPerPixel =
    (156543.03392 * Math.cos((userLat * Math.PI) / 180)) / Math.pow(2, fbZoom);
  const geofencePx = Math.max(8, 100 / metersPerPixel);
  const userPos = project(userLat, userLng);

  const handleZoomIn = () => {
    setSpiderfy(null);
    if (fallbackMode) {
      setFbZoom((z) => Math.min(19, z + 1));
    } else {
      mapRef.current?.zoomIn({ duration: 250 });
    }
  };

  const handleZoomOut = () => {
    setSpiderfy(null);
    if (fallbackMode) {
      setFbZoom((z) => Math.max(2, z - 1));
    } else {
      mapRef.current?.zoomOut({ duration: 250 });
    }
  };

  const handleRecenter = () => {
    setSpiderfy(null);
    if (fallbackMode) {
      setFbCenter({ lat: userLat, lng: userLng });
      setFbZoom(16);
      setMapMoved(false);
    } else {
      mapRef.current?.flyTo({ center: [userLng, userLat], zoom: 16, duration: 400 });
      setMapMoved(false);
    }
  };

  const renderFallbackPin = (item: UnifiedPin, lat: number, lng: number, extraKey = '') => {
    const pos = project(lat, lng);
    const key = `${item.pinKey}${extraKey}`;
    if (item.kind === 'provider') {
      const p = item.provider;
      const role = p.role || 'SP';
      return (
        <button
          key={key}
          type="button"
          className={`ml-pin${item.selected ? ' sel' : ''}`}
          data-group={role}
          title={`${ROLE_FULL_NAME[role]}: ${p.n}`}
          aria-label={`${ROLE_FULL_NAME[role]}: ${p.n}`}
          onClick={(e) => {
            e.stopPropagation();
            triggerPinClick(item);
          }}
          style={{
            position: 'absolute',
            left: `${pos.x}px`,
            top: `${pos.y}px`,
            transform: 'translate(-50%, -50%)',
          }}
        >
          <span>{p.i}</span>
          {item.selected && <span className="ml-eta">{item.etaMin} min</span>}
          <span className={`ml-dot${p.live && p.subscribed !== false ? ' live' : ''}`} />
          <StarBadgeReact count={item.starCount} />
          <PinRoleChipReact role={role} />
        </button>
      );
    }
    if (item.kind === 'customer') {
      const c = item.customer;
      return (
        <button
          key={key}
          type="button"
          className={`ml-pin cust${item.selected ? ' sel' : ''}`}
          data-group="PU"
          title={`Public User: ${c.name}`}
          aria-label={`Public User: ${c.name}`}
          onClick={(e) => {
            e.stopPropagation();
            triggerPinClick(item);
          }}
          style={{
            position: 'absolute',
            left: `${pos.x}px`,
            top: `${pos.y}px`,
            transform: 'translate(-50%, -50%)',
          }}
        >
          <span>{c.initials}</span>
          <StarBadgeReact count={item.starCount} />
          <PinRoleChipReact role="PU" />
        </button>
      );
    }
    if (item.kind === 'nearby') {
      const u = item.user;
      const role = normalizeNearbyRole(u.role);
      const isPub = role === 'PU';
      const labelName = u.name || ROLE_FULL_NAME[role];
      return (
        <button
          key={key}
          type="button"
          className={`ml-nearby-pin${isPub ? ' public-pin' : ''}`}
          data-group={role}
          title={
            u.distanceM !== undefined
              ? `${ROLE_FULL_NAME[role]}: ${labelName} · ${u.distanceM} m away`
              : `${ROLE_FULL_NAME[role]}: ${labelName}`
          }
          aria-label={`${ROLE_FULL_NAME[role]}: ${labelName}`}
          onClick={(e) => {
            e.stopPropagation();
            triggerPinClick(item);
          }}
          style={{
            position: 'absolute',
            left: `${pos.x}px`,
            top: `${pos.y}px`,
            transform: 'translate(-50%, -50%)',
            zIndex: 3,
          }}
        >
          <StarBadgeReact count={item.starCount} />
          <PinRoleChipReact role={role} />
        </button>
      );
    }
    if (item.kind === 'agency') {
      return (
        <button
          key={key}
          type="button"
          data-group="AG"
          title={`Agency: ${item.label}`}
          aria-label={`Agency: ${item.label}`}
          onClick={(e) => {
            e.stopPropagation();
            triggerPinClick(item);
          }}
          style={{
            position: 'absolute',
            left: `${pos.x}px`,
            top: `${pos.y}px`,
            transform: 'translate(-50%, -50%)',
            width: '18px',
            height: '18px',
            borderRadius: '50%',
            background: '#2563EB',
            border: '3px solid #fff',
            boxShadow: '0 0 0 2px rgba(37,99,235,.45)',
            padding: 0,
            cursor: 'pointer',
            zIndex: 4,
          }}
        >
          <StarBadgeReact count={item.starCount} />
          <PinRoleChipReact role="AG" />
        </button>
      );
    }
    if (item.kind === 'global') {
      const pin = item.globalPin;
      const role: PinRoleCode =
        pin.role === 'AG'
          ? 'AG'
          : pin.role === 'SP' || pin.kind === 'provider'
            ? 'SP'
            : 'PU';
      return (
        <button
          key={key}
          type="button"
          className={`ml-global-pin ${role.toLowerCase()}`}
          data-group={role}
          title={`${ROLE_FULL_NAME[role]}: ${pin.name}${pin.online ? '' : ' (offline)'}`}
          aria-label={`${ROLE_FULL_NAME[role]}: ${pin.name}`}
          onClick={(e) => {
            e.stopPropagation();
            triggerPinClick(item);
          }}
          style={{
            position: 'absolute',
            left: `${pos.x}px`,
            top: `${pos.y}px`,
            transform: 'translate(-50%, -50%)',
            filter: pin.online ? 'none' : 'opacity(0.5)',
            zIndex: 2,
          }}
        >
          <span>{role}</span>
          <StarBadgeReact count={item.starCount} />
        </button>
      );
    }
    return (
      <div
        key={key}
        className="ml-pin req"
        data-group="PU"
        title={`Public User: ${item.req.n}`}
        aria-label={`Public User: ${item.req.n}`}
        style={{
          position: 'absolute',
          left: `${pos.x}px`,
          top: `${pos.y}px`,
          transform: 'translate(-50%, -50%)',
        }}
      >
        <span>{item.req.i}</span>
        <PinRoleChipReact role="PU" />
      </div>
    );
  };

  return (
    <>
      {!fallbackMode ? (
        <div ref={containerRef} id="map-canvas" style={{ width: '100%', height: '100%' }} />
      ) : (
        <div
          ref={containerRef}
          id="map-canvas"
          onPointerDown={(e) => {
            if ((e.target as HTMLElement).closest('button')) return;
            dragRef.current = {
              x: e.clientX,
              y: e.clientY,
              startCenterX: centerWorldX,
              startCenterY: centerWorldY,
              moved: false,
            };
          }}
          onPointerMove={(e) => {
            if (!dragRef.current) return;
            const dx = e.clientX - dragRef.current.x;
            const dy = e.clientY - dragRef.current.y;
            if (Math.hypot(dx, dy) > 4) dragRef.current.moved = true;
            const nextLat = worldYToLat(
              Math.max(0, Math.min(ws, dragRef.current.startCenterY - dy)),
              ws
            );
            const nextLng = worldXToLng(dragRef.current.startCenterX - dx, ws);
            setFbCenter({ lat: nextLat, lng: nextLng });
          }}
          onPointerUp={() => {
            if (dragRef.current && !dragRef.current.moved) {
              setSpiderfy(null);
            }
            dragRef.current = null;
          }}
          onPointerCancel={() => {
            dragRef.current = null;
          }}
          onWheel={(e) => {
            setSpiderfy(null);
            setFbZoom((z) => Math.max(2, Math.min(19, z + (e.deltaY < 0 ? 1 : -1))));
          }}
          style={{
            width: '100%',
            height: '100%',
            position: 'relative',
            overflow: 'hidden',
            backgroundColor: '#151922',
            backgroundImage:
              'linear-gradient(to right, rgba(255,255,255,0.04) 1px, transparent 1px), linear-gradient(to bottom, rgba(255,255,255,0.04) 1px, transparent 1px), linear-gradient(to right, rgba(37,244,238,0.04) 1px, transparent 1px), linear-gradient(to bottom, rgba(254,44,85,0.04) 1px, transparent 1px)',
            backgroundSize: '36px 36px, 36px 36px, 144px 144px, 144px 144px',
            backgroundPosition: `${-centerWorldX % 36}px ${-centerWorldY % 36}px`,
            touchAction: 'none',
            userSelect: 'none',
            cursor: 'grab',
          }}
        >
          {/* 100 m geofence ring, optional active route & spiderfy leader lines */}
          <svg
            width={fbSize.w}
            height={fbSize.h}
            style={{ position: 'absolute', inset: 0, pointerEvents: 'none', zIndex: 2 }}
          >
            <circle
              cx={userPos.x}
              cy={userPos.y}
              r={geofencePx}
              fill="rgba(59,130,246,0.08)"
              stroke="#3B82F6"
              strokeWidth="1.5"
              strokeDasharray="4 4"
            />
            {routeVisible && routeCoords.length >= 2 && (
              <polyline
                fill="none"
                stroke="#FF6B4A"
                strokeWidth="4"
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeDasharray="4 4"
                points={routeCoords
                  .map(([lng, lat]) => {
                    const pt = project(lat, lng);
                    return `${pt.x},${pt.y}`;
                  })
                  .join(' ')}
              />
            )}
            {spiderfy &&
              computedRender.spiderItems.length >= 2 &&
              computedRender.spiderItems.map((sp) => {
                const cPt = project(spiderfy.centerLat, spiderfy.centerLng);
                const pPt = project(sp.lat, sp.lng);
                return (
                  <line
                    key={`line-${sp.item.pinKey}`}
                    x1={cPt.x}
                    y1={cPt.y}
                    x2={pPt.x}
                    y2={pPt.y}
                    stroke="rgba(255,255,255,0.75)"
                    strokeWidth="1.5"
                  />
                );
              })}
          </svg>

          {/* Own pin */}
          <div
            style={{
              position: 'absolute',
              left: `${userPos.x}px`,
              top: `${userPos.y}px`,
              transform: 'translate(-50%, -50%)',
              zIndex: 4,
            }}
          >
            <div
              className={`ml-user-pin${locationOn ? ' on' : ''}${invisible ? ' inv' : ''}${
                stage === 'search' ? ' searching' : ''
              }${
                activeRole === 'public'
                  ? ' role-public'
                  : activeRole === 'provider'
                    ? ' role-provider'
                    : ''
              }`}
              data-group={ownRoleCode ?? undefined}
              aria-label={ownRoleCode ? `${ROLE_FULL_NAME[ownRoleCode]}: You` : undefined}
              title={
                ownRoleCode === 'AG'
                  ? 'Agency pin (tap to view summary)'
                  : activeRole === 'public'
                    ? 'Public User pin (tap to view details)'
                    : activeRole === 'provider'
                      ? 'Service Provider pin (tap to view summary)'
                      : ''
              }
              onClick={
                activeRole === 'public' && onPickSelfPublic
                  ? () => onPickSelfPublic()
                  : activeRole === 'provider' && onPickSelfProvider
                    ? () => onPickSelfProvider()
                    : undefined
              }
            >
              {ownRoleCode && <PinRoleChipReact role={ownRoleCode} />}
            </div>
          </div>

          {/* Cluster bubbles */}
          {computedRender.clusters.map((cl) => {
            const pos = project(cl.lat, cl.lng);
            const roleTag = singleClusterRole(cl.leaves);
            return (
              <button
                key={cl.key}
                type="button"
                className={`ml-cluster ${clusterTierClass(cl.count)}${roleTag ? ' has-role' : ''}`}
                data-group={roleTag ?? undefined}
                aria-label={
                  roleTag
                    ? `${cl.count} ${ROLE_FULL_NAME[roleTag]} pins in cluster`
                    : `${cl.count} pins in cluster`
                }
                title={
                  cl.canZoomExpand
                    ? `Zoom into ${cl.count} pins`
                    : `Expand ${cl.count} co-located pins`
                }
                onClick={(e) => {
                  e.stopPropagation();
                  if (cl.canZoomExpand && typeof cl.clusterId === 'number') {
                    const nextZoom = Math.min(18, clusterIndex.getClusterExpansionZoom(cl.clusterId));
                    setSpiderfy(null);
                    setFbCenter({ lat: cl.lat, lng: cl.lng });
                    setFbZoom(nextZoom);
                  } else {
                    setSpiderfy({
                      key: cl.key,
                      centerLat: cl.lat,
                      centerLng: cl.lng,
                      zoom: fbZoom,
                      pinKeys: cl.leaves.map((lf) => lf.pinKey),
                    });
                  }
                }}
                style={{
                  position: 'absolute',
                  left: `${pos.x}px`,
                  top: `${pos.y}px`,
                  transform: 'translate(-50%, -50%)',
                }}
              >
                {roleTag ? `${cl.count} ${roleTag}` : cl.count}
              </button>
            );
          })}

          {/* Individual unclustered pins */}
          {computedRender.singles.map((item) => renderFallbackPin(item, item.lat, item.lng))}

          {/* Active spiderfied pins + center collapse handle */}
          {spiderfy && computedRender.spiderItems.length >= 2 && (() => {
            const hubPos = project(spiderfy.centerLat, spiderfy.centerLng);
            return (
              <>
                <button
                  type="button"
                  title="Collapse expanded pins"
                  aria-label="Collapse expanded pins"
                  onClick={(e) => {
                    e.stopPropagation();
                    setSpiderfy(null);
                  }}
                  style={{
                    position: 'absolute',
                    left: `${hubPos.x}px`,
                    top: `${hubPos.y}px`,
                    transform: 'translate(-50%, -50%)',
                    width: '14px',
                    height: '14px',
                    borderRadius: '50%',
                    background: '#151922',
                    border: '2px solid #FFFFFF',
                    padding: 0,
                    cursor: 'pointer',
                    zIndex: 2,
                  }}
                />
                {computedRender.spiderItems.map((sp) =>
                  renderFallbackPin(sp.item, sp.lat, sp.lng, '-spider')
                )}
              </>
            );
          })()}

          {/* Moving arrival marker */}
          {liveMarker && (() => {
            const pos = project(liveMarker.lat, liveMarker.lng);
            return (
              <div
                className={liveMarker.label ? 'ml-car' : 'ml-user-pin on'}
                style={{
                  position: 'absolute',
                  left: `${pos.x}px`,
                  top: `${pos.y}px`,
                  transform: 'translate(-50%, -50%)',
                  zIndex: 5,
                }}
              >
                {liveMarker.label && (
                  <>
                    {stage === 'arrive' && currentProvider && (
                      <span className="ml-car-eta">
                        {liveMarker.label} · {etaText}
                      </span>
                    )}
                    <div
                      className="ml-car-body"
                      style={{ transform: `rotate(${liveMarker.angleDeg ?? 0}deg)` }}
                    />
                  </>
                )}
              </div>
            );
          })()}
        </div>
      )}

      <div className="ml-scale">{fallbackMode ? '100 m · 2D Map' : '100 m · OpenFreeMap'}</div>
      <div
        style={{
          position: 'absolute',
          right: '12px',
          bottom: '72px',
          display: 'flex',
          flexDirection: 'column',
          gap: '4px',
          zIndex: 5,
        }}
      >
        {[
          { label: 'Zoom in', sym: '+', fn: handleZoomIn },
          { label: 'Zoom out', sym: '\u2212', fn: handleZoomOut },
        ].map((b) => (
          <button
            key={b.label}
            type="button"
            aria-label={b.label}
            onClick={b.fn}
            style={{
              width: '30px',
              height: '30px',
              borderRadius: '9px',
              border: '1px solid rgba(255,255,255,0.14)',
              background: 'rgba(21,25,34,0.78)',
              color: '#fff',
              fontSize: '18px',
              fontWeight: 700,
              lineHeight: 1,
              cursor: 'pointer',
              padding: 0,
            }}
          >
            {b.sym}
          </button>
        ))}
      </div>
      {mapMoved && (
        <button
          type="button"
          className="pill"
          onClick={handleRecenter}
          style={{
            position: 'absolute',
            right: '12px',
            bottom: '34px',
            padding: '7px 12px',
            fontSize: '12px',
            zIndex: 5,
          }}
          aria-label="Recenter map"
        >
          ⌖ Center
        </button>
      )}
    </>
  );
}
