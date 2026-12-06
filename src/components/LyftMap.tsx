import React, { useEffect, useRef, useState } from 'react';
import * as maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';

maplibregl.setWorkerUrl('/maplibre-gl-worker.mjs');

export const OPENFREEMAP_STYLE_URL = 'https://tiles.openfreemap.org/styles/liberty';
export const NAIROBI_CENTER = { lat: -1.2921, lng: 36.8219 };

export interface GlobalPin {
  key: string;
  kind: 'public' | 'provider';
  id: string | number;
  name: string;
  trade?: string;
  lat: number;
  lng: number;
  online: boolean;
}

export interface MapAgency {
  id: number;
  name: string;
  lat: number;
  lng: number;
  branches: { label: string; lat: number; lng: number }[];
}

export interface MapProvider {
  id: number;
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
}

export interface MapCustomer {
  id: string;
  name: string;
  initials: string;
  distanceM: number;
  lat: number;
  lng: number;
  revealPhone?: boolean;
  phone?: string | null;
  wantedService?: string;
  proposedPrice?: number | null;
}

export interface MapRequest {
  id: string;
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
}

interface LyftMapProps {
  isSignedIn: boolean;
  activeRole: 'public' | 'provider' | 'admin';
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

export function LyftMap({
  isSignedIn,
  activeRole,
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
  const nearbyMarkersRef = useRef<Map<string, maplibregl.Marker>>(new Map());
  const providerMarkersRef = useRef<Map<number, { marker: maplibregl.Marker; el: HTMLButtonElement }>>(
    new Map()
  );
  const staticMarkersRef = useRef<maplibregl.Marker[]>([]);
  const agencyMarkersRef = useRef<maplibregl.Marker[]>([]);
  const globalMarkersRef = useRef<maplibregl.Marker[]>([]);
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
  const dragRef = useRef<{ x: number; y: number; startCenterX: number; startCenterY: number } | null>(null);

  const [mapMoved, setMapMoved] = useState(false);

  const browseMap = stage === 'home' || stage === 'profile' || stage === 'order';
  const currentProvider = providers[selectedIndex] || providers[0];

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
    });

    map.on('moveend', () => {
      const c = map.getCenter();
      const dist = Math.hypot(c.lng - userLng, c.lat - userLat);
      setMapMoved(dist > 0.0004);
    });

    mapRef.current = map;
    const reportViewport = () => {
      const b = map.getBounds();
      viewportCbRef.current?.({ w: b.getWest(), s: b.getSouth(), e: b.getEast(), n: b.getNorth() });
    };
    map.on('moveend', reportViewport);
    map.once('load', reportViewport);

