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
  agencies,
  onPickAgency,
  globalPins,
  onPickGlobalPin,
  onViewportChange,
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

  const [mapMoved, setMapMoved] = useState(false);

  const browseMap = stage === 'home' || stage === 'profile' || stage === 'order';
  const currentProvider = providers[selectedIndex] || providers[0];

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = new maplibregl.Map({
      container: containerRef.current,
      style: OPENFREEMAP_STYLE_URL,
      center: [36.8219, -1.2921],
      zoom: 16,
      attributionControl: false,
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
  }, []);

  // Own marker (blue) + 100 m geofence + auto-recenter when real GPS moves significantly
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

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
  }, [userLat, userLng, locationOn, invisible, stage, activeRole, onPickSelfPublic, onPickSelfProvider]);

  // Nearby live Socket.io markers (red = provider, yellow = public user) — clickable to open summary modal
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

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
  }, [nearbyUsers, isSignedIn, onPickNearbyDot]);

  // Arrival line (no external routing API)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleReadyRef.current) return;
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
  }, [routeCoords, routeVisible]);

  // Agency pins (BLUE): main branch + each additional branch. Only published agencies are sent by the server.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    agencyMarkersRef.current.forEach((mk) => mk.remove());
    agencyMarkersRef.current = [];
    if (!isSignedIn || !agencies) return;
    for (const a of agencies) {
      const points = [{ lat: a.lat, lng: a.lng, label: a.name }, ...a.branches.map((b) => ({ lat: b.lat, lng: b.lng, label: `${a.name} · ${b.label}` }))];
      for (const pt of points) {
        const el = document.createElement('button');
        el.type = 'button';
        el.title = pt.label;
        el.setAttribute('aria-label', `Agency: ${pt.label}`);
        el.style.cssText =
          'width:18px;height:18px;border-radius:50%;background:#2563EB;border:3px solid #fff;box-shadow:0 0 0 2px rgba(37,99,235,.45);padding:0;cursor:pointer;';
        el.onclick = () => onPickAgency?.(a.id);
        agencyMarkersRef.current.push(new maplibregl.Marker({ element: el, anchor: 'center' }).setLngLat([pt.lng, pt.lat]).addTo(map));
      }
    }
  }, [agencies, isSignedIn, tab, activeRole, onPickAgency]);

  // Global public map pins (every registered participant with an active subscription, online or offline)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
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
      globalMarkersRef.current.push(new maplibregl.Marker({ element: el, anchor: 'center' }).setLngLat([pin.lng, pin.lat]).addTo(map));
    }
  }, [globalPins, providers, nearbyUsers, isSignedIn, onPickGlobalPin]);

  // Interactive provider/customer profile markers for PopApp screens (smooth position updates)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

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
    if (!map) return;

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
  }, [liveMarker, stage, currentProvider, etaText]);

  return (
    <>
      <div ref={containerRef} id="map-canvas" style={{ width: '100%', height: '100%' }} />
      <div className="ml-scale">100 m · OpenFreeMap</div>
      <div
        style={{ position: 'absolute', right: '12px', bottom: '72px', display: 'flex', flexDirection: 'column', gap: '4px', zIndex: 5 }}
      >
        {[
          { label: 'Zoom in', sym: '+', fn: () => mapRef.current?.zoomIn({ duration: 250 }) },
          { label: 'Zoom out', sym: '\u2212', fn: () => mapRef.current?.zoomOut({ duration: 250 }) },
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
          onClick={() => {
            mapRef.current?.flyTo({ center: [userLng, userLat], zoom: 16, duration: 400 });
            setMapMoved(false);
          }}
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