    return () => {
      styleReadyRef.current = false;
      userMarkerRef.current?.remove();
      userMarkerRef.current = null;
      nearbyMarkersRef.current.forEach((m) => m.remove());
      nearbyMarkersRef.current.clear();
      providerMarkersRef.current.forEach(({ marker }) => marker.remove());
      providerMarkersRef.current.clear();
      staticMarkersRef.current.forEach((m) => m.remove());
      staticMarkersRef.current = [];
      agencyMarkersRef.current.forEach((m) => m.remove());
      agencyMarkersRef.current = [];
      globalMarkersRef.current.forEach((m) => m.remove());
      globalMarkersRef.current = [];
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

  // Own marker (blue) + 100 m geofence + auto-recenter when real GPS moves significantly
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
      activeRole === 'public'
        ? 'Public user pin (tap to view details)'
        : activeRole === 'provider'
          ? 'Service provider pin (tap to view summary)'
          : '';
    userElRef.current.onclick =
      activeRole === 'public' && onPickSelfPublic
        ? () => onPickSelfPublic()
        : activeRole === 'provider' && onPickSelfProvider
          ? () => onPickSelfProvider()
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
    onPickSelfPublic,
    onPickSelfProvider,
  ]);

  // Nearby live Socket.io markers (red = provider, yellow = public user) — clickable to open summary modal
  useEffect(() => {
    const map = mapRef.current;
    if (!map || fallbackMode) return;

    const currentMap = nearbyMarkersRef.current;
    const activeIds = new Set(isSignedIn ? nearbyUsers.map((u) => u.id) : []);

    for (const [id, marker] of currentMap.entries()) {
      if (!activeIds.has(id)) {
        marker.remove();
        currentMap.delete(id);
      }
    }

    if (!isSignedIn) return;

    for (const u of nearbyUsers) {
      const isPub = u.role === 'public' || u.role === 'rider';
      const nextClass = `ml-nearby-pin${isPub ? ' public-pin' : ''}`;
      const existing = currentMap.get(u.id);
      if (existing) {
        const el = existing.getElement();
        el.className = nextClass;
        el.onclick = () => onPickNearbyDot?.(u);
        existing.setLngLat([u.lng, u.lat]);
      } else {
        const el = document.createElement('button');
        el.type = 'button';
        el.className = nextClass;
        el.title =
          u.distanceM !== undefined
            ? `${isPub ? 'Public user' : 'Service provider'} · ${u.distanceM} m away`
            : isPub
              ? 'Public user'
              : 'Service provider';
        el.onclick = () => onPickNearbyDot?.(u);
        const marker = new maplibregl.Marker({ element: el, anchor: 'center' })
          .setLngLat([u.lng, u.lat])
          .addTo(map);
        currentMap.set(u.id, marker);
      }
    }
  }, [fallbackMode, nearbyUsers, isSignedIn, onPickNearbyDot]);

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

  // Agency pins (BLUE): main branch + each additional branch. Only published agencies are sent by the server.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || fallbackMode) return;
    agencyMarkersRef.current.forEach((mk) => mk.remove());
    agencyMarkersRef.current = [];
    if (!isSignedIn || !agencies) return;
    for (const a of agencies) {
      const points = [
        { lat: a.lat, lng: a.lng, label: a.name },
        ...a.branches.map((b) => ({ lat: b.lat, lng: b.lng, label: `${a.name} · ${b.label}` })),
      ];
      for (const pt of points) {
        const el = document.createElement('button');
        el.type = 'button';
        el.title = pt.label;
        el.setAttribute('aria-label', `Agency: ${pt.label}`);
        el.style.cssText =
          'width:18px;height:18px;border-radius:50%;background:#2563EB;border:3px solid #fff;box-shadow:0 0 0 2px rgba(37,99,235,.45);padding:0;cursor:pointer;';
        el.onclick = () => onPickAgency?.(a.id);
        agencyMarkersRef.current.push(
          new maplibregl.Marker({ element: el, anchor: 'center' }).setLngLat([pt.lng, pt.lat]).addTo(map)
        );
      }
    }
  }, [fallbackMode, agencies, isSignedIn, tab, activeRole, onPickAgency]);

  // Global public map pins (every registered participant with an active subscription, online or offline)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || fallbackMode) return;
    globalMarkersRef.current.forEach((mk) => mk.remove());
    globalMarkersRef.current = [];
    if (!isSignedIn || !globalPins) return;
    const providerIds = new Set(providers.map((p) => String(p.id)));
    const nearbyUserIds = new Set(nearbyUsers.map((u) => u.userId).filter(Boolean) as string[]);
    for (const pin of globalPins) {
      if (pin.kind === 'provider' && providerIds.has(String(pin.id))) continue;
      if (pin.kind === 'public' && nearbyUserIds.has(String(pin.id))) continue;
      const el = document.createElement('button');
      el.type = 'button';
      el.title = `${pin.name}${pin.online ? '' : ' (offline)'}`;
      el.setAttribute('aria-label', `${pin.kind === 'provider' ? 'Service provider' : 'User'}: ${pin.name}`);
      const color = pin.kind === 'provider' ? '#FE2C55' : '#FFC107';
      el.style.cssText = `width:13px;height:13px;border-radius:50%;background:${color};border:2px solid #fff;padding:0;cursor:pointer;filter:opacity(${pin.online ? 1 : 0.5});`;
      el.onclick = () => onPickGlobalPin?.(pin);
      globalMarkersRef.current.push(
        new maplibregl.Marker({ element: el, anchor: 'center' }).setLngLat([pin.lng, pin.lat]).addTo(map)
      );
    }
  }, [fallbackMode, globalPins, providers, nearbyUsers, isSignedIn, onPickGlobalPin]);

  // Interactive provider/customer profile markers for PopApp screens (smooth position updates)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || fallbackMode) return;

    staticMarkersRef.current.forEach((m) => m.remove());
    staticMarkersRef.current = [];

    const provMap = providerMarkersRef.current;
    const activeProvIds = new Set<number>();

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

        activeProvIds.add(p.id);
        const sel = i === selectedIndex && browseMap && activeRole === 'public';
        const pinEta = Math.max(1, Math.round(p.d / 10));

        const existing = provMap.get(p.id);
        if (existing) {
          existing.el.className = `ml-pin${sel ? ' sel' : ''}`;
          existing.el.onclick = () => onPickProvider(i);
          existing.el.replaceChildren();
          if (sel) {
            const etaTag = document.createElement('span');
            etaTag.className = 'ml-eta';
            etaTag.textContent = `${pinEta} min`;
            existing.el.appendChild(etaTag);
          }
          const txt = document.createElement('span');
          txt.textContent = p.i;
          existing.el.appendChild(txt);
          const dot = document.createElement('span');
          dot.className = `ml-dot${p.live && p.subscribed !== false ? ' live' : ''}`;
          existing.el.appendChild(dot);
          existing.marker.setLngLat([p.lng, p.lat]);
        } else {
          const el = document.createElement('button');
          el.type = 'button';
          el.className = `ml-pin${sel ? ' sel' : ''}`;
          el.onclick = () => onPickProvider(i);

          if (sel) {
            const etaTag = document.createElement('span');
            etaTag.className = 'ml-eta';
            etaTag.textContent = `${pinEta} min`;
            el.appendChild(etaTag);
          }

          const txt = document.createElement('span');
          txt.textContent = p.i;
          el.appendChild(txt);

          const dot = document.createElement('span');
          dot.className = `ml-dot${p.live && p.subscribed !== false ? ' live' : ''}`;
          el.appendChild(dot);

          const marker = new maplibregl.Marker({ element: el, anchor: 'center' })
            .setLngLat([p.lng, p.lat])
            .addTo(map);
          provMap.set(p.id, { marker, el });
        }
      });
    }

    for (const [id, entry] of provMap.entries()) {
      if (!activeProvIds.has(id)) {
        entry.marker.remove();
        provMap.delete(id);
      }
    }

    if (isSignedIn) {
      nearbyCustomers.forEach((c) => {
        const sel = selectedCustomerId === c.id;
        const el = document.createElement('button');
        el.type = 'button';
        el.className = `ml-pin cust${sel ? ' sel' : ''}`;
        el.onclick = () => onPickCustomer(c);
        const txt = document.createElement('span');
        txt.textContent = c.initials;
        el.appendChild(txt);

        staticMarkersRef.current.push(
          new maplibregl.Marker({ element: el, anchor: 'center' })
            .setLngLat([c.lng, c.lat])
            .addTo(map)
        );
      });
    }

    if (activeRole === 'provider' && tab === 'home' && locationOn && providerSubscribed) {
      providerRequests.forEach((q, i) => {
        const angle = i * 2.4 + 0.8;
        const rLat = userLat + (Math.sin(angle) * 55) / 111320;
        const rLng = userLng + (Math.cos(angle) * 55) / (111320 * Math.cos((userLat * Math.PI) / 180));
        const el = document.createElement('div');
        el.className = 'ml-pin req';
        el.textContent = q.i;
        staticMarkersRef.current.push(
          new maplibregl.Marker({ element: el, anchor: 'center' })
            .setLngLat([rLng, rLat])
            .addTo(map)
        );
      });
    }
  }, [
    fallbackMode,
    isSignedIn,
    activeRole,
    tab,
    stage,
    mode,
    userLat,
    userLng,
    locationOn,
    providerSubscribed,
    providers,
    nearbyCustomers,
    selectedCustomerId,
    selectedIndex,
    query,
    providerRequests,
    browseMap,
    onPickCustomer,
    onPickProvider,
  ]);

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
  const qLower = query.trim().toLowerCase();
  const providerIdSet = new Set(providers.map((p) => String(p.id)));
  const nearbyUserIdSet = new Set(nearbyUsers.map((u) => u.userId).filter(Boolean) as string[]);

  const handleZoomIn = () => {
    if (fallbackMode) {
      setFbZoom((z) => Math.min(19, z + 1));
    } else {
      mapRef.current?.zoomIn({ duration: 250 });
    }
  };

  const handleZoomOut = () => {
    if (fallbackMode) {
      setFbZoom((z) => Math.max(2, z - 1));
    } else {
      mapRef.current?.zoomOut({ duration: 250 });
    }
  };

  const handleRecenter = () => {
    if (fallbackMode) {
      setFbCenter({ lat: userLat, lng: userLng });
      setFbZoom(16);
      setMapMoved(false);
    } else {
      mapRef.current?.flyTo({ center: [userLng, userLat], zoom: 16, duration: 400 });
      setMapMoved(false);
    }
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
            };
          }}
          onPointerMove={(e) => {
            if (!dragRef.current) return;
            const dx = e.clientX - dragRef.current.x;
            const dy = e.clientY - dragRef.current.y;
            const nextLat = worldYToLat(
              Math.max(0, Math.min(ws, dragRef.current.startCenterY - dy)),
              ws
            );
            const nextLng = worldXToLng(dragRef.current.startCenterX - dx, ws);
            setFbCenter({ lat: nextLat, lng: nextLng });
          }}
          onPointerUp={() => {
            dragRef.current = null;
          }}
          onPointerCancel={() => {
            dragRef.current = null;
          }}
          onWheel={(e) => {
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
          {/* 100 m geofence ring & optional active route */}
          <svg
            width={fbSize.w}
            height={fbSize.h}
            style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}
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
              title={
                activeRole === 'public'
                  ? 'Public user pin (tap to view details)'
                  : activeRole === 'provider'
                    ? 'Service provider pin (tap to view summary)'
                    : ''
              }
              onClick={
                activeRole === 'public' && onPickSelfPublic
                  ? () => onPickSelfPublic()
                  : activeRole === 'provider' && onPickSelfProvider
                    ? () => onPickSelfProvider()
                    : undefined
              }
            />
          </div>

          {/* Global public map pins */}
          {isSignedIn &&
            (globalPins || []).map((pin) => {
              if (pin.kind === 'provider' && providerIdSet.has(String(pin.id))) return null;
              if (pin.kind === 'public' && nearbyUserIdSet.has(String(pin.id))) return null;
              const pos = project(pin.lat, pin.lng);
              const color = pin.kind === 'provider' ? '#FE2C55' : '#FFC107';
              return (
                <button
                  key={pin.key}
                  type="button"
                  title={`${pin.name}${pin.online ? '' : ' (offline)'}`}
                  aria-label={`${pin.kind === 'provider' ? 'Service provider' : 'User'}: ${pin.name}`}
                  onClick={() => onPickGlobalPin?.(pin)}
                  style={{
                    position: 'absolute',
                    left: `${pos.x}px`,
                    top: `${pos.y}px`,
                    transform: 'translate(-50%, -50%)',
                    width: '13px',
                    height: '13px',
                    borderRadius: '50%',
                    background: color,
                    border: '2px solid #fff',
                    padding: 0,
                    cursor: 'pointer',
                    opacity: pin.online ? 1 : 0.5,
                    zIndex: 2,
                  }}
                />
              );
            })}

          {/* Nearby Socket.IO pins */}
          {isSignedIn &&
            nearbyUsers.map((u) => {
              const isPub = u.role === 'public' || u.role === 'rider';
              const pos = project(u.lat, u.lng);
              return (
                <button
                  key={u.id}
                  type="button"
                  className={`ml-nearby-pin${isPub ? ' public-pin' : ''}`}
                  title={
                    u.distanceM !== undefined
                      ? `${isPub ? 'Public user' : 'Service provider'} · ${u.distanceM} m away`
                      : isPub
                        ? 'Public user'
                        : 'Service provider'
                  }
                  onClick={() => onPickNearbyDot?.(u)}
                  style={{
                    position: 'absolute',
                    left: `${pos.x}px`,
                    top: `${pos.y}px`,
                    transform: 'translate(-50%, -50%)',
                    zIndex: 3,
                  }}
                />
              );
            })}

          {/* Agency pins */}
          {isSignedIn &&
            (agencies || []).flatMap((a) => {
              const points = [
                { lat: a.lat, lng: a.lng, label: a.name, key: `ag-${a.id}-main` },
                ...a.branches.map((b, bi) => ({
                  lat: b.lat,
                  lng: b.lng,
                  label: `${a.name} · ${b.label}`,
                  key: `ag-${a.id}-b-${bi}`,
                })),
              ];
              return points.map((pt) => {
                const pos = project(pt.lat, pt.lng);
                return (
                  <button
                    key={pt.key}
                    type="button"
                    title={pt.label}
                    aria-label={`Agency: ${pt.label}`}
                    onClick={() => onPickAgency?.(a.id)}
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
                  />
                );
              });
            })}

          {/* Interactive provider markers */}
          {isSignedIn &&
            providers.map((p, i) => {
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
              if (!visible) return null;
              const sel = i === selectedIndex && browseMap && activeRole === 'public';
              const pinEta = Math.max(1, Math.round(p.d / 10));
              const pos = project(p.lat, p.lng);
              return (
                <button
                  key={p.id}
                  type="button"
                  className={`ml-pin${sel ? ' sel' : ''}`}
                  onClick={() => onPickProvider(i)}
                  style={{
                    position: 'absolute',
                    left: `${pos.x}px`,
                    top: `${pos.y}px`,
                    transform: 'translate(-50%, -50%)',
                  }}
                >
                  {sel && <span className="ml-eta">{pinEta} min</span>}
                  <span>{p.i}</span>
                  <span className={`ml-dot${p.live && p.subscribed !== false ? ' live' : ''}`} />
                </button>
              );
            })}

          {/* Nearby customers */}
          {isSignedIn &&
            nearbyCustomers.map((c) => {
              const sel = selectedCustomerId === c.id;
              const pos = project(c.lat, c.lng);
              return (
                <button
                  key={c.id}
                  type="button"
                  className={`ml-pin cust${sel ? ' sel' : ''}`}
                  onClick={() => onPickCustomer(c)}
                  style={{
                    position: 'absolute',
                    left: `${pos.x}px`,
                    top: `${pos.y}px`,
                    transform: 'translate(-50%, -50%)',
                  }}
                >
                  <span>{c.initials}</span>
                </button>
              );
            })}

          {/* Provider incoming request markers */}
          {activeRole === 'provider' &&
            tab === 'home' &&
            locationOn &&
            providerSubscribed &&
            providerRequests.map((q, i) => {
              const angle = i * 2.4 + 0.8;
              const rLat = userLat + (Math.sin(angle) * 55) / 111320;
              const rLng =
                userLng + (Math.cos(angle) * 55) / (111320 * Math.cos((userLat * Math.PI) / 180));
              const pos = project(rLat, rLng);
              return (
                <div
                  key={q.id}
                  className="ml-pin req"
                  style={{
                    position: 'absolute',
                    left: `${pos.x}px`,
                    top: `${pos.y}px`,
                    transform: 'translate(-50%, -50%)',
                  }}
                >
                  {q.i}
                </div>
              );
            })}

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
