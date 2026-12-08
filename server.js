import crypto from 'crypto';
import express from 'express';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { Server as SocketIOServer } from 'socket.io';

const NAIROBI_CENTER = { lat: -1.2921, lng: 36.8219 };
const SUBSCRIPTION_COST = 250;
const AGENCY_SUBSCRIPTION_COST = 750;
// Public users get a 30-day map presence window at registration. Renewal price in coins (0 = free).
const PUBLIC_MAP_RENEWAL_COST = 0;
const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;
const SESSION_SECRET = crypto.randomBytes(32).toString('hex');

// Haversine distance in metres
function haversineMeters(lat1, lng1, lat2, lng2) {
  const R = 6371000;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

function offsetLatLng(baseLat, baseLng, distanceM, angleRad) {
  const dLat = (Math.sin(angleRad) * distanceM) / 111320;
  const dLng = (Math.cos(angleRad) * distanceM) / (111320 * Math.cos((baseLat * Math.PI) / 180));
  return {
    lat: Number((baseLat + dLat).toFixed(6)),
    lng: Number((baseLng + dLng).toFixed(6)),
  };
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password, stored) {
  const parts = String(stored || '').split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  if (!salt || !keyHex) return false;
  try {
    const keyBuf = Buffer.from(keyHex, 'hex');
    const derivedBuf = crypto.scryptSync(password, salt, 64);
    if (keyBuf.length !== derivedBuf.length) return false;
    return crypto.timingSafeEqual(keyBuf, derivedBuf);
  } catch {
    return false;
  }
}

function signToken(payload) {
  const now = Math.floor(Date.now() / 1000);
  const full = {
    ...payload,
    iat: now,
    exp: now + 60 * 60 * 24 * 7,
  };
  const body = Buffer.from(JSON.stringify(full)).toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(body).digest('base64url');
  return `${body}.${sig}`;
}

function verifyToken(token) {
  if (typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  if (!body || !sig) return null;
  const expected = crypto.createHmac('sha256', SESSION_SECRET).update(body).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expected);
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (parsed.exp < Math.floor(Date.now() / 1000)) return null;
    return parsed;
  } catch {
    return null;
  }
}

function getOptionalSession(req) {
  const auth = req.headers.authorization;
  if (!auth || !auth.startsWith('Bearer ')) return null;
  return verifyToken(auth.slice(7).trim());
}

function requireAuth(req, res, next) {
  const payload = getOptionalSession(req);
  if (!payload) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  req.session = payload;
  next();
}

function requireAdmin(req, res, next) {
  requireAuth(req, res, () => {
    if (!req.session?.adminUnlocked) {
      res.status(403).json({ error: 'Admin passcode verification required' });
      return;
    }
    next();
  });
}

function makeInitials(name) {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'PA';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function makeSeedSvg(bg, acc, label) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="240" height="180" viewBox="0 0 240 180"><rect width="240" height="180" rx="16" fill="${bg}"/><circle cx="120" cy="76" r="34" fill="${acc}" opacity="0.22"/><circle cx="120" cy="76" r="18" fill="${acc}"/><text x="120" y="142" fill="#F4F5F7" font-family="Inter,sans-serif" font-size="14" font-weight="700" text-anchor="middle">${label}</text></svg>`;
  return Buffer.from(svg, 'utf8');
}

function validateImageMagic(buf, mimeType) {
  if (!Buffer.isBuffer(buf) || buf.length < 4) return false;
  if (mimeType === 'image/jpeg') {
    return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  }
  if (mimeType === 'image/png') {
    return buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
  }
  if (mimeType === 'image/webp') {
    return (
      buf.length >= 12 &&
      buf.toString('ascii', 0, 4) === 'RIFF' &&
      buf.toString('ascii', 8, 12) === 'WEBP'
    );
  }
  return false;
}

// =========================================================================
// In-Memory Stores (No database and no Redis)
// =========================================================================
// Live connected socket locations: key = socket.id, value = { lat, lng, role, updatedAt }
const userLocations = new Map();

const users = new Map(); // key = userId
const usersByName = new Map(); // key = lowercased username -> userId
const providers = new Map(); // key = providerId (number)
const providerPhotos = new Map(); // key = photoId (number)
const alerts = [];
const follows = new Set(); // `${userId}:${providerId}`
const likes = new Set(); // `${userId}:${providerId}`
const stars = new Map(); // `${fromAccountId}->${toAccountId}` -> { id, from_account_id, to_account_id, from_user_id, created_at }
const blocksReports = [];
const orders = new Map(); // key = orderId
const messages = [];
const serviceOffers = [];
const deposits = [];
const withdrawals = [];
const coinTransfers = [];
const liveShowAccess = new Map(); // `${userId}:${providerId}` -> { expiresAt, url }
const bankingEntries = [];
const bankingArchives = [];
const notifications = [];
const agencyAudit = []; // audit trail for agency deposits, approvals, subscriptions, admin actions
let nextAuditId = 1;
const proximityAlertCooldown = new Map(); // `${publicUserId}:${providerUserId}` -> timestamp

let adminPasscodeHash = null;
let adminWalletCoins = 0;
let activeFiscalYear = new Date().getFullYear();
let nextProviderId = 1;
let nextPhotoId = 1;
let nextAlertId = 1;
let nextDepositId = 1;
let nextWithdrawalId = 1;
let nextTransferId = 1;
let nextBankingId = 1;
let nextNotifId = 1;
let nextMsgId = 1;
let nextStarId = 1;

function normalizeExternalShowUrl(raw) {
  if (typeof raw !== 'string') return '';
  let trimmed = raw.trim();
  if (!trimmed) return '';
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) {
    trimmed = `https://${trimmed}`;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return '';
    }
    return parsed.toString();
  } catch {
    return '';
  }
}

function parseCitiesEstates(rawCity, rawList) {
  let list = [];
  if (Array.isArray(rawList)) {
    list = rawList.map((item) => String(item || '').trim()).filter(Boolean);
  } else if (typeof rawCity === 'string') {
    list = rawCity
      .split(/[,;\n]+/)
      .map((item) => item.trim())
      .filter(Boolean);
  }
  const deduped = Array.from(new Set(list)).slice(0, 12);
  if (deduped.length === 0) {
    return { city: 'Nairobi', citiesEstates: ['Nairobi'] };
  }
  return {
    city: deduped.join(', '),
    citiesEstates: deduped,
  };
}

function seedInitialData() {
  const now = Date.now();
  const seedProviders = [
    {
      name: 'Amani K.',
      initials: 'AK',
      trade: 'Barber',
      age: 26,
      tribeOrRace: 'Kikuyu',
      distanceM: 40,
      angle: -0.9,
      bio: "Fades and beard trims. Kids' cuts too.",
      gender: 'Man',
      orientation: 'Straight',
      county: 'Nairobi',
      city: 'Nairobi CBD',
      mode: 'Both',
      incallPrice: 400,
      outcallPrice: 600,
      followers: 128,
      likes: 342,
      phone: '+254 712 340 112',
      services: [
        ['Fade', 500],
        ['Beard trim', 300],
        ["Kids' cut", 400],
      ],
      earnings: 18400,
      jobs: 14,
      photoLabels: ['Skin Fade', 'Beard Lineup'],
    },
    {
      name: 'Mary N.',
      initials: 'MN',
      trade: 'Plumber',
      age: 29,
      tribeOrRace: 'Kamba',
      distanceM: 85,
      angle: 0.6,
      bio: 'Leaks, taps and drains. Same-day call-outs.',
      gender: 'Woman',
      orientation: 'Straight',
      county: 'Nairobi',
      city: 'Westlands',
      mode: 'Outcall',
      incallPrice: null,
      outcallPrice: 1200,
      followers: 76,
      likes: 190,
      phone: '+254 722 891 204',
      services: [
        ['Fix a leak', 1200],
        ['Unblock drain', 900],
        ['Fit a tap', 700],
      ],
      earnings: 22100,
      jobs: 19,
      photoLabels: ['Pipe Repair', 'Tap Install'],
    },
    {
      name: 'Joel O.',
      initials: 'JO',
      trade: 'Electrician',
      age: 27,
      tribeOrRace: 'Luo',
      distanceM: 70,
      angle: 2.3,
      bio: 'Wiring, sockets and lights. Safe and tidy.',
      gender: 'Man',
      orientation: 'Straight',
      county: 'Nairobi',
      city: 'Kilimani',
      mode: 'Outcall',
      incallPrice: null,
      outcallPrice: 900,
      followers: 54,
      likes: 121,
      phone: '+254 733 541 889',
      services: [
        ['Socket repair', 900],
        ['Light fitting', 600],
        ['Fault finding', 1100],
      ],
      earnings: 15600,
      jobs: 11,
      photoLabels: ['Socket Setup', 'LED Ceiling'],
    },
    {
      name: 'Lucy W.',
      initials: 'LW',
      trade: 'Hair braider',
      age: 24,
      tribeOrRace: 'Kenyan',
      distanceM: 60,
      angle: -2.4,
      bio: 'Box braids, cornrows and twists.',
      gender: 'Woman',
      orientation: 'Straight',
      county: 'Nairobi',
      city: 'Nairobi CBD',
      mode: 'Both',
      incallPrice: 700,
      outcallPrice: 1000,
      followers: 210,
      likes: 512,
      phone: '+254 701 664 319',
      services: [
        ['Cornrows', 700],
        ['Box braids', 1800],
        ['Twists', 1500],
      ],
      earnings: 29800,
      jobs: 24,
      photoLabels: ['Box Braids', 'Cornrows'],
    },
  ];

  const ids = [];
  for (const p of seedProviders) {
    const coords = offsetLatLng(NAIROBI_CENTER.lat, NAIROBI_CENTER.lng, p.distanceM, p.angle);
    const pid = nextProviderId++;
    ids.push(pid);
    providers.set(pid, {
      id: pid,
      userId: null,
      name: p.name,
      initials: p.initials,
      trade: p.trade,
      age: p.age ?? null,
      tribeOrRace: p.tribeOrRace || '',
      distanceM: p.distanceM,
      angle: p.angle,
      lat: coords.lat,
      lng: coords.lng,
      bio: p.bio,
      about: p.bio,
      gender: p.gender,
      sexualOrientation: p.orientation,
      county: p.county,
      city: p.city,
      citiesEstates: [p.city],
      vipBadge: false,
      bdsmBadge: false,
      liveShowEnabled: false,
      liveShowUrl: '',
      followersCount: p.followers,
      likesCount: p.likes,
      phone: p.phone,
      sv: p.services,
      location: `${p.city}, ${p.county}`,
      serviceMode: p.mode,
      incallPrice: p.incallPrice,
      outcallPrice: p.outcallPrice,
      contactPref: 'Clients call me',
      posted: true,
      isLive: true,
      locationOn: true,
      invisible: false,
      walletBalance: 250,
      subscriptionExpiresAt: now + 23 * 24 * 60 * 60 * 1000,
      earnings: p.earnings,
      jobsCount: p.jobs,
      rating: 4.9,
      starCount: 0,
      status: 'active',
      blacklisted: false,
      createdAt: now,
    });

    for (const lbl of p.photoLabels) {
      const photoId = nextPhotoId++;
      providerPhotos.set(photoId, {
        id: photoId,
        providerId: pid,
        mimeType: 'image/svg+xml',
        imageData: makeSeedSvg('#1C2028', '#FF6B4A', lbl),
        caption: lbl,
        createdAt: now,
      });
    }
  }

  alerts.push(
    { id: nextAlertId++, provider_id: ids[0], message: 'added a new photo', time_label: '2 min ago', created_at: now - 120_000 },
    { id: nextAlertId++, provider_id: ids[1], message: 'added a new service: Home facials', time_label: '1 hour ago', created_at: now - 3_600_000 },
    { id: nextAlertId++, provider_id: ids[2], message: 'updated prices', time_label: 'Yesterday', created_at: now - 86_400_000 },
    { id: nextAlertId++, provider_id: ids[0], message: 'is live near you', time_label: 'Yesterday', created_at: now - 90_000_000 }
  );

  orders.set('req-seed-1', {
    id: 'req-seed-1',
    clientUserId: null,
    clientName: 'Mary N.',
    clientInitials: 'MN',
    providerId: ids[0],
    serviceName: 'Plumbing',
    price: 1200,
    tip: 0,
    rating: 5,
    mode: 'outcall',
    paymentMethod: 'Cash',
    status: 'pending',
    distanceLabel: '0.8 km',
    etaMin: 8,
    createdAt: now - 300_000,
    completedAt: null,
  });
  orders.set('req-seed-2', {
    id: 'req-seed-2',
    clientUserId: null,
    clientName: 'Joel O.',
    clientInitials: 'JO',
    providerId: ids[0],
    serviceName: 'Electrical',
    price: 900,
    tip: 0,
    rating: 5,
    mode: 'outcall',
    paymentMethod: 'Cash',
    status: 'pending',
    distanceLabel: '2.1 km',
    etaMin: 12,
    createdAt: now - 600_000,
    completedAt: null,
  });

  deposits.push(
    { id: nextDepositId++, depositType: 'provider', userId: null, providerId: ids[1], n: 'Mary N.', c: 'RC41X8K2LM', amount: 250, t: '1 hour ago', status: 'pending', createdAt: now - 3_600_000 },
    { id: nextDepositId++, depositType: 'provider', userId: null, providerId: ids[2], n: 'Joel O.', c: 'QT90P3ZD7A', amount: 250, t: '3 hours ago', status: 'pending', createdAt: now - 10_800_000 },
    { id: nextDepositId++, depositType: 'provider', userId: null, providerId: ids[3], n: 'Lucy W.', c: 'SB28M6WH1E', amount: 250, t: 'Yesterday', status: 'pending', createdAt: now - 86_400_000 },
    { id: nextDepositId++, depositType: 'public_coins', userId: 'pub-seed-1', providerId: null, n: 'Brian M.', c: 'TD55K9MP2Q', amount: 200, t: '20 min ago', status: 'pending', createdAt: now - 1_200_000 }
  );

  const seedCustomers = [
    {
      id: 'pub-seed-1',
      username: 'Brian M.',
      distance: 45,
      angle: 2.4,
      revealPhone: true,
      phone: '+254 711 203 441',
      wantedService: 'Skin Fade / Barber',
      proposedPrice: 500,
    },
    {
      id: 'pub-seed-2',
      username: 'Faith K.',
      distance: 65,
      angle: 0.4,
      revealPhone: false,
      phone: '',
      wantedService: 'Box braids',
      proposedPrice: 1500,
    },
    {
      id: 'pub-seed-3',
      username: 'Dennis T.',
      distance: 55,
      angle: -2.1,
      revealPhone: true,
      phone: '+254 720 889 102',
      wantedService: 'Socket repair',
      proposedPrice: 900,
    },
  ];
  for (const sc of seedCustomers) {
    const coords = offsetLatLng(NAIROBI_CENTER.lat, NAIROBI_CENTER.lng, sc.distance, sc.angle);
    users.set(sc.id, {
      id: sc.id,
      username: sc.username,
      passwordHash: '',
      role: 'public',
      isGuest: true,
      coinBalance: 0,
      locationOn: true,
      invisible: false,
      discreet: false,
      revealPhone: sc.revealPhone,
      phone: sc.phone,
      wantedService: sc.wantedService,
      proposedPrice: sc.proposedPrice,
      starCount: 0,
      lat: coords.lat,
      lng: coords.lng,
      createdAt: now,
    });
  }

  // Initial Banking ledger entries for the active fiscal year
  const dNow = new Date(now);
  const startOfMonthMs = new Date(dNow.getFullYear(), dNow.getMonth(), 1, 9, 0, 0).getTime();
  bankingEntries.push(
    {
      id: nextBankingId++,
      fiscalYear: activeFiscalYear,
      source: 'provider_deposit',
      amount: 250,
      label: 'Amani K. · Provider deposit',
      code: 'RM11A4ZX9P',
      createdAt: now - 60_000,
    },
    {
      id: nextBankingId++,
      fiscalYear: activeFiscalYear,
      source: 'public_coin_deposit',
      amount: 500,
      label: 'Faith K. · Public Coins',
      code: 'QL88P2KW5N',
      createdAt: Math.min(now - 120_000, startOfMonthMs + 60_000),
    }
  );
}

seedInitialData();

function isProviderSubscribed(row) {
  return Boolean(row && row.subscriptionExpiresAt && row.subscriptionExpiresAt > Date.now());
}

// Agencies are provider records with kind === 'agency': same wallet, deposits and subscription code.
function subscriptionCostFor(row) {
  return row && row.kind === 'agency' ? AGENCY_SUBSCRIPTION_COST : SUBSCRIPTION_COST;
}

function logAgencyAudit(agency, action, extra = {}) {
  agencyAudit.unshift({
    id: nextAuditId++,
    at: Date.now(),
    agencyId: agency.id,
    agencyName: agency.name,
    action,
    ...extra,
  });
  if (agencyAudit.length > 2000) agencyAudit.length = 2000;
}

// Visible to the public and providers once posted + subscribed + active + not rejected/suspended.
function isAgencyPublished(row) {
  return Boolean(
    row &&
      row.kind === 'agency' &&
      row.posted &&
      row.approvalStatus !== 'rejected' &&
      row.status === 'active' &&
      !row.blacklisted &&
      isProviderSubscribed(row)
  );
}

function serializeAgencyDetails(row) {
  return {
    description: row.about || '',
    country: row.country || '',
    state: row.county || '',
    city: row.city || '',
    address: row.location || '',
    lat: row.lat,
    lng: row.lng,
    branches: Array.isArray(row.branches) ? row.branches : [],
    phone: row.phone || '',
    whatsapp: row.whatsapp || '',
    thumbnail: row.thumbnail || '',
    approvalStatus: row.approvalStatus || 'pending',
    posted: Boolean(row.posted),
    published: isAgencyPublished(row),
  };
}

function getUserAvatarUrl(userOrId) {
  const u = typeof userOrId === 'string' ? users.get(userOrId) : userOrId;
  if (!u || !u.avatarData || !u.avatarVersion) return null;
  return `/api/avatars/${u.id}?v=${u.avatarVersion}`;
}

function roleCodeForProvider(row) {
  return row?.kind === 'agency' ? 'AG' : 'SP';
}

function roleCodeForUser(userId) {
  if (!userId) return 'PU';
  const u = users.get(userId);
  const prov = findProviderByUserId(userId);
  if (prov && (!u || u.role !== 'public')) {
    return roleCodeForProvider(prov);
  }
  if (u && u.role === 'provider') return 'SP';
  return 'PU';
}

function serializeAgencyPublic(row) {
  return {
    id: row.id,
    userId: row.userId || null,
    avatarUrl: row.userId ? getUserAvatarUrl(row.userId) : null,
    role: 'AG',
    name: row.name,
    starCount: Number(row.starCount || 0),
    ...serializeAgencyDetails(row),
  };
}

function getProviderPhotos(providerId) {
  const out = [];
  for (const ph of providerPhotos.values()) {
    if (ph.providerId === providerId) {
      out.push({
        id: ph.id,
        url: `/api/photos/${ph.id}`,
        caption: ph.caption,
      });
    }
  }
  return out;
}

function serializeProvider(row, includePrivatePhone = false, distanceOverride, viewerUserId = null) {
  const photos = getProviderPhotos(row.id);
  const subscribed = isProviderSubscribed(row);
  const daysLeft = subscribed
    ? Math.max(1, Math.ceil((row.subscriptionExpiresAt - Date.now()) / (24 * 60 * 60 * 1000)))
    : 0;
  const safeShowUrl = row.liveShowEnabled ? normalizeExternalShowUrl(row.liveShowUrl) : '';
  const hasLiveShow = Boolean(row.liveShowEnabled && safeShowUrl);
  const accessKey = viewerUserId ? `${viewerUserId}:${row.id}` : null;
  const access = accessKey ? liveShowAccess.get(accessKey) : undefined;
  const now = Date.now();
  const unlockedActive = Boolean(access && access.expiresAt > now);
  const canSeeShowUrl = includePrivatePhone || (hasLiveShow && unlockedActive);

  return {
    id: row.id,
    userId: row.userId,
    avatarUrl: row.userId ? getUserAvatarUrl(row.userId) : null,
    role: roleCodeForProvider(row),
    n: row.name,
    i: row.initials,
    t: row.trade,
    age: row.age ?? null,
    weightKg: typeof row.weightKg === 'number' ? row.weightKg : null,
    tribeOrRace: row.tribeOrRace || '',
    d: distanceOverride ?? row.distanceM,
    a: row.angle,
    lat: row.lat ?? NAIROBI_CENTER.lat,
    lng: row.lng ?? NAIROBI_CENTER.lng,
    bio: row.about || row.bio,
    about: row.about || row.bio,
    gender: row.gender,
    sexualOrientation: row.sexualOrientation,
    county: row.county,
    city: row.city,
    citiesEstates: Array.isArray(row.citiesEstates) && row.citiesEstates.length > 0
      ? row.citiesEstates
      : row.city
        ? String(row.city).split(/[,;\n]+/).map((s) => s.trim()).filter(Boolean)
        : [],
    vipBadge: Boolean(row.vipBadge),
    bdsmBadge: Boolean(row.bdsmBadge),
    liveShowEnabled: Boolean(row.liveShowEnabled),
    hasLiveShow,
    liveShowPrice: 50,
    liveShowUnlocked: unlockedActive,
    liveShowExpiresAt: unlockedActive ? access.expiresAt : null,
    liveShowUrl: canSeeShowUrl ? safeShowUrl : undefined,
    f: row.followersCount,
    l: row.likesCount,
    ph: subscribed || includePrivatePhone ? row.phone : '',
    sv: row.sv,
    location: row.location,
    serviceMode: row.serviceMode,
    incallPrice: row.incallPrice,
    outcallPrice: row.outcallPrice,
    contactPref: row.contactPref,
    posted: Boolean(row.posted),
    live:
      Boolean(row.posted) &&
      Boolean(row.isLive) &&
      !row.blacklisted &&
      subscribed &&
      Boolean(row.locationOn) &&
      !row.invisible,
    locationOn: Boolean(row.locationOn),
    balance: row.walletBalance,
    subscribed,
    subscriptionExpiresAt: row.subscriptionExpiresAt,
    daysLeft,
    photos,
    photoCount: photos.length,
    earnings: row.earnings,
    jobs: row.jobsCount,
    rating: row.rating,
    starCount: Number(row.starCount || 0),
    status: row.status,
    blacklisted: Boolean(row.blacklisted),
    kind: row.kind || 'provider',
    subCost: subscriptionCostFor(row),
    ...(row.kind === 'agency' ? { agency: serializeAgencyDetails(row) } : {}),
  };
}

function findProviderByUserId(userId) {
  for (const p of providers.values()) {
    if (p.userId === userId) return p;
  }
  return undefined;
}

function addNotification(userId, providerId, title, body, meta = {}) {
  const now = Date.now();
  const note = {
    id: nextNotifId++,
    userId,
    providerId,
    title,
    body,
    is_read: 0,
    created_at: now,
    ...meta,
  };
  notifications.unshift(note);
  broadcast('notification:new', { id: note.id, title, body, created_at: now, ...meta }, { userId });
}

function broadcastAlertToPublicUsers({
  providerId,
  providerUserId,
  providerName,
  providerInitials,
  alertType,
  message,
  serviceName,
  offerPrice,
}) {
  const now = Date.now();
  const cleanName = String(providerName || 'Service Provider').trim() || 'Service Provider';
  const cleanInitials = providerInitials || makeInitials(cleanName);
  const alertObj = {
    id: nextAlertId++,
    provider_id: providerId || 0,
    provider_user_id: providerUserId || null,
    provider_name: cleanName,
    provider_initials: cleanInitials,
    alert_type: alertType || 'marketing',
    is_global: true,
    message: String(message || '').trim(),
    service_name: String(serviceName || '').trim(),
    offer_price: typeof offerPrice === 'number' && offerPrice > 0 ? offerPrice : null,
    time_label: 'Just now',
    created_at: now,
  };
  alerts.unshift(alertObj);

  const toastTitle =
    alertType === 'newcomer'
      ? `New Provider: ${cleanName} joined PopApp!`
      : `${cleanName}: ${alertObj.message}`;

  for (const s of io.sockets.sockets.values()) {
    if (s.data.role === 'public') {
      s.emit('event', {
        type: 'alert:new',
        data: {
          id: alertObj.id,
          alertType: alertObj.alert_type,
          providerId: alertObj.provider_id,
          providerName: cleanName,
          title: toastTitle,
          message: alertObj.message,
        },
      });
    }
  }

  return alertObj;
}

function notifyNearbyProvidersOfPublicUser(publicUser, { forceAlert = false } = {}) {
  if (
    !publicUser ||
    publicUser.role !== 'public' ||
    !publicUser.locationOn ||
    publicUser.discreet ||
    publicUser.invisible
  ) {
    return 0;
  }

  const pubLat = Number(publicUser.lat);
  const pubLng = Number(publicUser.lng);
  if (!Number.isFinite(pubLat) || !Number.isFinite(pubLng)) {
    return 0;
  }

  const now = Date.now();
  const cooldownMs = forceAlert ? 8 * 1000 : 5 * 60 * 1000;
  const revealedPhone = publicUser.revealPhone && publicUser.phone ? publicUser.phone : null;
  const wantedPart = publicUser.wantedService ? ` · Wants: ${publicUser.wantedService}` : '';
  const pricePart =
    typeof publicUser.proposedPrice === 'number' && publicUser.proposedPrice > 0
      ? ` · KES ${publicUser.proposedPrice}`
      : '';
  const phonePart = revealedPhone ? ` · Phone: ${revealedPhone}` : ' · Phone hidden';

  let alertedCount = 0;
  for (const p of providers.values()) {
    if (!p.userId || p.kind === 'agency' || p.blacklisted || p.status !== 'active' || p.userId === publicUser.id) {
      continue;
    }
    const distM = Math.round(haversineMeters(pubLat, pubLng, p.lat, p.lng));
    if (distM <= 100) {
      const cdKey = `${publicUser.id}:${p.userId}`;
      const lastSent = proximityAlertCooldown.get(cdKey);
      if (lastSent && now - lastSent < cooldownMs) {
        continue;
      }
      proximityAlertCooldown.set(cdKey, now);
      addNotification(
        p.userId,
        p.id,
        `Nearby public user (${distM} m)`,
        `${publicUser.username} switched on location ${distM} m away${wantedPart}${pricePart}${phonePart}`,
        {
          alertType: 'nearby_public',
          customerUserId: publicUser.id,
          customerName: publicUser.username,
          customerInitials: makeInitials(publicUser.username),
          customerPhone: revealedPhone,
          distanceM: distM,
          wantedService: String(publicUser.wantedService || ''),
          proposedPrice:
            typeof publicUser.proposedPrice === 'number' && publicUser.proposedPrice > 0
              ? publicUser.proposedPrice
              : null,
          lat: pubLat,
          lng: pubLng,
        }
      );
      alertedCount++;
    }
  }
  return alertedCount;
}

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function closeFiscalYear(yearToClose) {
  const cashEntries = bankingEntries.filter(
    (e) =>
      e.fiscalYear === yearToClose &&
      (e.source === 'provider_deposit' ||
        e.source === 'public_coin_deposit' ||
        e.source === 'live_show_commission')
  );
  const subEntries = bankingEntries.filter(
    (e) => e.fiscalYear === yearToClose && e.source === 'subscription'
  );

  const providerDepositsTotal = cashEntries
    .filter((e) => e.source === 'provider_deposit')
    .reduce((sum, e) => sum + e.amount, 0);
  const publicCoinDepositsTotal = cashEntries
    .filter((e) => e.source === 'public_coin_deposit')
    .reduce((sum, e) => sum + e.amount, 0);
  const liveShowRevenueTotal = cashEntries
    .filter((e) => e.source === 'live_show_commission')
    .reduce((sum, e) => sum + e.amount, 0);
  const totalRevenue = providerDepositsTotal + publicCoinDepositsTotal + liveShowRevenueTotal;
  const subscriptionsTotal = subEntries.reduce((sum, e) => sum + e.amount, 0);

  const monthlyMap = new Array(12).fill(0);
  for (const e of cashEntries) {
    const m = new Date(e.createdAt).getMonth();
    monthlyMap[m] += e.amount;
  }
  const monthlyBreakdown = monthlyMap
    .map((total, idx) => ({ month: MONTH_NAMES[idx], total }))
    .filter((m) => m.total > 0);

  bankingArchives.unshift({
    year: yearToClose,
    archiveLabel: `Archive ${yearToClose}`,
    totalRevenue,
    providerDepositsTotal,
    publicCoinDepositsTotal,
    liveShowRevenueTotal,
    subscriptionsTotal,
    entryCount: cashEntries.length,
    monthlyBreakdown,
    closedAt: Date.now(),
  });

  activeFiscalYear = yearToClose + 1;
}

function syncFiscalYear() {
  const calendarYear = new Date().getFullYear();
  while (calendarYear > activeFiscalYear) {
    closeFiscalYear(activeFiscalYear);
  }
}

function recordBankingEntry({ source, amount, label, code }) {
  syncFiscalYear();
  const entry = {
    id: nextBankingId++,
    fiscalYear: activeFiscalYear,
    source,
    amount: Math.round(Number(amount) || 0),
    label: String(label || ''),
    code: String(code || ''),
    createdAt: Date.now(),
  };
  bankingEntries.unshift(entry);
  return entry;
}

function computeBankingSummary() {
  syncFiscalYear();
  const now = new Date();
  const curDay = now.getDate();
  const curMonth = now.getMonth();

  const activeCashEntries = bankingEntries.filter(
    (e) =>
      e.fiscalYear === activeFiscalYear &&
      (e.source === 'provider_deposit' ||
        e.source === 'public_coin_deposit' ||
        e.source === 'live_show_commission')
  );
  const activeSubEntries = bankingEntries.filter(
    (e) => e.fiscalYear === activeFiscalYear && e.source === 'subscription'
  );

  let todayTotal = 0;
  let monthTotal = 0;
  let yearTotal = 0;
  let providerDepositsTotal = 0;
  let publicCoinDepositsTotal = 0;
  let liveShowRevenueTotal = 0;
  const monthlyMap = new Array(12).fill(0);

  for (const e of activeCashEntries) {
    const d = new Date(e.createdAt);
    yearTotal += e.amount;
    if (e.source === 'provider_deposit') providerDepositsTotal += e.amount;
    if (e.source === 'public_coin_deposit') publicCoinDepositsTotal += e.amount;
    if (e.source === 'live_show_commission') liveShowRevenueTotal += e.amount;

    const mIdx = d.getMonth();
    monthlyMap[mIdx] += e.amount;
    if (mIdx === curMonth) {
      monthTotal += e.amount;
      if (d.getDate() === curDay) {
        todayTotal += e.amount;
      }
    }
  }

  const subscriptionsTotal = activeSubEntries.reduce((sum, e) => sum + e.amount, 0);
  const archivedTotal = bankingArchives.reduce((sum, a) => sum + a.totalRevenue, 0);
  const monthlyBreakdown = monthlyMap.map((total, idx) => ({
    month: MONTH_NAMES[idx],
    total,
    isCurrent: idx === curMonth,
  }));

  return {
    activeYear: activeFiscalYear,
    adminWalletCoins,
    todayTotal,
    monthTotal,
    yearTotal,
    allTimeTotal: yearTotal + archivedTotal,
    providerDepositsTotal,
    publicCoinDepositsTotal,
    liveShowRevenueTotal,
    subscriptionsTotal,
    monthlyBreakdown,
    recentEntries: bankingEntries
      .filter((e) => e.fiscalYear === activeFiscalYear)
      .slice(0, 25),
    archivedYears: bankingArchives,
  };
}

// =========================================================================
// Express + Socket.io Setup
// =========================================================================
const app = express();
app.use(express.json({ limit: '3mb' }));

const server = http.createServer(app);
const io = new SocketIOServer(server);

function broadcast(event, data, options) {
  if (options?.adminOnly) {
    io.to('admins').emit('event', { type: event, data });
    return;
  }
  if (options?.userId) {
    io.to(`user:${options.userId}`).emit('event', { type: event, data });
    return;
  }
  io.emit('event', { type: event, data });
}

function isDriverOrProvider(role) {
  return role === 'provider' || role === 'driver';
}

function isRiderOrPublic(role) {
  return role === 'public' || role === 'rider';
}

// Loop through userLocations Map and return users within 100 m using Haversine
function computeNearbyFor(lat, lng, _requesterRole, excludeSocketId) {
  const nearby = [];

  for (const [id, entry] of userLocations.entries()) {
    if (id === excludeSocketId) continue;
    if (entry.blacklisted) continue;

    const dist = haversineMeters(lat, lng, entry.lat, entry.lng);
    if (dist <= 100) {
      const targetRec = entry.providerId
        ? providers.get(entry.providerId)
        : entry.userId
          ? users.get(entry.userId)
          : null;
      const entryRoleCode = isRiderOrPublic(entry.role)
        ? 'PU'
        : targetRec?.kind === 'agency'
          ? 'AG'
          : 'SP';
      nearby.push({
        id,
        userId: entry.userId || null,
        providerId: entry.providerId || null,
        avatarUrl: getUserAvatarUrl(entry.userId || targetRec?.userId),
        name: entry.name || (isDriverOrProvider(entry.role) ? 'Service Provider' : 'Public User'),
        initials: makeInitials(entry.name || (isDriverOrProvider(entry.role) ? 'SP' : 'PU')),
        lat: entry.lat,
        lng: entry.lng,
        distanceM: Math.round(dist),
        role: entryRoleCode,
        revealPhone: Boolean(entry.revealPhone),
        phone: entry.revealPhone && entry.phone ? entry.phone : null,
        wantedService: entry.wantedService || '',
        proposedPrice: typeof entry.proposedPrice === 'number' ? entry.proposedPrice : null,
        starCount: Number(targetRec?.starCount || 0),
      });
    }
  }
  return nearby.sort((a, b) => a.distanceM - b.distanceM);
}

function pushNearbyUpdates(skipSocketId) {
  for (const s of io.sockets.sockets.values()) {
    if (s.id === skipSocketId) continue;
    const { lastLat, lastLng, role } = s.data;
    if (typeof lastLat === 'number' && typeof lastLng === 'number') {
      s.emit('nearby', computeNearbyFor(lastLat, lastLng, role || 'public', s.id));
    }
  }
}

// =========================================================================
// Live chat (6 permitted activity kinds only) + global public map
// =========================================================================
const LIVECHAT_KINDS = new Set(['comment', 'question', 'gift', 'like', 'follow', 'join']);
const LIVECHAT_MAX = 60;
const liveChat = []; // oldest first, capped
let nextChatId = 1;
const chatRate = new Map(); // userId -> { times: number[], lastText, lastTextAt }
const chatCooldown = new Map(); // `${kind}:${userId}:${targetId}` -> timestamp
const onlineUsers = new Map(); // userId -> open socket count
const mapSubscriptions = []; // map presence start / renewal records for public users
let nextMapSubId = 1;
let mapChangedTimer = null;

function chatDisplayName(u) {
  if (!u) return 'Someone';
  if (u.role === 'public' && (u.discreet || u.invisible)) return 'Someone';
  return String(u.username || 'Someone').slice(0, 40);
}

function pushChat(item) {
  if (!LIVECHAT_KINDS.has(item.kind)) return null;
  const avatarUrl = item.avatarUrl !== undefined ? item.avatarUrl : item.userId ? getUserAvatarUrl(item.userId) : null;
  const role = item.role || roleCodeForUser(item.userId);
  const full = { id: nextChatId++, at: Date.now(), ...item, role, avatarUrl };
  liveChat.push(full);
  if (liveChat.length > LIVECHAT_MAX) liveChat.shift();
  io.emit('event', { type: 'livechat:item', data: full });
  return full;
}

// Returns true once per cooldown window (prevents duplicate like/follow activity events)
function chatCooldownOk(kind, userId, targetId, ms) {
  const key = `${kind}:${userId}:${targetId}`;
  const now = Date.now();
  const last = chatCooldown.get(key);
  if (last && now - last < ms) return false;
  chatCooldown.set(key, now);
  if (chatCooldown.size > 5000) {
    for (const [k, t] of chatCooldown) if (now - t > 120000) chatCooldown.delete(k);
  }
  return true;
}

// Spam protection for typed comments / questions (allows rapid TikTok-style chat while blocking floods)
function chatTextAllowed(userId, text) {
  const now = Date.now();
  const st = chatRate.get(userId) || { times: [], lastText: '', lastTextAt: 0 };
  st.times = st.times.filter((t) => now - t < 10000);
  if (st.times.length && now - st.times[st.times.length - 1] < 120) return 'Slow down a little';
  if (st.times.length >= 12) return 'You are sending too fast. Wait a few seconds.';
  if (st.lastText === text && now - st.lastTextAt < 1500) return 'Duplicate message';
  st.times.push(now);
  st.lastText = text;
  st.lastTextAt = now;
  chatRate.set(userId, st);
  return '';
}

function scheduleMapChanged() {
  if (mapChangedTimer) return;
  mapChangedTimer = setTimeout(() => {
    mapChangedTimer = null;
    io.emit('event', { type: 'map:changed', data: {} });
  }, 800);
}

function publicMapExpiresAt(u) {
  return Number(u.mapExpiresAt || (u.createdAt || 0) + THIRTY_DAYS_MS);
}

function startPublicMapWindow(u, cost, type) {
  const now = Date.now();
  const base = type === 'renewal' && publicMapExpiresAt(u) > now ? publicMapExpiresAt(u) : now;
  u.mapExpiresAt = base + THIRTY_DAYS_MS;
  mapSubscriptions.unshift({ id: nextMapSubId++, userId: u.id, type, startAt: now, expiresAt: u.mapExpiresAt, cost });
  if (mapSubscriptions.length > 5000) mapSubscriptions.length = 5000;
}

function coarse(n) {
  return Number(Number(n).toFixed(3));
}

// Public pin location is coarsened (~110 m) so raw GPS is never exposed.
function savePublicMapLocation(u, lat, lng) {
  if (!u || !u.locationOn || u.invisible || u.discreet) return;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return;
  const nextLat = coarse(lat);
  const nextLng = coarse(lng);
  const changed = u.mapLat !== nextLat || u.mapLng !== nextLng;
  u.mapLat = nextLat;
  u.mapLng = nextLng;
  u.mapSavedAt = Date.now();
  if (changed) scheduleMapChanged();
}

const GRAPHEME_SEGMENTER =
  typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function'
    ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
    : null;

function countGraphemes(text) {
  if (!text) return 0;
  if (!GRAPHEME_SEGMENTER) return Array.from(text).length;
  let count = 0;
  for (const _seg of GRAPHEME_SEGMENTER.segment(text)) {
    count += 1;
  }
  return count;
}

function normalizeChatInput(raw) {
  if (typeof raw !== 'string') return '';
  return raw.replace(/[ \t\r\n]+/g, ' ').trim();
}

function hasControlChars(text) {
  return /[\u0000-\u001F\u007F-\u009F]/.test(text);
}

app.get('/api/livechat', requireAuth, (_req, res) => {
  const items = liveChat.slice(-40).map((item) => ({
    ...item,
    role: item.role || roleCodeForUser(item.userId),
    avatarUrl: item.userId ? getUserAvatarUrl(item.userId) : item.avatarUrl || null,
  }));
  res.json({ items });
});

app.post('/api/livechat/comment', requireAuth, (req, res) => {
  const u = users.get(req.session.userId);
  const text = normalizeChatInput(req.body?.text);
  if (!text) {
    res.status(400).json({ error: 'Type a message' });
    return;
  }
  if (hasControlChars(text)) {
    res.status(400).json({ error: 'Invalid characters in message' });
    return;
  }
  if (countGraphemes(text) > 100) {
    res.status(400).json({ error: 'Message must be 100 characters or fewer' });
    return;
  }
  const blocked = chatTextAllowed(req.session.userId, text);
  if (blocked) {
    res.status(429).json({ error: blocked });
    return;
  }
  const clientId =
    typeof req.body?.clientId === 'string' && req.body.clientId.length > 0 && req.body.clientId.length <= 64
      ? req.body.clientId
      : undefined;
  const item = pushChat({
    kind: req.body?.question ? 'question' : 'comment',
    userId: req.session.userId,
    role: roleCodeForUser(req.session.userId),
    name: u ? (u.isGuest ? 'Guest' : chatDisplayName(u)) : 'Guest',
    text,
    ...(clientId ? { clientId } : {}),
  });
  res.status(201).json({ ok: true, id: item?.id, item });
});

function handleEditLiveChat(req, res) {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid message ID' });
    return;
  }
  const item = liveChat.find((x) => x.id === id);
  if (!item) {
    res.status(404).json({ error: 'Message not found' });
    return;
  }
  if (item.kind !== 'comment' && item.kind !== 'question') {
    res.status(403).json({ error: 'Only chat messages can be edited' });
    return;
  }
  if (!item.userId || item.userId !== req.session.userId) {
    res.status(403).json({ error: 'You can only edit your own chat messages' });
    return;
  }
  const text = normalizeChatInput(req.body?.text);
  if (!text) {
    res.status(400).json({ error: 'Type a message' });
    return;
  }
  if (hasControlChars(text)) {
    res.status(400).json({ error: 'Invalid characters in message' });
    return;
  }
  if (countGraphemes(text) > 100) {
    res.status(400).json({ error: 'Message must be 100 characters or fewer' });
    return;
  }
  const blocked = chatTextAllowed(req.session.userId, text);
  if (blocked) {
    res.status(429).json({ error: blocked });
    return;
  }
  item.text = text;
  if (typeof req.body?.question === 'boolean') {
    item.kind = req.body.question ? 'question' : 'comment';
  }
  item.editedAt = Date.now();
  const payload = {
    ...item,
    role: item.role || roleCodeForUser(item.userId),
    avatarUrl: item.userId ? getUserAvatarUrl(item.userId) : item.avatarUrl || null,
  };
  io.emit('event', { type: 'livechat:update', data: payload });
  res.json({ ok: true, item: payload });
}

function handleDeleteLiveChat(req, res) {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid message ID' });
    return;
  }
  const idx = liveChat.findIndex((x) => x.id === id);
  if (idx < 0) {
    res.status(404).json({ error: 'Message not found' });
    return;
  }
  const item = liveChat[idx];
  const isAdmin = Boolean(req.session?.adminUnlocked);
  const isOwner = Boolean(item.userId && item.userId === req.session.userId);
  if (!isAdmin) {
    if (item.kind !== 'comment' && item.kind !== 'question') {
      res.status(403).json({ error: 'Only chat messages can be deleted' });
      return;
    }
    if (!isOwner) {
      res.status(403).json({ error: 'You can only delete your own chat messages' });
      return;
    }
  }
  liveChat.splice(idx, 1);
  io.emit('event', { type: 'livechat:delete', data: { id: item.id, userId: item.userId } });
  res.json({ ok: true, id: item.id });
}

app.patch('/api/livechat/:id', requireAuth, handleEditLiveChat);
app.patch('/api/livechat/comment/:id', requireAuth, handleEditLiveChat);
app.delete('/api/livechat/:id', requireAuth, handleDeleteLiveChat);
app.delete('/api/livechat/comment/:id', requireAuth, handleDeleteLiveChat);

app.get('/api/livechat/profile/:userId', requireAuth, (req, res) => {
  const targetUserId = String(req.params.userId || '').trim();
  if (!targetUserId) {
    res.status(400).json({ error: 'User ID required' });
    return;
  }
  const targetUser = users.get(targetUserId);
  if (!targetUser) {
    res.status(404).json({ error: 'User profile not found' });
    return;
  }
  const viewer = users.get(req.session.userId);
  const viewerLat = viewer?.lat ?? NAIROBI_CENTER.lat;
  const viewerLng = viewer?.lng ?? NAIROBI_CENTER.lng;
  const isSelf = targetUserId === req.session.userId;

  const prov = findProviderByUserId(targetUserId);
  if (prov) {
    if (prov.blacklisted && !isSelf) {
      res.status(404).json({ error: 'Profile unavailable' });
      return;
    }
    if (prov.kind === 'agency') {
      res.json({ kind: 'agency', agency: serializeAgencyPublic(prov) });
      return;
    }
    const dMeters =
      viewer?.locationOn && Number.isFinite(prov.lat) && Number.isFinite(prov.lng)
        ? Math.round(haversineMeters(viewerLat, viewerLng, prov.lat, prov.lng))
        : prov.distanceM;
    res.json({
      kind: 'provider',
      provider: serializeProvider(prov, isSelf, dMeters, req.session.userId),
    });
    return;
  }

  const isDiscreet = Boolean(targetUser.discreet || targetUser.invisible);
  if (isDiscreet && !isSelf) {
    res.json({
      kind: 'public',
      customer: {
        id: targetUser.id,
        userId: targetUser.id,
        role: 'PU',
        avatarUrl: getUserAvatarUrl(targetUser),
        name: 'Someone',
        initials: 'PU',
        distanceM: 0,
        lat: NAIROBI_CENTER.lat,
        lng: NAIROBI_CENTER.lng,
        revealPhone: false,
        phone: null,
        wantedService: '',
        proposedPrice: null,
        starCount: Number(targetUser.starCount || 0),
      },
    });
    return;
  }

  const dist = isSelf
    ? 0
    : Math.round(
        haversineMeters(
          viewerLat,
          viewerLng,
          targetUser.lat ?? NAIROBI_CENTER.lat,
          targetUser.lng ?? NAIROBI_CENTER.lng
        )
      );
  res.json({
    kind: 'public',
    customer: {
      id: targetUser.id,
      userId: targetUser.id,
      role: 'PU',
      avatarUrl: getUserAvatarUrl(targetUser),
      name: targetUser.isGuest ? 'Guest' : targetUser.username || 'Public User',
      initials: makeInitials(targetUser.isGuest ? 'Guest' : targetUser.username || 'PU'),
      distanceM: dist,
      lat: targetUser.lat ?? NAIROBI_CENTER.lat,
      lng: targetUser.lng ?? NAIROBI_CENTER.lng,
      revealPhone: Boolean(targetUser.revealPhone),
      phone: targetUser.revealPhone && targetUser.phone ? targetUser.phone : null,
      wantedService: String(targetUser.wantedService || ''),
      proposedPrice:
        typeof targetUser.proposedPrice === 'number' && targetUser.proposedPrice > 0
          ? targetUser.proposedPrice
          : null,
      starCount: Number(targetUser.starCount || 0),
    },
  });
});

app.get('/api/public/map/status', requireAuth, (req, res) => {
  const u = users.get(req.session.userId);
  if (!u || u.isGuest) {
    res.json({ eligible: false });
    return;
  }
  const exp = publicMapExpiresAt(u);
  res.json({
    eligible: true,
    active: exp > Date.now(),
    expiresAt: exp,
    renewCost: PUBLIC_MAP_RENEWAL_COST,
    hasLocation: Number.isFinite(u.mapLat),
  });
});

app.post('/api/public/map/renew', requireAuth, (req, res) => {
  const u = users.get(req.session.userId);
  if (!u || u.isGuest) {
    res.status(403).json({ error: 'Register an account to appear on the map' });
    return;
  }
  const cost = PUBLIC_MAP_RENEWAL_COST;
  if (cost > 0) {
    if (Number(u.coinBalance || 0) < cost) {
      res.status(400).json({ error: `You need ${cost} Coins in your wallet to renew map visibility.` });
      return;
    }
    u.coinBalance = Number(u.coinBalance) - cost;
    recordBankingEntry({ source: 'subscription', amount: cost, label: `${u.username} · Public map renewal`, code: 'MAP-RENEW' });
  }
  startPublicMapWindow(u, cost, 'renewal');
  scheduleMapChanged();
  res.json({ ok: true, expiresAt: u.mapExpiresAt, coinBalance: u.coinBalance });
});

// Global public map feed. Backend decides who is visible (subscription expiry, blacklist, opt-out).
// Returns public users + service providers inside the requested viewport; agencies come from /api/bootstrap.
app.get('/api/map/participants', requireAuth, (req, res) => {
  const now = Date.now();
  const q = req.query;
  const west = Number(q.w);
  const south = Number(q.s);
  const east = Number(q.e);
  const north = Number(q.n);
  const hasBox = [west, south, east, north].every((n) => Number.isFinite(n));
  const limit = Math.min(600, Math.max(1, Math.floor(Number(q.limit)) || 300));
  const inBox = (lat, lng) =>
    !hasBox || (lat >= south && lat <= north && (west <= east ? lng >= west && lng <= east : lng >= west || lng <= east));
  const out = [];

  for (const u of users.values()) {
    if (u.isGuest || u.id === req.session.userId) continue;
    if (u.role !== 'public' || findProviderByUserId(u.id)) continue; // providers/agencies are listed from their own record
    if (u.invisible || u.discreet) continue; // user chose not to share a public map location
    if (publicMapExpiresAt(u) <= now) continue; // subscription expired
    if (!Number.isFinite(u.mapLat) || !Number.isFinite(u.mapLng)) continue;
    if (!inBox(u.mapLat, u.mapLng)) continue;
    out.push({
      key: `u:${u.id}`,
      kind: 'public',
      role: 'PU',
      id: u.id,
      userId: u.id,
      avatarUrl: getUserAvatarUrl(u),
      name: chatDisplayName(u),
      lat: u.mapLat,
      lng: u.mapLng,
      online: onlineUsers.has(u.id),
      starCount: Number(u.starCount || 0),
    });
  }
  for (const p of providers.values()) {
    if (p.kind === 'agency' || p.status !== 'active' || p.blacklisted || p.invisible) continue;
    if (!p.posted || !isProviderSubscribed(p)) continue; // expiry enforced here, not in the browser
    const lat = Number(p.lat);
    const lng = Number(p.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || !inBox(lat, lng)) continue;
    out.push({
      key: `p:${p.id}`,
      kind: 'provider',
      role: 'SP',
      id: p.id,
      userId: p.userId || null,
      avatarUrl: p.userId ? getUserAvatarUrl(p.userId) : null,
      name: p.name,
      trade: p.trade,
      lat: coarse(lat),
      lng: coarse(lng),
      online: p.userId ? onlineUsers.has(p.userId) : false,
      starCount: Number(p.starCount || 0),
    });
  }

  const total = out.length;
  if (total > limit) {
    const cLat = hasBox ? (south + north) / 2 : 0;
    const cLng = hasBox ? (west + east) / 2 : 0;
    out.sort((a, b) => (a.lat - cLat) ** 2 + (a.lng - cLng) ** 2 - ((b.lat - cLat) ** 2 + (b.lng - cLng) ** 2));
    out.length = limit;
  }
  res.json({ participants: out, total, truncated: total > limit });
});

io.on('connection', (socket) => {
  socket.data.role = 'public';
  socket.data.invisible = false;

  const applyAuth = (rawToken) => {
    const payload = verifyToken(rawToken);
    if (!payload) return;
    socket.data.session = payload;
    socket.data.userId = payload.userId;
    if (socket.data.presenceUserId !== payload.userId) {
      if (socket.data.presenceUserId) {
        const prevCount = (onlineUsers.get(socket.data.presenceUserId) || 1) - 1;
        if (prevCount <= 0) onlineUsers.delete(socket.data.presenceUserId);
        else onlineUsers.set(socket.data.presenceUserId, prevCount);
      }
      socket.data.presenceUserId = payload.userId;
      const nextCount = (onlineUsers.get(payload.userId) || 0) + 1;
      onlineUsers.set(payload.userId, nextCount);
      if (nextCount === 1) scheduleMapChanged();
    }
    if (payload.role === 'provider' || payload.role === 'public') {
      socket.data.role = payload.role;
    }
    const u = users.get(payload.userId);
    if (u) {
      socket.data.invisible = Boolean(u.invisible || u.discreet);
    }
    socket.join(`user:${payload.userId}`);
    if (payload.adminUnlocked) {
      socket.join('admins');
    }
    socket.emit('auth:ok', { userId: payload.userId });
  };

  applyAuth(socket.handshake.auth?.token);

  socket.on('auth', (data) => {
    applyAuth(data?.token);
  });

  socket.on('invisible', (data) => {
    const inv = Boolean(data?.invisible);
    socket.data.invisible = inv;
    if (socket.data.userId) {
      const u = users.get(socket.data.userId);
      if (u) {
        u.invisible = inv;
        if (u.role === 'public') u.discreet = inv;
      }
      const p = findProviderByUserId(socket.data.userId);
      if (p) p.invisible = inv;
    }
    if (inv) {
      userLocations.delete(socket.id);
    } else if (typeof socket.data.lastLat === 'number' && typeof socket.data.lastLng === 'number') {
      userLocations.set(socket.id, {
        lat: socket.data.lastLat,
        lng: socket.data.lastLng,
        role: socket.data.role || 'public',
        updatedAt: Date.now(),
      });
    }
    pushNearbyUpdates();
  });

  socket.on('loc', (data) => {
    const lat = Number(data?.lat);
    const lng = Number(data?.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
      return;
    }

    if (typeof data?.role === 'string' && ['public', 'provider', 'rider', 'driver'].includes(data.role)) {
      socket.data.role = data.role;
    }
    if (typeof data?.invisible === 'boolean') {
      socket.data.invisible = data.invisible;
    }

    socket.data.lastLat = lat;
    socket.data.lastLng = lng;

    let isBlacklisted = false;
    let movedProvider = null;
    if (socket.data.userId) {
      const u = users.get(socket.data.userId);
      if (u) {
        u.lat = lat;
        u.lng = lng;
        u.locationOn = true;
        if (u.role === 'public' && (u.discreet || u.invisible)) {
          socket.data.invisible = true;
        }
        savePublicMapLocation(u, lat, lng);
      }
      const p = findProviderByUserId(socket.data.userId);
      if (p) {
        isBlacklisted = Boolean(p.blacklisted);
        if (p.kind !== 'agency') {
          p.lat = lat;
          p.lng = lng;
          p.locationOn = true;
          if (p.posted && isProviderSubscribed(p) && !p.blacklisted && !p.invisible) {
            p.isLive = true;
            movedProvider = p;
          }
        }
      }
    }

    if (socket.data.invisible || isBlacklisted) {
      userLocations.delete(socket.id);
    } else {
      const sockUser = socket.data.userId ? users.get(socket.data.userId) : undefined;
      const sockProv = socket.data.userId ? findProviderByUserId(socket.data.userId) : undefined;
      if (sockProv && sockProv.kind === 'agency') {
        userLocations.delete(socket.id);
      } else {
      userLocations.set(socket.id, {
        userId: socket.data.userId || null,
        providerId: sockProv?.id || null,
        name: sockProv?.name || sockUser?.username || 'User',
        lat,
        lng,
        role: socket.data.role || 'public',
        blacklisted: isBlacklisted,
        revealPhone: Boolean(sockUser?.revealPhone),
        phone: sockUser?.revealPhone && sockUser?.phone ? sockUser.phone : null,
        wantedService: sockUser?.wantedService || '',
        proposedPrice: typeof sockUser?.proposedPrice === 'number' ? sockUser.proposedPrice : null,
        updatedAt: Date.now(),
      });
      }
    }

    if (movedProvider) {
      broadcast('provider:moved', {
        providerId: movedProvider.id,
        lat: movedProvider.lat,
        lng: movedProvider.lng,
        live: true,
        posted: true,
      });
    }

    if (socket.data.userId) {
      const sockUser = users.get(socket.data.userId);
      if (sockUser && sockUser.role === 'public' && sockUser.locationOn && !sockUser.discreet && !sockUser.invisible) {
        notifyNearbyProvidersOfPublicUser(sockUser, { forceAlert: false });
      }
    }

    const nearby = computeNearbyFor(lat, lng, socket.data.role || 'public', socket.id);
    socket.emit('nearby', nearby);
    pushNearbyUpdates(socket.id);
  });

  socket.on('disconnect', () => {
    if (socket.data.presenceUserId) {
      const c = (onlineUsers.get(socket.data.presenceUserId) || 1) - 1;
      if (c <= 0) {
        onlineUsers.delete(socket.data.presenceUserId);
        scheduleMapChanged();
      } else {
        onlineUsers.set(socket.data.presenceUserId, c);
      }
    }
    userLocations.delete(socket.id);
    pushNearbyUpdates(socket.id);
  });
});

// Serve prebuilt MapLibre GL worker cleanly without Vite HMR transforms
app.get('/maplibre-gl-worker.mjs', (_req, res) => {
  res.setHeader('Content-Type', 'text/javascript; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=86400');
  res.sendFile(path.resolve(process.cwd(), 'node_modules/maplibre-gl/dist/maplibre-gl-worker.mjs'));
});

app.get('/api/health', (_req, res) => {
  res.json({ ok: true });
});

app.get('/api/photos/:id', (req, res) => {
  const photoId = Number(req.params.id);
  if (!Number.isInteger(photoId)) {
    res.status(400).send('Invalid photo ID');
    return;
  }
  const row = providerPhotos.get(photoId);
  if (!row) {
    res.status(404).send('Not found');
    return;
  }
  res.setHeader('Content-Type', row.mimeType);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.send(row.imageData);
});

app.get('/api/avatars/:userId', (req, res) => {
  const u = users.get(req.params.userId);
  if (!u || !u.avatarData || !u.avatarMime) {
    res.status(404).send('Not found');
    return;
  }
  res.setHeader('Content-Type', u.avatarMime);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.send(u.avatarData);
});

app.post('/api/profile/photo', requireAuth, (req, res) => {
  const u = users.get(req.session.userId);
  if (!u || u.isGuest) {
    res.status(403).json({ error: 'Register an account to upload a profile photo' });
    return;
  }
  const raw = typeof req.body?.imageData === 'string' ? req.body.imageData.trim() : '';
  const match = raw.match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/);
  if (!match) {
    res.status(400).json({ error: 'Upload a valid JPEG, PNG, or WebP image' });
    return;
  }
  const mimeType = match[1];
  const buf = Buffer.from(match[2], 'base64');
  if (buf.length === 0 || buf.length > 300 * 1024) {
    res.status(400).json({ error: 'Profile photo must be 300 KB or smaller' });
    return;
  }
  if (!validateImageMagic(buf, mimeType)) {
    res.status(400).json({ error: 'Invalid or corrupted image file' });
    return;
  }
  u.avatarMime = mimeType;
  u.avatarData = buf;
  u.avatarVersion = Date.now();
  broadcast('avatar:changed', { userId: u.id, avatarVersion: u.avatarVersion });
  res.json({ ok: true, avatarVersion: u.avatarVersion, avatarUrl: getUserAvatarUrl(u) });
});

app.delete('/api/profile/photo', requireAuth, (req, res) => {
  const u = users.get(req.session.userId);
  if (!u || u.isGuest) {
    res.status(403).json({ error: 'Register an account to manage your profile photo' });
    return;
  }
  u.avatarMime = null;
  u.avatarData = null;
  u.avatarVersion = null;
  broadcast('avatar:changed', { userId: u.id, avatarVersion: null });
  res.json({ ok: true, avatarVersion: null, avatarUrl: null });
});

app.post('/api/auth/register', (req, res) => {
  const { username, password, role } = req.body || {};
  const cleanUser = typeof username === 'string' ? username.trim() : '';
  const cleanPass = typeof password === 'string' ? password : '';
  const isAgencySignup = role === 'agency';
  const chosenRole = role === 'provider' || isAgencySignup ? 'provider' : 'public';

  if (!cleanUser || !cleanPass) {
    res.status(400).json({ error: 'Enter a username and password' });
    return;
  }
  if (cleanUser.length > 40) {
    res.status(400).json({ error: 'Username is too long' });
    return;
  }

  if (usersByName.has(cleanUser.toLowerCase())) {
    res.status(409).json({ error: 'Username already exists. Try logging in.' });
    return;
  }

  const userId = crypto.randomUUID();
  const pwHash = hashPassword(cleanPass);
  const angle = Math.random() * Math.PI * 2;
  const dist = 25 + Math.random() * 55;
  const coords = offsetLatLng(NAIROBI_CENTER.lat, NAIROBI_CENTER.lng, dist, angle);

  const newUserRow = {
    id: userId,
    username: cleanUser,
    passwordHash: pwHash,
    role: chosenRole,
    isGuest: false,
    coinBalance: 0,
    locationOn: false,
    invisible: false,
    discreet: false,
    revealPhone: false,
    phone: '',
    wantedService: '',
    proposedPrice: null,
    newcomerAlertSent: role === 'provider',
    starCount: 0,
    lat: coords.lat,
    lng: coords.lng,
    ...(chosenRole === 'public' ? { mapLat: coarse(coords.lat), mapLng: coarse(coords.lng), mapSavedAt: Date.now() } : {}),
    createdAt: Date.now(),
  };
  users.set(userId, newUserRow);
  usersByName.set(cleanUser.toLowerCase(), userId);
  startPublicMapWindow(newUserRow, 0, 'initial');
  pushChat({ kind: 'join', userId, name: cleanUser });
  scheduleMapChanged();

  if (role === 'provider') {
    broadcastAlertToPublicUsers({
      providerId: 0,
      providerUserId: userId,
      providerName: cleanUser,
      providerInitials: makeInitials(cleanUser),
      alertType: 'newcomer',
      message: 'just signed up to PopApp as a new service provider!',
    });
  }

  const token = signToken({
    userId,
    username: cleanUser,
    role: chosenRole,
    isGuest: false,
    adminUnlocked: false,
  });

  res.status(201).json({
    token,
    user: {
      id: userId,
      name: cleanUser,
      role: chosenRole,
      isGuest: false,
      adminUnlocked: false,
      avatarUrl: null,
      coinBalance: 0,
      locationOn: false,
      invisible: false,
      discreet: false,
      appearOnMap: true,
      revealPhone: false,
      phone: '',
      wantedService: '',
      proposedPrice: null,
      lat: coords.lat,
      lng: coords.lng,
    },
  });
});

app.post('/api/auth/login', (req, res) => {
  const { username, password } = req.body || {};
  const cleanUser = typeof username === 'string' ? username.trim() : '';
  const cleanPass = typeof password === 'string' ? password : '';

  if (!cleanUser || !cleanPass) {
    res.status(400).json({ error: 'Enter a username and password' });
    return;
  }

  const uid = usersByName.get(cleanUser.toLowerCase());
  const user = uid ? users.get(uid) : undefined;

  if (!user || user.isGuest || !verifyPassword(cleanPass, user.passwordHash)) {
    res.status(401).json({ error: 'Invalid username or password' });
    return;
  }

  const safeRole = user.role === 'provider' ? 'provider' : 'public';
  const token = signToken({
    userId: user.id,
    username: user.username,
    role: safeRole,
    isGuest: false,
    adminUnlocked: false,
  });

  res.json({
    token,
    user: {
      id: user.id,
      name: user.username,
      role: safeRole,
      isGuest: false,
      adminUnlocked: false,
      avatarUrl: getUserAvatarUrl(user),
      coinBalance: Number(user.coinBalance || 0),
      locationOn: Boolean(user.locationOn),
      invisible: Boolean(user.invisible),
      discreet: Boolean(user.discreet),
      appearOnMap: !Boolean(user.discreet || user.invisible),
      revealPhone: Boolean(user.revealPhone),
      phone: String(user.phone || ''),
      wantedService: String(user.wantedService || ''),
      proposedPrice: typeof user.proposedPrice === 'number' ? user.proposedPrice : null,
      lat: user.lat ?? NAIROBI_CENTER.lat,
      lng: user.lng ?? NAIROBI_CENTER.lng,
    },
  });
});

app.post('/api/auth/guest', (req, res) => {
  const { role } = req.body || {};
  const safeRole = role === 'provider' ? 'provider' : 'public';
  const userId = `guest-${crypto.randomUUID()}`;
  const guestName = 'Guest';

  users.set(userId, {
    id: userId,
    username: guestName,
    passwordHash: '',
    role: safeRole,
    isGuest: true,
    coinBalance: 0,
    locationOn: false,
    invisible: false,
    discreet: false,
    revealPhone: false,
    phone: '',
    wantedService: '',
    proposedPrice: null,
    starCount: 0,
    lat: NAIROBI_CENTER.lat,
    lng: NAIROBI_CENTER.lng,
    createdAt: Date.now(),
  });

  const token = signToken({
    userId,
    username: guestName,
    role: safeRole,
    isGuest: true,
    adminUnlocked: false,
  });

  res.json({
    token,
    user: {
      id: userId,
      name: guestName,
      role: safeRole,
      isGuest: true,
      adminUnlocked: false,
      coinBalance: 0,
      locationOn: false,
      invisible: false,
      discreet: false,
      appearOnMap: true,
      revealPhone: false,
      phone: '',
      wantedService: '',
      proposedPrice: null,
      lat: NAIROBI_CENTER.lat,
      lng: NAIROBI_CENTER.lng,
    },
  });
});

app.post('/api/auth/logout', requireAuth, (req, res) => {
  const userId = req.session.userId;
  for (const s of io.sockets.sockets.values()) {
    if (s.data.userId === userId) {
      userLocations.delete(s.id);
    }
  }
  io.in(`user:${userId}`).disconnectSockets(false);
  pushNearbyUpdates();
  res.json({ ok: true });
});

app.post('/api/auth/role', requireAuth, (req, res) => {
  const session = req.session;
  const { role } = req.body || {};
  if (role !== 'public' && role !== 'provider' && role !== 'admin') {
    res.status(400).json({ error: 'Invalid role' });
    return;
  }

  if (role === 'admin' && !session.adminUnlocked) {
    res.json({
      requiresAdminAuth: true,
      adminConfigured: Boolean(adminPasscodeHash),
    });
    return;
  }

  const userRow = users.get(session.userId);
  if (userRow && (role === 'public' || role === 'provider')) {
    userRow.role = role;
  }

  for (const s of io.sockets.sockets.values()) {
    if (s.data.userId === session.userId && (role === 'public' || role === 'provider')) {
      s.data.role = role;
      const existingLoc = userLocations.get(s.id);
      if (existingLoc) {
        existingLoc.role = role;
      }
    }
  }
  pushNearbyUpdates();

  const token = signToken({
    userId: session.userId,
    username: session.username,
    role,
    isGuest: session.isGuest,
    adminUnlocked: session.adminUnlocked,
  });

  res.json({
    token,
    user: {
      id: session.userId,
      name: session.username,
      role,
      isGuest: session.isGuest,
      adminUnlocked: session.adminUnlocked,
      avatarUrl: getUserAvatarUrl(userRow),
      coinBalance: Number(userRow?.coinBalance || 0),
      locationOn: Boolean(userRow?.locationOn),
      invisible: Boolean(userRow?.invisible),
      discreet: Boolean(userRow?.discreet),
      appearOnMap: !Boolean(userRow?.discreet || userRow?.invisible),
      revealPhone: Boolean(userRow?.revealPhone),
      phone: String(userRow?.phone || ''),
      wantedService: String(userRow?.wantedService || ''),
      proposedPrice: typeof userRow?.proposedPrice === 'number' ? userRow.proposedPrice : null,
      lat: userRow?.lat ?? NAIROBI_CENTER.lat,
      lng: userRow?.lng ?? NAIROBI_CENTER.lng,
    },
  });
});

app.post('/api/location', requireAuth, (req, res) => {
  const session = req.session;
  const { enabled, invisible, lat, lng } = req.body || {};
  const u = users.get(session.userId);
  const on = typeof enabled === 'boolean' ? enabled : Boolean(u?.locationOn);
  const inv = typeof invisible === 'boolean' ? invisible : Boolean(u?.invisible);

  const cleanLat = typeof lat === 'number' && Number.isFinite(lat) ? lat : u?.lat ?? NAIROBI_CENTER.lat;
  const cleanLng = typeof lng === 'number' && Number.isFinite(lng) ? lng : u?.lng ?? NAIROBI_CENTER.lng;

  const wasLocationOn = Boolean(u?.locationOn);
  if (u) {
    u.locationOn = on;
    u.invisible = inv;
    if (u.role === 'public' && typeof invisible === 'boolean') {
      u.discreet = inv;
    }
    u.lat = cleanLat;
    u.lng = cleanLng;
    if (on) savePublicMapLocation(u, cleanLat, cleanLng);
    if (typeof invisible === 'boolean' || typeof enabled === 'boolean') scheduleMapChanged();
  }

  const myProvider = findProviderByUserId(session.userId);
  if (myProvider && myProvider.kind !== 'agency') {
    myProvider.locationOn = on;
    myProvider.invisible = inv;
    myProvider.isLive =
      Boolean(myProvider.posted) &&
      on &&
      !inv &&
      !myProvider.blacklisted &&
      isProviderSubscribed(myProvider);
    myProvider.lat = cleanLat;
    myProvider.lng = cleanLng;
  }

  for (const s of io.sockets.sockets.values()) {
    if (s.data.userId === session.userId) {
      s.data.invisible = inv || Boolean(u?.role === 'public' && u?.discreet);
      if (!on || s.data.invisible || myProvider?.blacklisted || myProvider?.kind === 'agency') {
        userLocations.delete(s.id);
      } else {
        s.data.lastLat = cleanLat;
        s.data.lastLng = cleanLng;
        userLocations.set(s.id, {
          userId: u?.id || session.userId,
          providerId: myProvider?.id || null,
          name: myProvider?.name || u?.username || 'User',
          lat: cleanLat,
          lng: cleanLng,
          role: s.data.role || session.role || 'public',
          blacklisted: Boolean(myProvider?.blacklisted),
          revealPhone: Boolean(u?.revealPhone),
          phone: u?.revealPhone && u?.phone ? u.phone : null,
          wantedService: u?.wantedService || '',
          proposedPrice: typeof u?.proposedPrice === 'number' ? u.proposedPrice : null,
          updatedAt: Date.now(),
        });
      }
    }
  }
  if (myProvider && myProvider.posted && myProvider.isLive && !myProvider.blacklisted && !myProvider.invisible) {
    broadcast('provider:moved', {
      providerId: myProvider.id,
      lat: myProvider.lat,
      lng: myProvider.lng,
      live: true,
      posted: true,
    });
  }
  if (u && u.role === 'public' && on && !inv && !u.discreet) {
    notifyNearbyProvidersOfPublicUser(u, { forceAlert: !wasLocationOn || Boolean(enabled === true) });
  }
  pushNearbyUpdates();
  broadcast('presence:updated', { userId: session.userId, locationOn: on, invisible: inv });
  res.json({ locationOn: on, invisible: inv, lat: cleanLat, lng: cleanLng });
});

app.post('/api/public/settings', requireAuth, (req, res) => {
  const session = req.session;
  const u = users.get(session.userId);
  if (!u) {
    res.status(401).json({ error: 'User account not found' });
    return;
  }

  const { appearOnMap, discreet, revealPhone, phone, wantedService, proposedPrice, locationOn, lat, lng } =
    req.body || {};

  if (typeof phone === 'string') {
    const cleanPhone = phone.replace(/[^\d+\s()-]/g, '').trim().slice(0, 24);
    u.phone = cleanPhone;
  }

  if (typeof wantedService === 'string') {
    u.wantedService = wantedService.trim().slice(0, 80);
  }

  if (proposedPrice !== undefined) {
    if (proposedPrice === null || String(proposedPrice).trim() === '') {
      u.proposedPrice = null;
    } else {
      const parsedPrice = Math.round(Number(proposedPrice));
      if (!Number.isFinite(parsedPrice) || parsedPrice < 1 || parsedPrice > 1000000) {
        res.status(400).json({ error: 'Enter a valid proposed price (KES 1 - 1,000,000)' });
        return;
      }
      u.proposedPrice = parsedPrice;
    }
  }

  if (typeof revealPhone === 'boolean') {
    if (revealPhone && u.phone.replace(/\D/g, '').length < 9) {
      res.status(400).json({ error: 'Enter a valid mobile number before enabling Reveal phone number' });
      return;
    }
    u.revealPhone = revealPhone;
  }

  let nextDiscreet = Boolean(u.discreet);
  if (typeof discreet === 'boolean') {
    nextDiscreet = discreet;
  } else if (typeof appearOnMap === 'boolean') {
    nextDiscreet = !appearOnMap;
  }
  u.discreet = nextDiscreet;
  u.invisible = nextDiscreet;

  if (typeof locationOn === 'boolean') {
    u.locationOn = locationOn;
  }
  if (typeof lat === 'number' && Number.isFinite(lat) && lat >= -90 && lat <= 90) {
    u.lat = lat;
  }
  if (typeof lng === 'number' && Number.isFinite(lng) && lng >= -180 && lng <= 180) {
    u.lng = lng;
  }

  for (const s of io.sockets.sockets.values()) {
    if (s.data.userId === session.userId) {
      s.data.invisible = nextDiscreet;
      if (!u.locationOn || nextDiscreet) {
        userLocations.delete(s.id);
      } else {
        s.data.lastLat = u.lat;
        s.data.lastLng = u.lng;
        userLocations.set(s.id, {
          userId: u.id,
          providerId: null,
          name: u.username,
          lat: u.lat,
          lng: u.lng,
          role: 'public',
          blacklisted: false,
          revealPhone: Boolean(u.revealPhone),
          phone: u.revealPhone && u.phone ? u.phone : null,
          wantedService: u.wantedService || '',
          proposedPrice: typeof u.proposedPrice === 'number' ? u.proposedPrice : null,
          updatedAt: Date.now(),
        });
      }
    }
  }
  if (u.role === 'public' && u.locationOn && !nextDiscreet) {
    notifyNearbyProvidersOfPublicUser(u, { forceAlert: true });
  }
  if (u.locationOn && !nextDiscreet) {
    savePublicMapLocation(u, u.lat, u.lng);
  }
  scheduleMapChanged();
  pushNearbyUpdates();
  broadcast('presence:updated', { userId: session.userId, locationOn: u.locationOn, discreet: nextDiscreet });

  res.json({
    ok: true,
    settings: {
      locationOn: Boolean(u.locationOn),
      discreet: Boolean(u.discreet),
      appearOnMap: !Boolean(u.discreet),
      revealPhone: Boolean(u.revealPhone),
      phone: String(u.phone || ''),
      wantedService: String(u.wantedService || ''),
      proposedPrice: typeof u.proposedPrice === 'number' ? u.proposedPrice : null,
    },
  });
});

app.get('/api/admin/status', requireAuth, (req, res) => {
  res.json({
    configured: Boolean(adminPasscodeHash),
    viaEnv: false,
    unlocked: Boolean(req.session?.adminUnlocked),
  });
});

app.post('/api/admin/claim', requireAuth, (req, res) => {
  const session = req.session;
  if (adminPasscodeHash) {
    res.status(409).json({ error: 'Admin passcode is already configured. Please unlock instead.' });
    return;
  }

  const { passcode } = req.body || {};
  const clean = typeof passcode === 'string' ? passcode.trim() : '';
  if (clean.length < 4) {
    res.status(400).json({ error: 'Choose an admin passcode (at least 4 characters)' });
    return;
  }

  adminPasscodeHash = hashPassword(clean);

  const token = signToken({
    userId: session.userId,
    username: session.username,
    role: 'admin',
    isGuest: session.isGuest,
    adminUnlocked: true,
  });

  res.json({
    token,
    user: {
      id: session.userId,
      name: session.username,
      role: 'admin',
      isGuest: session.isGuest,
      adminUnlocked: true,
      locationOn: false,
      invisible: false,
      lat: NAIROBI_CENTER.lat,
      lng: NAIROBI_CENTER.lng,
    },
  });
});

app.post('/api/admin/unlock', requireAuth, (req, res) => {
  const session = req.session;
  const { passcode } = req.body || {};
  const clean = typeof passcode === 'string' ? passcode.trim() : '';

  if (!clean || !adminPasscodeHash || !verifyPassword(clean, adminPasscodeHash)) {
    res.status(403).json({ error: 'Incorrect admin passcode' });
    return;
  }

  const token = signToken({
    userId: session.userId,
    username: session.username,
    role: 'admin',
    isGuest: session.isGuest,
    adminUnlocked: true,
  });

  res.json({
    token,
    user: {
      id: session.userId,
      name: session.username,
      role: 'admin',
      isGuest: session.isGuest,
      adminUnlocked: true,
      locationOn: false,
      invisible: false,
      lat: NAIROBI_CENTER.lat,
      lng: NAIROBI_CENTER.lng,
    },
  });
});

app.get('/api/bootstrap', (req, res) => {
  const session = getOptionalSession(req);
  const alertRows = alerts.slice(0, 30).map((a) => {
    const p = a.provider_id ? providers.get(a.provider_id) : undefined;
    const provUid = p?.userId || a.provider_user_id || null;
    return {
      id: a.id,
      provider_id: a.provider_id || 0,
      provider_user_id: provUid,
      provider_avatar_url: provUid ? getUserAvatarUrl(provUid) : null,
      alert_type: a.alert_type || 'activity',
      is_global: Boolean(a.is_global),
      message: a.message,
      service_name: a.service_name || '',
      offer_price: typeof a.offer_price === 'number' ? a.offer_price : null,
      time_label: a.time_label,
      provider_name: p?.name || a.provider_name || 'Provider',
      provider_initials: p?.initials || a.provider_initials || 'PA',
    };
  });

  if (!session) {
    res.json({ providers: [], alerts: alertRows, user: null });
    return;
  }

  const userRow = users.get(session.userId);
  const userLocationOn = Boolean(userRow?.locationOn);
  const userInvisible = Boolean(userRow?.invisible);
  const userLat = userRow?.lat ?? NAIROBI_CENTER.lat;
  const userLng = userRow?.lng ?? NAIROBI_CENTER.lng;

  const activeProviders = Array.from(providers.values()).filter(
    (p) => p.status === 'active' && !p.blacklisted && p.kind !== 'agency'
  );
  const allSerialized = activeProviders.map((row) => {
    const dMeters = userLocationOn
      ? Math.round(haversineMeters(userLat, userLng, row.lat, row.lng))
      : row.distanceM;
    return serializeProvider(row, false, dMeters, session.userId);
  });

  const followedIds = [];
  const likedIds = [];
  for (const p of activeProviders) {
    if (follows.has(`${session.userId}:${p.id}`)) followedIds.push(p.id);
    if (likes.has(`${session.userId}:${p.id}`)) likedIds.push(p.id);
  }

  const activity = Array.from(orders.values())
    .filter((o) => o.clientUserId === session.userId && o.status === 'completed')
    .sort((a, b) => (b.completedAt || 0) - (a.completedAt || 0))
    .slice(0, 30)
    .map((o) => {
      const p = providers.get(o.providerId);
      return {
        id: o.id,
        d: o.completedAt,
        p: p?.name || 'Provider',
        i: p?.initials || 'PA',
        providerUserId: p?.userId || null,
        avatarUrl: p?.userId ? getUserAvatarUrl(p.userId) : null,
        s: o.serviceName,
        f: o.price + o.tip,
        r: o.rating,
      };
    });

  const incomingOffers = serviceOffers
    .filter((so) => so.customer_user_id === session.userId)
    .slice(0, 20)
    .map((so) => {
      const p = providers.get(so.provider_id);
      return {
        id: so.id,
        service_name: so.service_name,
        price: so.price,
        message: so.message,
        created_at: so.created_at,
        provider_id: so.provider_id,
        provider_user_id: p?.userId || null,
        provider_avatar_url: p?.userId ? getUserAvatarUrl(p.userId) : null,
        provider_name: p?.name || 'Provider',
        provider_initials: p?.initials || 'PA',
      };
    });

  const myProviderRow = findProviderByUserId(session.userId);
  const mySerializedProvider = myProviderRow ? serializeProvider(myProviderRow, true) : null;
  const mySubscribed = myProviderRow ? isProviderSubscribed(myProviderRow) : false;

  const pendingRequests =
    myProviderRow && mySubscribed
      ? Array.from(orders.values())
          .filter((o) => o.status === 'pending' && o.providerId === myProviderRow.id)
          .sort((a, b) => b.createdAt - a.createdAt)
          .slice(0, 20)
          .map((o) => ({
            id: o.id,
            role: 'PU',
            n: o.clientName,
            i: o.clientInitials,
            s: o.serviceName,
            d: o.distanceLabel,
            p: o.price,
            providerId: o.providerId,
            clientPhone: o.clientPhone || null,
          }))
      : [];

  const nearbyCustomers = Array.from(users.values())
    .filter(
      (u) =>
        u.role === 'public' &&
        (u.locationOn || u.id.startsWith('pub-seed-')) &&
        !u.discreet &&
        !u.invisible &&
        u.id !== session.userId
    )
    .map((c) => {
      const dist = Math.round(
        haversineMeters(userLat, userLng, c.lat ?? NAIROBI_CENTER.lat, c.lng ?? NAIROBI_CENTER.lng)
      );
      return {
        id: c.id,
        userId: c.id,
        role: 'PU',
        avatarUrl: getUserAvatarUrl(c),
        name: c.username,
        initials: makeInitials(c.username),
        distanceM: dist,
        lat: c.lat ?? NAIROBI_CENTER.lat,
        lng: c.lng ?? NAIROBI_CENTER.lng,
        revealPhone: Boolean(c.revealPhone),
        phone: c.revealPhone && c.phone ? c.phone : null,
        wantedService: String(c.wantedService || ''),
        proposedPrice: typeof c.proposedPrice === 'number' && c.proposedPrice > 0 ? c.proposedPrice : null,
        starCount: Number(c.starCount || 0),
      };
    })
    .filter((c) => !userLocationOn || c.distanceM <= 100 || c.id.startsWith('pub-seed-'))
    .slice(0, 15);

  const myDeposits = deposits.filter((d) => d.userId === session.userId).slice(0, 15);
  const myNotifs = notifications.filter((n) => n.userId === session.userId).slice(0, 30);
  const myWithdrawals = myProviderRow
    ? withdrawals.filter((w) => w.providerId === myProviderRow.id).slice(0, 15)
    : [];
  const myCoinTransfers = coinTransfers
    .filter(
      (ct) =>
        ct.fromUserId === session.userId ||
        (myProviderRow && ct.toProviderId === myProviderRow.id)
    )
    .slice(0, 20);

  // Anyone who signs up or logs in can see active posted/subscribed non-blacklisted service providers on the map
  const visibleProviders = allSerialized.filter(
    (p) =>
      p.posted &&
      p.subscribed &&
      !p.blacklisted &&
      !providers.get(p.id)?.invisible &&
      (!userLocationOn || p.d <= 100 || !p.userId)
  );

  const recentChatsMap = new Map();
  for (const m of messages) {
    if (m.userId === session.userId) {
      const p = providers.get(m.providerId);
      if (p && !p.blacklisted && isProviderSubscribed(p)) {
        recentChatsMap.set(p.id, {
          providerId: p.id,
          providerUserId: p.userId || null,
          avatarUrl: p.userId ? getUserAvatarUrl(p.userId) : null,
          providerName: p.name,
          providerInitials: p.initials,
          lastSender: m.sender,
          lastMessage: m.body,
          createdAt: m.createdAt,
        });
      }
    }
  }
  const recentChats = Array.from(recentChatsMap.values()).sort((a, b) => b.createdAt - a.createdAt);

  const providerInboxMap = new Map();
  if (myProviderRow) {
    for (const m of messages) {
      if (m.providerId === myProviderRow.id && m.userId !== session.userId) {
        const senderUser = users.get(m.userId);
        if (senderUser) {
          providerInboxMap.set(m.userId, {
            userId: senderUser.id,
            avatarUrl: getUserAvatarUrl(senderUser),
            userName: senderUser.username,
            userInitials: makeInitials(senderUser.username),
            userRole: senderUser.role,
            lastSender: m.sender,
            lastMessage: m.body,
            createdAt: m.createdAt,
          });
        }
      }
    }
  }
  const providerInbox = Array.from(providerInboxMap.values()).sort((a, b) => b.createdAt - a.createdAt);

  res.json({
    providers: visibleProviders,
    agencies: Array.from(providers.values()).filter(isAgencyPublished).map(serializeAgencyPublic),
    alerts: alertRows,
    recentChats,
    providerInbox,
    user: {
      id: session.userId,
      name: session.username,
      role: session.role,
      isGuest: session.isGuest,
      adminUnlocked: session.adminUnlocked,
      avatarUrl: getUserAvatarUrl(userRow),
      coinBalance: Number(userRow?.coinBalance || 0),
      locationOn: userLocationOn,
      invisible: userInvisible,
      discreet: Boolean(userRow?.discreet || userInvisible),
      appearOnMap: !Boolean(userRow?.discreet || userInvisible),
      revealPhone: Boolean(userRow?.revealPhone),
      phone: String(userRow?.phone || ''),
      wantedService: String(userRow?.wantedService || ''),
      proposedPrice: typeof userRow?.proposedPrice === 'number' ? userRow.proposedPrice : null,
      starCount: Number((myProviderRow ? myProviderRow.starCount : userRow?.starCount) || 0),
      accountKey: myProviderRow ? `p:${myProviderRow.id}` : `u:${session.userId}`,
      lat: userLat,
      lng: userLng,
    },
    followedIds,
    likedIds,
    starredAccountIds: getStarredIdsForViewer(session.userId),
    activity,
    incomingOffers,
    nearbyCustomers,
    notifications: myNotifs,
    myDeposits,
    myWithdrawals,
    myCoinTransfers,
    myProviderProfile: mySerializedProvider,
    providerDashboard: {
      earnings: myProviderRow ? myProviderRow.earnings : 0,
      jobs: myProviderRow ? myProviderRow.jobsCount : 0,
      balance: myProviderRow ? myProviderRow.walletBalance : 0,
      posted: mySerializedProvider ? mySerializedProvider.posted : false,
      live: mySerializedProvider ? mySerializedProvider.live : false,
      subscribed: mySubscribed,
      blacklisted: Boolean(myProviderRow?.blacklisted),
      daysLeft: mySerializedProvider ? mySerializedProvider.daysLeft : 0,
      photoCount: mySerializedProvider ? mySerializedProvider.photoCount : 0,
      rating: myProviderRow ? myProviderRow.rating : 5.0,
      requests: pendingRequests,
      pendingDepositCount: myDeposits.filter((d) => d.status === 'pending').length,
    },
  });
});

app.post('/api/providers/:id/follow', requireAuth, (req, res) => {
  const providerId = Number(req.params.id);
  const userId = req.session.userId;
  const p = providers.get(providerId);
  if (!Number.isInteger(providerId) || !p) {
    res.status(400).json({ error: 'Invalid provider' });
    return;
  }

  const key = `${userId}:${providerId}`;
  let following = false;
  if (follows.has(key)) {
    follows.delete(key);
    p.followersCount = Math.max(0, p.followersCount - 1);
    following = false;
  } else {
    follows.add(key);
    p.followersCount += 1;
    following = true;
    if (chatCooldownOk('follow', userId, providerId, 60000)) {
      pushChat({ kind: 'follow', userId, name: chatDisplayName(users.get(userId)), target: p.name });
    }
  }

  broadcast('provider:updated', serializeProvider(p));
  res.json({ following, followers: p.followersCount });
});

app.post('/api/providers/:id/like', requireAuth, (req, res) => {
  const providerId = Number(req.params.id);
  const userId = req.session.userId;
  const p = providers.get(providerId);
  if (!Number.isInteger(providerId) || !p) {
    res.status(400).json({ error: 'Invalid provider' });
    return;
  }

  const key = `${userId}:${providerId}`;
  let liked = false;
  if (likes.has(key)) {
    likes.delete(key);
    p.likesCount = Math.max(0, p.likesCount - 1);
    liked = false;
  } else {
    likes.add(key);
    p.likesCount += 1;
    liked = true;
    if (chatCooldownOk('like', userId, providerId, 60000)) {
      pushChat({ kind: 'like', userId, name: chatDisplayName(users.get(userId)), target: p.name });
    }
  }

  broadcast('provider:updated', serializeProvider(p));
  res.json({ liked, likes: p.likesCount });
});

function getViewerAccountKey(viewerUserId) {
  const myProv = findProviderByUserId(viewerUserId);
  return myProv ? `p:${myProv.id}` : `u:${viewerUserId}`;
}

function resolveStarTarget(rawAccountId) {
  const raw = typeof rawAccountId === 'string' ? rawAccountId.trim() : '';
  if (!raw) return null;
  if (raw.startsWith('p:') || raw.startsWith('provider:') || raw.startsWith('agency:')) {
    const numId = Number(raw.split(':').slice(1).join(':'));
    if (!Number.isInteger(numId)) return null;
    const prov = providers.get(numId);
    if (!prov) return null;
    return { canonicalId: `p:${prov.id}`, kind: 'provider', record: prov, ownerUserId: prov.userId || null };
  }
  if (raw.startsWith('u:') || raw.startsWith('user:')) {
    const uid = raw.split(':').slice(1).join(':');
    const usr = users.get(uid);
    if (!usr) return null;
    const linkedProv = findProviderByUserId(uid);
    if (linkedProv) {
      return { canonicalId: `p:${linkedProv.id}`, kind: 'provider', record: linkedProv, ownerUserId: uid };
    }
    return { canonicalId: `u:${usr.id}`, kind: 'user', record: usr, ownerUserId: usr.id };
  }
  return null;
}

function isSelfStarTarget(viewerUserId, target) {
  if (!target) return false;
  if (target.ownerUserId && target.ownerUserId === viewerUserId) return true;
  return target.canonicalId === `u:${viewerUserId}`;
}

function getStarredIdsForViewer(viewerUserId) {
  const fromKey = getViewerAccountKey(viewerUserId);
  const out = [];
  for (const s of stars.values()) {
    if (s.from_account_id === fromKey || s.from_user_id === viewerUserId) {
      out.push(s.to_account_id);
    }
  }
  return out;
}

function hasStarredAccount(viewerUserId, rawToAccountId) {
  const target = resolveStarTarget(rawToAccountId);
  if (!target) return false;
  const fromKey = getViewerAccountKey(viewerUserId);
  if (stars.has(`${fromKey}->${target.canonicalId}`)) return true;
  for (const s of stars.values()) {
    if (s.from_user_id === viewerUserId && s.to_account_id === target.canonicalId) return true;
  }
  return false;
}

function getStarCountForAccount(rawAccountId) {
  const target = resolveStarTarget(rawAccountId);
  if (!target) return 0;
  return Number(target.record.starCount || 0);
}

app.get('/api/stars/status', requireAuth, (req, res) => {
  const toAccountId = typeof req.query?.toAccountId === 'string' ? req.query.toAccountId : '';
  const target = resolveStarTarget(toAccountId);
  if (!target) {
    res.status(404).json({ error: 'Account not found' });
    return;
  }
  res.json({
    toAccountId: target.canonicalId,
    hasStarred: hasStarredAccount(req.session.userId, target.canonicalId),
    starCount: getStarCountForAccount(target.canonicalId),
  });
});

app.get('/api/stars/count/:accountId', requireAuth, (req, res) => {
  const target = resolveStarTarget(req.params.accountId);
  if (!target) {
    res.status(404).json({ error: 'Account not found' });
    return;
  }
  res.json({
    toAccountId: target.canonicalId,
    starCount: getStarCountForAccount(target.canonicalId),
  });
});

app.post('/api/stars', requireAuth, (req, res) => {
  const viewerUserId = req.session.userId;
  const target = resolveStarTarget(req.body?.toAccountId);
  if (!target) {
    res.status(404).json({ error: 'Account not found' });
    return;
  }
  if (isSelfStarTarget(viewerUserId, target)) {
    res.status(400).json({ error: 'You cannot star your own account' });
    return;
  }
  const fromKey = getViewerAccountKey(viewerUserId);
  if (hasStarredAccount(viewerUserId, target.canonicalId)) {
    res.status(409).json({
      error: 'Already starred',
      toAccountId: target.canonicalId,
      starred: true,
      starCount: Number(target.record.starCount || 0),
    });
    return;
  }
  const storeKey = `${fromKey}->${target.canonicalId}`;
  stars.set(storeKey, {
    id: nextStarId++,
    from_account_id: fromKey,
    from_user_id: viewerUserId,
    to_account_id: target.canonicalId,
    created_at: Date.now(),
  });
  target.record.starCount = Math.max(0, Number(target.record.starCount || 0) + 1);
  if (target.kind === 'provider' && target.ownerUserId) {
    const ownerUser = users.get(target.ownerUserId);
    if (ownerUser) ownerUser.starCount = target.record.starCount;
  }
  broadcast('star:updated', {
    toAccountId: target.canonicalId,
    starCount: target.record.starCount,
  });
  res.status(201).json({
    ok: true,
    starred: true,
    toAccountId: target.canonicalId,
    starCount: target.record.starCount,
  });
});

app.delete('/api/stars/:toAccountId', requireAuth, (req, res) => {
  const viewerUserId = req.session.userId;
  const target = resolveStarTarget(req.params.toAccountId);
  if (!target) {
    res.status(404).json({ error: 'Account not found' });
    return;
  }
  let removed = false;
  for (const [k, s] of stars.entries()) {
    if (
      (s.from_account_id === getViewerAccountKey(viewerUserId) || s.from_user_id === viewerUserId) &&
      s.to_account_id === target.canonicalId
    ) {
      stars.delete(k);
      removed = true;
    }
  }
  if (removed) {
    target.record.starCount = Math.max(0, Number(target.record.starCount || 0) - 1);
    if (target.kind === 'provider' && target.ownerUserId) {
      const ownerUser = users.get(target.ownerUserId);
      if (ownerUser) ownerUser.starCount = target.record.starCount;
    }
    broadcast('star:updated', {
      toAccountId: target.canonicalId,
      starCount: target.record.starCount,
    });
  }
  res.json({
    ok: true,
    starred: false,
    toAccountId: target.canonicalId,
    starCount: Number(target.record.starCount || 0),
  });
});

app.post('/api/providers/:id/flag', requireAuth, (req, res) => {
  const providerId = Number(req.params.id);
  const { kind } = req.body || {};
  if (!Number.isInteger(providerId) || (kind !== 'block' && kind !== 'report')) {
    res.status(400).json({ error: 'Invalid request' });
    return;
  }
  blocksReports.push({ userId: req.session.userId, providerId, kind, createdAt: Date.now() });
  res.json({ ok: true });
});

app.post('/api/providers/profile', (req, res) => {
  let session = getOptionalSession(req);
  let issuedToken = null;
  let userRow = session ? users.get(session.userId) : undefined;

  const {
    name,
    age,
    weightKg,
    tribeOrRace,
    about,
    gender,
    sexualOrientation,
    county,
    city,
    citiesEstates: rawCitiesEstates,
    services,
    servicesText,
    serviceMode,
    incallPrice,
    outcallPrice,
    phone,
    contactPref,
    vipBadge,
    bdsmBadge,
    liveShowEnabled,
    liveShowUrl,
    photos: uploadedPhotos,
  } = req.body || {};

  const cleanName =
    typeof name === 'string' && name.trim()
      ? name.trim().slice(0, 80)
      : userRow?.username || 'Service Provider';

  // No authentication required to Save profile & go to Wallet: auto-provision provider session if needed
  if (!session || !userRow) {
    const userId = `provider-${crypto.randomUUID()}`;
    userRow = {
      id: userId,
      username: cleanName,
      passwordHash: '',
      role: 'provider',
      isGuest: true,
      coinBalance: 0,
      locationOn: false,
      invisible: false,
      discreet: false,
      revealPhone: false,
      phone: '',
      lat: NAIROBI_CENTER.lat,
      lng: NAIROBI_CENTER.lng,
      createdAt: Date.now(),
    };
    users.set(userId, userRow);
    session = {
      userId,
      username: cleanName,
      role: 'provider',
      isGuest: true,
      adminUnlocked: false,
    };
    issuedToken = signToken(session);
  } else if (userRow.role !== 'provider') {
    userRow.role = 'provider';
    session = {
      userId: userRow.id,
      username: userRow.username,
      role: 'provider',
      isGuest: Boolean(userRow.isGuest),
      adminUnlocked: Boolean(session.adminUnlocked),
    };
    issuedToken = signToken(session);
  }

  let parsedAge = null;
  if (age !== undefined && age !== null && String(age).trim() !== '') {
    const nAge = Math.floor(Number(age));
    if (!Number.isFinite(nAge) || nAge < 18 || nAge > 99) {
      res.status(400).json({ error: 'Service providers must be 18 years or older (18 - 99)' });
      return;
    }
    parsedAge = nAge;
  }

  let parsedWeightKg = null;
  if (weightKg !== undefined && weightKg !== null && String(weightKg).trim() !== '') {
    const nWeight = Number(weightKg);
    const roundedWeight = Math.round(nWeight * 10) / 10;
    if (!Number.isFinite(nWeight) || nWeight <= 0 || nWeight > 500 || roundedWeight <= 0) {
      res.status(400).json({ error: 'Weight (KG) must be a positive number up to 500' });
      return;
    }
    parsedWeightKg = roundedWeight;
  }

  const cleanTribeOrRace = typeof tribeOrRace === 'string' ? tribeOrRace.trim().slice(0, 60) : '';
  const cleanAbout = typeof about === 'string' ? about.trim().slice(0, 500) : '';
  const cleanGender = typeof gender === 'string' && gender.trim() ? gender.trim() : 'Prefer not to say';
  const cleanOrientation =
    typeof sexualOrientation === 'string' && sexualOrientation.trim()
      ? sexualOrientation.trim()
      : 'Prefer not to say';
  const cleanCounty = typeof county === 'string' && county.trim() ? county.trim() : 'Nairobi';
  const { city: cleanCity, citiesEstates } = parseCitiesEstates(city, rawCitiesEstates);

  const cleanMode = serviceMode === 'Incall' ? 'Incall' : serviceMode === 'Both' ? 'Both' : 'Outcall';
  const rawIncall = Math.round(Number(incallPrice) || 0);
  const rawOutcall = Math.round(Number(outcallPrice) || 0);
  const parsedIncall =
    cleanMode === 'Incall' || cleanMode === 'Both'
      ? rawIncall >= 50
        ? rawIncall
        : 500
      : null;
  const parsedOutcall =
    cleanMode === 'Outcall' || cleanMode === 'Both'
      ? rawOutcall >= 50
        ? rawOutcall
        : 500
      : null;

  let cleanTrade = 'Services';
  let svcList;
  if (services !== undefined) {
    if (!Array.isArray(services) || services.length < 1 || services.length > 10) {
      res.status(400).json({ error: 'Add between 1 and 10 services with prices' });
      return;
    }
    const seenNames = new Set();
    const validatedSvcs = [];
    for (const item of services) {
      const sName = typeof item?.name === 'string' ? item.name.trim() : '';
      if (!sName || sName.length > 40) {
        res.status(400).json({ error: 'Each service name must be 1 to 40 characters' });
        return;
      }
      const lower = sName.toLowerCase();
      if (seenNames.has(lower)) {
        res.status(400).json({ error: `Duplicate service name "${sName}" is not allowed` });
        return;
      }
      seenNames.add(lower);
      const rawPrice = Number(item?.price);
      const roundedPrice = Math.round(rawPrice * 100) / 100;
      if (!Number.isFinite(rawPrice) || rawPrice <= 0 || rawPrice > 1000000 || roundedPrice <= 0) {
        res.status(400).json({ error: `Enter a valid price (1 to 1,000,000) for "${sName}"` });
        return;
      }
      validatedSvcs.push([sName, roundedPrice]);
    }
    svcList = validatedSvcs;
    cleanTrade = validatedSvcs[0][0];
  } else {
    const rawSvcs =
      typeof servicesText === 'string'
        ? servicesText.split(',').map((s) => s.trim()).filter(Boolean)
        : [];
    cleanTrade = rawSvcs[0] || 'Services';
    const basePrice = parsedOutcall || parsedIncall || 500;
    svcList =
      rawSvcs.length > 0
        ? rawSvcs.slice(0, 5).map((s, idx) => [s, basePrice + idx * 100])
        : [['Standard service', basePrice]];
  }

  const cleanShowUrl = normalizeExternalShowUrl(liveShowUrl);
  const cleanShowEnabled = Boolean(liveShowEnabled && cleanShowUrl);
  if (liveShowEnabled && typeof liveShowUrl === 'string' && liveShowUrl.trim() && !cleanShowUrl) {
    res.status(400).json({ error: 'Enter a valid http:// or https:// external live show link' });
    return;
  }

  const existing = findProviderByUserId(session.userId);
  const locOn = Boolean(userRow?.locationOn);
  const inv = Boolean(userRow?.invisible);
  const initials = makeInitials(cleanName);
  const cleanLocation = `${cleanCity}, ${cleanCounty}`;
  const cleanPhone = typeof phone === 'string' && phone.trim() ? phone.trim() : '+254 7XX XXX XXX';
  const cleanContact = contactPref === 'Clients WhatsApp me' ? 'Clients WhatsApp me' : 'Clients call me';

  let savedRow;
  if (existing) {
    Object.assign(existing, {
      name: cleanName,
      initials,
      trade: cleanTrade,
      age: parsedAge,
      weightKg: parsedWeightKg,
      tribeOrRace: cleanTribeOrRace,
      bio: cleanAbout,
      about: cleanAbout,
      gender: cleanGender,
      sexualOrientation: cleanOrientation,
      county: cleanCounty,
      city: cleanCity,
      citiesEstates,
      vipBadge: Boolean(vipBadge),
      bdsmBadge: Boolean(bdsmBadge),
      liveShowEnabled: cleanShowEnabled,
      liveShowUrl: cleanShowUrl,
      sv: svcList,
      location: cleanLocation,
      serviceMode: cleanMode,
      incallPrice: parsedIncall,
      outcallPrice: parsedOutcall,
      phone: cleanPhone,
      contactPref: cleanContact,
      locationOn: locOn,
      invisible: inv,
      lat: userRow?.lat ?? NAIROBI_CENTER.lat,
      lng: userRow?.lng ?? NAIROBI_CENTER.lng,
    });
    savedRow = existing;
  } else {
    const angle = Math.random() * 5.6 - 2.8;
    const distanceM = Math.floor(25 + Math.random() * 65);
    const coords = offsetLatLng(userRow?.lat ?? NAIROBI_CENTER.lat, userRow?.lng ?? NAIROBI_CENTER.lng, distanceM, angle);
    const newId = nextProviderId++;
    savedRow = {
      id: newId,
      userId: session.userId,
      name: cleanName,
      initials,
      trade: cleanTrade,
      age: parsedAge,
      weightKg: parsedWeightKg,
      tribeOrRace: cleanTribeOrRace,
      distanceM,
      angle,
      lat: coords.lat,
      lng: coords.lng,
      bio: cleanAbout,
      about: cleanAbout,
      gender: cleanGender,
      sexualOrientation: cleanOrientation,
      county: cleanCounty,
      city: cleanCity,
      citiesEstates,
      vipBadge: Boolean(vipBadge),
      bdsmBadge: Boolean(bdsmBadge),
      liveShowEnabled: cleanShowEnabled,
      liveShowUrl: cleanShowUrl,
      followersCount: 0,
      likesCount: 0,
      phone: cleanPhone,
      sv: svcList,
      location: cleanLocation,
      serviceMode: cleanMode,
      incallPrice: parsedIncall,
      outcallPrice: parsedOutcall,
      contactPref: cleanContact,
      posted: false,
      isLive: false,
      locationOn: locOn,
      invisible: inv,
      walletBalance: 0,
      subscriptionExpiresAt: null,
      earnings: 0,
      jobsCount: 0,
      rating: 5.0,
      starCount: Number(userRow?.starCount || 0),
      status: 'active',
      blacklisted: false,
      createdAt: Date.now(),
    };

    if (Array.isArray(uploadedPhotos) && uploadedPhotos.length > 2) {
      res.status(400).json({ error: 'Maximum 2 photos allowed (min 1, max 2)' });
      return;
    }
    const rawPhotos = Array.isArray(uploadedPhotos) ? uploadedPhotos.slice(0, 2) : [];
    const parsedPhotos = [];
    for (const item of rawPhotos) {
      const rawUrl = typeof item?.dataUrl === 'string' ? item.dataUrl.trim() : typeof item === 'string' ? item.trim() : '';
      const match = rawUrl.match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/);
      if (!match) {
        res.status(400).json({ error: 'Upload valid PNG, JPEG, or WebP images' });
        return;
      }
      const buf = Buffer.from(match[2], 'base64');
      if (buf.length === 0 || buf.length > 2 * 1024 * 1024) {
        res.status(400).json({ error: 'Each photo must be under 2 MB' });
        return;
      }
      parsedPhotos.push({
        mimeType: match[1],
        buf,
        caption: typeof item?.caption === 'string' ? item.caption.trim().slice(0, 60) : cleanTrade,
      });
    }

    providers.set(newId, savedRow);
    for (const phItem of parsedPhotos) {
      const photoId = nextPhotoId++;
      providerPhotos.set(photoId, {
        id: photoId,
        providerId: newId,
        mimeType: phItem.mimeType,
        imageData: phItem.buf,
        caption: phItem.caption,
        createdAt: Date.now(),
      });
    }

    addNotification(
      session.userId,
      newId,
      'Activate your subscription',
      'Deposit KES 250 via M-Pesa in your Wallet (or use gifted coins), subscribe, and click POST to appear on the map & service provider list.'
    );

    // Link existing newcomer alert (if sent at registration) or broadcast newcomer alert to all public users
    let linkedExistingAlert = false;
    for (const a of alerts) {
      if (a.alert_type === 'newcomer' && a.provider_user_id === session.userId) {
        a.provider_id = newId;
        a.provider_name = cleanName;
        a.provider_initials = initials;
        linkedExistingAlert = true;
      }
    }
    if (!userRow.newcomerAlertSent && !linkedExistingAlert) {
      userRow.newcomerAlertSent = true;
      broadcastAlertToPublicUsers({
        providerId: newId,
        providerUserId: session.userId,
        providerName: cleanName,
        providerInitials: initials,
        alertType: 'newcomer',
        message: `is a new service provider on PopApp (${cleanTrade} in ${cleanCity})!`,
      });
    }
  }

  const serialized = serializeProvider(savedRow, true);
  broadcast('providers:changed', serializeProvider(savedRow, false));
  res.json({
    profile: serialized,
    ...(issuedToken
      ? {
          token: issuedToken,
          user: {
            id: userRow.id,
            name: userRow.username,
            role: 'provider',
            isGuest: Boolean(userRow.isGuest),
            adminUnlocked: Boolean(session.adminUnlocked),
            avatarUrl: getUserAvatarUrl(userRow),
            coinBalance: Number(userRow.coinBalance || 0),
            locationOn: Boolean(userRow.locationOn),
            invisible: Boolean(userRow.invisible),
            discreet: Boolean(userRow.discreet),
            appearOnMap: !Boolean(userRow.discreet || userRow.invisible),
            revealPhone: Boolean(userRow.revealPhone),
            phone: String(userRow.phone || ''),
            wantedService: String(userRow.wantedService || ''),
            proposedPrice: typeof userRow.proposedPrice === 'number' ? userRow.proposedPrice : null,
            lat: userRow.lat ?? NAIROBI_CENTER.lat,
            lng: userRow.lng ?? NAIROBI_CENTER.lng,
          },
        }
      : {}),
  });
});

app.post('/api/providers/post', requireAuth, (req, res) => {
  const session = req.session;
  const myProvider = findProviderByUserId(session.userId);
  if (!myProvider) {
    res.status(400).json({ error: 'Set up your service provider profile first' });
    return;
  }
  if (myProvider.blacklisted) {
    res.status(403).json({ error: 'Your account is blacklisted by admin.' });
    return;
  }
  const cost = subscriptionCostFor(myProvider);
  if (!isProviderSubscribed(myProvider)) {
    res.status(403).json({ error: `Subscribe first (KES ${cost}) before posting to the map and provider list.` });
    return;
  }

  if (myProvider.kind === 'agency') {
    if (myProvider.approvalStatus === 'rejected') {
      res.status(403).json({ error: 'Your agency registration was rejected by admin.' });
      return;
    }
    myProvider.posted = true;
    logAgencyAudit(myProvider, 'agency_posted');
    const publishedNow = isAgencyPublished(myProvider);
    addNotification(
      session.userId,
      myProvider.id,
      'Agency posted',
      publishedNow
        ? 'Your agency is now live on the service provider list and on the map as a blue pin.'
        : 'Your agency post could not be published right now.'
    );
    const serialized = serializeProvider(myProvider, true);
    broadcast('providers:changed', serializeProvider(myProvider, false));
    broadcast('provider:updated', serializeProvider(myProvider, false));
    scheduleMapChanged();
    res.json({ ok: true, published: publishedNow, profile: serialized });
    return;
  }

  const { lat, lng } = req.body || {};
  const userRow = users.get(session.userId);
  const nextLat =
    typeof lat === 'number' && Number.isFinite(lat) && lat >= -90 && lat <= 90
      ? lat
      : myProvider.lat ?? userRow?.lat ?? NAIROBI_CENTER.lat;
  const nextLng =
    typeof lng === 'number' && Number.isFinite(lng) && lng >= -180 && lng <= 180
      ? lng
      : myProvider.lng ?? userRow?.lng ?? NAIROBI_CENTER.lng;

  myProvider.posted = true;
  myProvider.isLive = true;
  myProvider.locationOn = true;
  myProvider.invisible = false;
  myProvider.lat = nextLat;
  myProvider.lng = nextLng;

  if (userRow) {
    userRow.locationOn = true;
    userRow.invisible = false;
    userRow.lat = nextLat;
    userRow.lng = nextLng;
  }

  for (const s of io.sockets.sockets.values()) {
    if (s.data.userId === session.userId) {
      s.data.role = 'provider';
      s.data.invisible = false;
      s.data.lastLat = nextLat;
      s.data.lastLng = nextLng;
      userLocations.set(s.id, {
        lat: nextLat,
        lng: nextLng,
        role: 'provider',
        blacklisted: false,
        updatedAt: Date.now(),
      });
    }
  }
  pushNearbyUpdates();

  alerts.unshift({
    id: nextAlertId++,
    provider_id: myProvider.id,
    message: 'posted profile and is live on the map',
    time_label: 'Just now',
    created_at: Date.now(),
  });

  const serialized = serializeProvider(myProvider, true);
  broadcast('providers:changed', serializeProvider(myProvider, false));
  broadcast('provider:moved', {
    providerId: myProvider.id,
    lat: myProvider.lat,
    lng: myProvider.lng,
    live: true,
    posted: true,
  });
  scheduleMapChanged();

  res.json({ ok: true, profile: serialized });
});

app.post('/api/providers/badges', requireAuth, (req, res) => {
  const myProvider = findProviderByUserId(req.session.userId);
  if (!myProvider) {
    res.status(404).json({ error: 'Provider profile not found' });
    return;
  }

  const { vipBadge, bdsmBadge, liveShowEnabled, liveShowUrl, city, citiesEstates: rawList } = req.body || {};
  if (typeof vipBadge === 'boolean') {
    myProvider.vipBadge = vipBadge;
  }
  if (typeof bdsmBadge === 'boolean') {
    myProvider.bdsmBadge = bdsmBadge;
  }
  if (typeof liveShowUrl === 'string') {
    const trimmed = liveShowUrl.trim();
    if (!trimmed) {
      myProvider.liveShowUrl = '';
      myProvider.liveShowEnabled = false;
    } else {
      const normalized = normalizeExternalShowUrl(trimmed);
      if (!normalized) {
        res.status(400).json({ error: 'Enter a valid http:// or https:// external live show link' });
        return;
      }
      myProvider.liveShowUrl = normalized;
    }
  }
  if (typeof liveShowEnabled === 'boolean') {
    if (liveShowEnabled && !normalizeExternalShowUrl(myProvider.liveShowUrl)) {
      res.status(400).json({ error: 'Paste an external live show link before enabling Live Cum Show' });
      return;
    }
    myProvider.liveShowEnabled = liveShowEnabled;
  }
  if (typeof city === 'string' || Array.isArray(rawList)) {
    const parsed = parseCitiesEstates(city, rawList);
    myProvider.city = parsed.city;
    myProvider.citiesEstates = parsed.citiesEstates;
    myProvider.location = `${parsed.city}, ${myProvider.county}`;
  }

  broadcast('provider:updated', serializeProvider(myProvider, false));
  res.json({ profile: serializeProvider(myProvider, true) });
});

app.post('/api/providers/photos', requireAuth, (req, res) => {
  const session = req.session;
  const { dataUrl, caption } = req.body || {};

  const myProvider = findProviderByUserId(session.userId);
  if (!myProvider) {
    res.status(400).json({ error: 'Complete provider setup first' });
    return;
  }
  if (myProvider.subscriptionExpiresAt && !isProviderSubscribed(myProvider)) {
    res.status(403).json({ error: 'Subscription expired. Subscribe in Wallet to upload photos.' });
    return;
  }

  const currentPhotos = getProviderPhotos(myProvider.id);
  if (currentPhotos.length >= 2) {
    res.status(400).json({ error: 'Maximum 2 photos allowed. Remove a photo first to upload another.' });
    return;
  }

  const raw = typeof dataUrl === 'string' ? dataUrl.trim() : '';
  const match = raw.match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/);
  if (!match) {
    res.status(400).json({ error: 'Upload a valid PNG, JPEG, or WebP image' });
    return;
  }

  const mimeType = match[1];
  const buf = Buffer.from(match[2], 'base64');
  if (buf.length === 0 || buf.length > 2 * 1024 * 1024) {
    res.status(400).json({ error: 'Image must be under 2 MB' });
    return;
  }

  const cleanCaption = typeof caption === 'string' ? caption.trim().slice(0, 60) : '';
  const photoId = nextPhotoId++;
  providerPhotos.set(photoId, {
    id: photoId,
    providerId: myProvider.id,
    mimeType,
    imageData: buf,
    caption: cleanCaption,
    createdAt: Date.now(),
  });

  const photos = getProviderPhotos(myProvider.id);
  if (
    myProvider.posted &&
    isProviderSubscribed(myProvider) &&
    !myProvider.blacklisted &&
    myProvider.locationOn &&
    !myProvider.invisible
  ) {
    myProvider.isLive = true;
  }

  alerts.unshift({
    id: nextAlertId++,
    provider_id: myProvider.id,
    message: 'added a new photo',
    time_label: 'Just now',
    created_at: Date.now(),
  });

  broadcast('providers:changed', { providerId: myProvider.id });
  res.status(201).json({
    id: photoId,
    url: `/api/photos/${photoId}`,
    photoCount: photos.length,
  });
});

app.delete('/api/providers/photos/:photoId', requireAuth, (req, res) => {
  const session = req.session;
  const photoId = Number(req.params.photoId);
  if (!Number.isInteger(photoId)) {
    res.status(400).json({ error: 'Invalid photo' });
    return;
  }

  const myProvider = findProviderByUserId(session.userId);
  if (!myProvider) {
    res.status(404).json({ error: 'Provider not found' });
    return;
  }
  if (myProvider.subscriptionExpiresAt && !isProviderSubscribed(myProvider)) {
    res.status(403).json({ error: 'Subscription expired' });
    return;
  }

  const currentCount = getProviderPhotos(myProvider.id).length;
  if (currentCount <= 1) {
    res.status(400).json({ error: 'Keep at least 1 photo on your profile (min 1, max 2)' });
    return;
  }

  const ph = providerPhotos.get(photoId);
  if (!ph || ph.providerId !== myProvider.id) {
    res.status(404).json({ error: 'Photo not found' });
    return;
  }
  providerPhotos.delete(photoId);

  const remaining = getProviderPhotos(myProvider.id).length;
  broadcast('providers:changed', { providerId: myProvider.id });
  res.json({ ok: true, photoCount: remaining });
});

app.post('/api/providers/live', requireAuth, (req, res) => {
  const session = req.session;
  const { live } = req.body || {};
  const row = findProviderByUserId(session.userId);

  if (!row) {
    res.status(400).json({ error: 'Set up your profile first' });
    return;
  }

  if (live) {
    if (row.blacklisted) {
      res.status(403).json({ error: 'Your account is blacklisted by admin.' });
      return;
    }
    if (!isProviderSubscribed(row)) {
      res.status(403).json({ error: 'Subscription expired. Subscribe in Wallet first.' });
      return;
    }
    if (!row.posted) {
      res.status(400).json({ error: 'Click POST in Wallet to publish your profile on the map first.' });
      return;
    }
    if (!row.locationOn) {
      res.status(400).json({ error: 'Turn on mobile location first.' });
      return;
    }
    if (row.invisible) {
      res.status(400).json({ error: 'Turn off Invisible mode to go live.' });
      return;
    }
  }

  row.isLive = Boolean(live);
  broadcast('provider:updated', serializeProvider(row));
  res.json({ live: Boolean(live) });
});

app.post('/api/providers/marketing-alert', requireAuth, (req, res) => {
  const session = req.session;
  const myProvider = findProviderByUserId(session.userId);
  if (!myProvider) {
    res.status(400).json({ error: 'Set up your service provider profile first' });
    return;
  }
  if (myProvider.blacklisted) {
    res.status(403).json({ error: 'Your account is blacklisted by admin.' });
    return;
  }
  if (!isProviderSubscribed(myProvider)) {
    res.status(403).json({ error: 'Subscribe first (KES 250) to send marketing alerts.' });
    return;
  }

  const { message, serviceName, offerPrice } = req.body || {};
  const cleanMsg = typeof message === 'string' ? message.trim().slice(0, 180) : '';
  if (cleanMsg.length < 3) {
    res.status(400).json({ error: 'Enter a short promotional message (at least 3 characters)' });
    return;
  }

  const cleanSvc = typeof serviceName === 'string' ? serviceName.trim().slice(0, 60) : '';
  let cleanPrice = null;
  if (offerPrice !== undefined && offerPrice !== null && String(offerPrice).trim() !== '') {
    const n = Math.round(Number(offerPrice));
    if (Number.isFinite(n) && n >= 50 && n <= 1000000) {
      cleanPrice = n;
    }
  }

  const alertObj = broadcastAlertToPublicUsers({
    providerId: myProvider.id,
    providerUserId: session.userId,
    providerName: myProvider.name,
    providerInitials: myProvider.initials,
    alertType: 'marketing',
    message: cleanMsg,
    serviceName: cleanSvc,
    offerPrice: cleanPrice,
  });

  res.status(201).json({ ok: true, alert: alertObj });
});

app.post('/api/provider/offer', requireAuth, (req, res) => {
  const session = req.session;
  const { customerUserId, serviceName, price, message } = req.body || {};

  const myProvider = findProviderByUserId(session.userId);
  if (!myProvider) {
    res.status(400).json({ error: 'Set up your service provider profile first' });
    return;
  }
  if (myProvider.blacklisted) {
    res.status(403).json({ error: 'Your profile is currently blacklisted by admin.' });
    return;
  }
  if (!isProviderSubscribed(myProvider)) {
    res.status(403).json({ error: 'Subscription expired. Renew in Wallet to offer services.' });
    return;
  }
  if (!myProvider.posted) {
    res.status(400).json({ error: 'Click POST in Wallet to publish your profile first.' });
    return;
  }
  if (!myProvider.locationOn) {
    res.status(400).json({ error: 'Turn on mobile location to contact nearby customers.' });
    return;
  }

  const targetCustomer = users.get(String(customerUserId || ''));
  if (!targetCustomer || targetCustomer.role !== 'public' || !targetCustomer.locationOn || targetCustomer.discreet || targetCustomer.invisible) {
    res.status(404).json({ error: 'Customer is no longer nearby or location is off' });
    return;
  }

  const cleanSvc = typeof serviceName === 'string' && serviceName.trim() ? serviceName.trim() : myProvider.trade;
  const cleanPrice = Math.max(50, Math.round(Number(price) || 500));
  const cleanMsg =
    typeof message === 'string' && message.trim()
      ? message.trim()
      : `Hi ${targetCustomer.username.split(' ')[0]}, I'm nearby and available for ${cleanSvc} (KES ${cleanPrice}).`;

  const offerId = `off-${crypto.randomUUID()}`;
  const now = Date.now();
  serviceOffers.unshift({
    id: offerId,
    provider_id: myProvider.id,
    customer_user_id: targetCustomer.id,
    service_name: cleanSvc,
    price: cleanPrice,
    message: cleanMsg,
    status: 'sent',
    created_at: now,
  });

  messages.push({
    id: nextMsgId++,
    userId: targetCustomer.id,
    providerId: myProvider.id,
    sender: 'p',
    body: cleanMsg,
    createdAt: now,
  });

  broadcast('chat:message', { userId: targetCustomer.id, providerId: myProvider.id, message: ['p', cleanMsg] }, { userId: targetCustomer.id });
  broadcast('chat:message', { userId: targetCustomer.id, providerId: myProvider.id, message: ['p', cleanMsg] }, { userId: session.userId });
  broadcast('offer:created', { offerId, customerUserId: targetCustomer.id }, { userId: targetCustomer.id });
  res.status(201).json({ ok: true, offerId });
});

app.get('/api/provider/chat/:customerUserId', requireAuth, (req, res) => {
  const session = req.session;
  const customerUserId = String(req.params.customerUserId);
  const myProvider = findProviderByUserId(session.userId);
  if (!myProvider) {
    res.status(400).json({ error: 'Set up your profile first' });
    return;
  }
  if (!isProviderSubscribed(myProvider)) {
    res.status(403).json({ error: 'Subscription expired' });
    return;
  }

  const msgs = messages
    .filter((m) => m.userId === customerUserId && m.providerId === myProvider.id)
    .map((m) => [m.sender, m.body]);
  res.json({ messages: msgs });
});

app.post('/api/provider/chat/:customerUserId', requireAuth, (req, res) => {
  const session = req.session;
  const customerUserId = String(req.params.customerUserId);
  const { body } = req.body || {};
  const clean = normalizeChatInput(body);

  const myProvider = findProviderByUserId(session.userId);
  if (!myProvider) {
    res.status(400).json({ error: 'Set up your profile first' });
    return;
  }
  if (!isProviderSubscribed(myProvider)) {
    res.status(403).json({ error: 'Subscription expired. Renew in Wallet to chat.' });
    return;
  }
  if (!clean) {
    res.status(400).json({ error: 'Enter a message' });
    return;
  }
  if (hasControlChars(clean)) {
    res.status(400).json({ error: 'Invalid characters in message' });
    return;
  }
  if (countGraphemes(clean) > 500) {
    res.status(400).json({ error: 'Message must be 500 characters or fewer' });
    return;
  }

  messages.push({
    id: nextMsgId++,
    userId: customerUserId,
    providerId: myProvider.id,
    sender: 'p',
    body: clean,
    createdAt: Date.now(),
  });
  broadcast('chat:message', { userId: customerUserId, providerId: myProvider.id, providerName: myProvider.name, message: ['p', clean] }, { userId: customerUserId });
  broadcast('chat:message', { userId: customerUserId, providerId: myProvider.id, providerName: myProvider.name, message: ['p', clean] }, { userId: session.userId });
  res.status(201).json({ message: ['p', clean] });
});

app.get('/api/chat/:providerId', requireAuth, (req, res) => {
  const providerId = Number(req.params.providerId);
  const userId = req.session.userId;
  const provider = providers.get(providerId);
  const hasExistingThread = messages.some((m) => m.userId === userId && m.providerId === providerId);
  if (
    !Number.isInteger(providerId) ||
    !provider ||
    provider.blacklisted ||
    (provider.kind === 'agency' && provider.approvalStatus === 'rejected') ||
    !isProviderSubscribed(provider) ||
    (!provider.posted && !hasExistingThread)
  ) {
    res.status(403).json({ error: 'Chat is unavailable for this provider.' });
    return;
  }
  if (provider.userId && provider.userId === userId) {
    res.status(400).json({ error: 'Reply to incoming chats from your dashboard.' });
    return;
  }

  let msgs = messages.filter((m) => m.userId === userId && m.providerId === providerId);
  if (msgs.length === 0) {
    const starter = {
      id: nextMsgId++,
      userId,
      providerId,
      sender: 'p',
      body:
        provider.kind === 'agency'
          ? `Hello! Welcome to ${provider.name}. How can we help you today?`
          : 'Hey, saw you pop up nearby. Free?',
      createdAt: Date.now(),
    };
    messages.push(starter);
    msgs = [starter];
  }

  res.json({ messages: msgs.map((m) => [m.sender, m.body]) });
});

app.post('/api/chat/:providerId', requireAuth, (req, res) => {
  const providerId = Number(req.params.providerId);
  const userId = req.session.userId;
  const { body } = req.body || {};
  const clean = normalizeChatInput(body);

  if (!Number.isInteger(providerId) || !clean) {
    res.status(400).json({ error: 'Invalid message' });
    return;
  }
  if (hasControlChars(clean)) {
    res.status(400).json({ error: 'Invalid characters in message' });
    return;
  }
  if (countGraphemes(clean) > 500) {
    res.status(400).json({ error: 'Message must be 500 characters or fewer' });
    return;
  }

  const provider = providers.get(providerId);
  const hasExistingThread = messages.some((m) => m.userId === userId && m.providerId === providerId);
  if (
    !provider ||
    provider.blacklisted ||
    (provider.kind === 'agency' && provider.approvalStatus === 'rejected') ||
    !isProviderSubscribed(provider) ||
    (!provider.posted && !hasExistingThread)
  ) {
    res.status(403).json({ error: 'Chat is unavailable for this provider.' });
    return;
  }
  if (provider.userId && provider.userId === userId) {
    res.status(400).json({ error: 'Reply to incoming chats from your dashboard.' });
    return;
  }

  messages.push({
    id: nextMsgId++,
    userId,
    providerId,
    sender: 'u',
    body: clean,
    createdAt: Date.now(),
  });
  const senderName = users.get(userId)?.username || 'User';
  broadcast('chat:message', { userId, providerId, providerName: provider.name, senderName, message: ['u', clean] }, { userId });
  if (provider.userId) {
    broadcast('chat:message', { userId, providerId, providerName: provider.name, senderName, message: ['u', clean] }, { userId: provider.userId });
  }
  res.status(201).json({ message: ['u', clean] });
});

app.post('/api/orders', requireAuth, (req, res) => {
  const session = req.session;
  const { providerId, serviceIndex, mode, pay } = req.body || {};

  const userRow = users.get(session.userId);
  if (!userRow?.locationOn) {
    res.status(400).json({ error: 'Turn on mobile location before ordering' });
    return;
  }

  const provider = providers.get(Number(providerId));
  if (!provider || provider.blacklisted) {
    res.status(404).json({ error: 'Provider is unavailable' });
    return;
  }
  if (!provider.posted || !isProviderSubscribed(provider)) {
    res.status(403).json({ error: 'Provider is not posted or subscription expired' });
    return;
  }

  const svc = provider.sv[Number(serviceIndex)] || provider.sv[0];
  if (!svc) {
    res.status(400).json({ error: 'Service not found' });
    return;
  }

  const cleanMode = mode === 'incall' ? 'incall' : 'outcall';
  const modePrice =
    cleanMode === 'incall' ? provider.incallPrice ?? svc[1] : provider.outcallPrice ?? svc[1];

  const orderId = `ord-${crypto.randomUUID()}`;
  const cleanPay = pay === 'M-Pesa' ? 'M-Pesa' : 'Cash';
  const distM = Math.round(haversineMeters(userRow.lat, userRow.lng, provider.lat, provider.lng));
  const etaMin = Math.max(1, Math.round(distM / 10));
  const distLabel = `${(distM / 1000).toFixed(1)} km`;
  const now = Date.now();
  const sharedPhone = userRow.revealPhone && userRow.phone ? userRow.phone : null;

  orders.set(orderId, {
    id: orderId,
    clientUserId: session.userId,
    clientName: session.username,
    clientInitials: makeInitials(session.username),
    clientPhone: sharedPhone,
    providerId: provider.id,
    serviceName: svc[0],
    price: modePrice,
    tip: 0,
    rating: 5,
    mode: cleanMode,
    paymentMethod: cleanPay,
    status: 'pending',
    distanceLabel: distLabel,
    etaMin,
    createdAt: now,
    completedAt: null,
  });

  const greeting = `Hey, saw you pop up nearby. Free for ${cleanMode === 'incall' ? 'Incall' : 'Outcall'} ${svc[0].toLowerCase()}?`;
  messages.push({
    id: nextMsgId++,
    userId: session.userId,
    providerId: provider.id,
    sender: 'p',
    body: greeting,
    createdAt: now,
  });

  const orderPayload = {
    id: orderId,
    n: session.username,
    i: makeInitials(session.username),
    s: svc[0],
    d: distLabel,
    p: modePrice,
    providerId: provider.id,
    clientPhone: sharedPhone,
    status: 'pending',
  };
  broadcast('order:created', orderPayload);

  res.status(201).json({ order: orderPayload, greeting });
});

app.post('/api/orders/:id/advance', requireAuth, (req, res) => {
  const session = req.session;
  const orderId = String(req.params.id);
  const { status } = req.body || {};
  if (status !== 'arriving' && status !== 'serving' && status !== 'cancelled') {
    res.status(400).json({ error: 'Invalid status' });
    return;
  }

  const order = orders.get(orderId);
  if (!order) {
    res.status(404).json({ error: 'Order not found' });
    return;
  }
  if (order.clientUserId && order.clientUserId !== session.userId) {
    res.status(403).json({ error: 'Forbidden' });
    return;
  }

  order.status = status;
  broadcast('order:updated', { id: orderId, status });
  res.json({ ok: true, status });
});

app.post('/api/orders/:id/complete', requireAuth, (req, res) => {
  const session = req.session;
  const orderId = String(req.params.id);
  const { rate, tip } = req.body || {};

  const order = orders.get(orderId);
  if (!order) {
    res.status(404).json({ error: 'Order not found' });
    return;
  }
  if (order.clientUserId && order.clientUserId !== session.userId) {
    res.status(403).json({ error: 'Forbidden' });
    return;
  }

  const cleanRate = Math.min(5, Math.max(1, Math.round(Number(rate) || 5)));
  const cleanTip = Math.max(0, Math.min(10000, Math.round(Number(tip) || 0)));

  order.status = 'completed';
  order.rating = cleanRate;
  order.tip = cleanTip;
  order.completedAt = Date.now();

  const p = providers.get(order.providerId);
  if (p) {
    p.earnings += order.price + cleanTip;
    p.jobsCount += 1;
  }

  broadcast('order:updated', { id: orderId, status: 'completed' });
  res.json({ ok: true });
});

app.post('/api/orders/:id/accept', requireAuth, (req, res) => {
  const session = req.session;
  const orderId = String(req.params.id);

  const myProvider = findProviderByUserId(session.userId);
  if (!myProvider || !isProviderSubscribed(myProvider)) {
    res.status(403).json({ error: 'Active subscription required to accept requests' });
    return;
  }

  const order = orders.get(orderId);
  if (!order || order.status !== 'pending' || order.providerId !== myProvider.id) {
    res.status(404).json({ error: 'Request not found or already handled' });
    return;
  }

  order.status = 'arriving';
  myProvider.earnings += order.price;
  myProvider.jobsCount += 1;

  broadcast('order:updated', { id: orderId, status: 'arriving' });
  res.json({
    ok: true,
    acceptedName: order.clientName,
    earnings: myProvider.earnings,
    jobs: myProvider.jobsCount,
  });
});

app.post('/api/wallet/topup', requireAuth, (req, res) => {
  const session = req.session;
  const { code, amount, target } = req.body || {};
  const cleanCode = typeof code === 'string' ? code.trim().toUpperCase() : '';
  const cleanAmount = Math.round(Number(amount) || 0);

  if (cleanCode.length < 6 || cleanCode.length > 24) {
    res.status(400).json({ error: 'Enter the full M-Pesa transaction code' });
    return;
  }
  if (!Number.isFinite(cleanAmount) || cleanAmount < 50 || cleanAmount > 100000) {
    res.status(400).json({ error: 'Enter a valid amount paid (KES 50 - 100,000)' });
    return;
  }

  const userRow = users.get(session.userId);
  const myProvider = findProviderByUserId(session.userId);
  const isPublicCoins = target === 'public_coins' || (session.role === 'public' && target !== 'provider');

  if (!isPublicCoins && !myProvider) {
    res.status(400).json({ error: 'Set up your service provider profile first' });
    return;
  }

  const dep = {
    id: nextDepositId++,
    depositType: isPublicCoins ? 'public_coins' : 'provider',
    userId: session.userId,
    providerId: isPublicCoins ? null : myProvider.id,
    n: isPublicCoins
      ? (userRow?.username || session.username)
      : myProvider.kind === 'agency'
        ? `${myProvider.name} (Agency)`
        : myProvider.name,
    c: cleanCode,
    t: 'Just now',
    amount: cleanAmount,
    status: 'pending',
    createdAt: Date.now(),
  };
  deposits.unshift(dep);
  if (!isPublicCoins && myProvider.kind === 'agency') {
    logAgencyAudit(myProvider, 'deposit_submitted', { amount: cleanAmount, code: cleanCode, depositId: dep.id });
  }

  addNotification(
    session.userId,
    isPublicCoins ? null : myProvider.id,
    'Deposit submitted',
    isPublicCoins
      ? `M-Pesa deposit of KES ${cleanAmount} (${cleanCode}) for ${cleanAmount} Coins submitted and awaiting admin verification.`
      : `M-Pesa deposit of KES ${cleanAmount} (${cleanCode}) submitted and awaiting admin verification.`
  );
  broadcast('deposit:created', dep, { adminOnly: true });
  res.status(201).json({ deposit: dep });
});

app.post('/api/wallet/subscribe', requireAuth, (req, res) => {
  const session = req.session;
  const myProvider = findProviderByUserId(session.userId);
  if (!myProvider) {
    res.status(400).json({ error: 'Complete your provider profile first' });
    return;
  }
  const isAgency = myProvider.kind === 'agency';
  const cost = subscriptionCostFor(myProvider);
  if (isAgency && (myProvider.blacklisted || myProvider.approvalStatus === 'rejected')) {
    res.status(403).json({ error: 'This agency is not allowed to subscribe. Contact admin.' });
    return;
  }
  const currentBalance = Number(myProvider.walletBalance || 0);
  if (currentBalance <= 0) {
    res.status(400).json({
      error: `Your wallet balance is 0. Please top up or deposit at least KES ${cost} in your wallet to proceed.`,
    });
    return;
  }
  if (currentBalance < cost) {
    res.status(400).json({
      error: `Insufficient wallet balance (${currentBalance} Coins). Please top up or deposit at least KES ${cost} in your wallet to proceed.`,
    });
    return;
  }

  const now = Date.now();
  const wasSubscribed = isProviderSubscribed(myProvider);
  const baseTime = wasSubscribed ? myProvider.subscriptionExpiresAt : now;
  const newExpiry = baseTime + THIRTY_DAYS_MS;

  myProvider.walletBalance -= cost;
  myProvider.subscriptionExpiresAt = newExpiry;
  if (!wasSubscribed) {
    // New or expired subscription requires final POST step to publish on map & list
    myProvider.posted = false;
    myProvider.isLive = false;
  }

  addNotification(
    session.userId,
    myProvider.id,
    'Subscription active',
    isAgency
      ? `KES ${cost} was debited from your private wallet. Your agency subscription is active for 30 days. Click POST to appear on the service provider list and map as a blue dot.`
      : `KES ${cost} was debited from your private wallet. Your monthly subscription is active for 30 days. Click POST to appear on the map & service provider list.`
  );
  recordBankingEntry({
    source: 'subscription',
    amount: cost,
    label: `${myProvider.name} · ${isAgency ? 'Agency' : 'Monthly'} subscription`,
    code: `SUB-${cost}`,
  });
  if (isAgency) {
    logAgencyAudit(myProvider, 'subscription_paid', { amount: cost, expiresAt: newExpiry });
  }
  broadcast('provider:updated', serializeProvider(myProvider));
  scheduleMapChanged();
  res.json({
    ok: true,
    subscriptionExpiresAt: newExpiry,
    balance: myProvider.walletBalance,
    posted: Boolean(myProvider.posted),
  });
});

// Public User Coin Rewards (1 Coin = 1 KES)
app.post('/api/rewards', requireAuth, (req, res) => {
  const session = req.session;
  const { providerId, coins, message } = req.body || {};

  const parsedProviderId = Number(providerId);
  const parsedCoins = Math.floor(Number(coins));

  if (!Number.isInteger(parsedProviderId) || !Number.isFinite(parsedCoins) || parsedCoins < 1 || parsedCoins > 100000) {
    res.status(400).json({ error: 'Choose a valid coin amount (1 - 100,000 Coins)' });
    return;
  }

  const sender = users.get(session.userId);
  if (!sender) {
    res.status(401).json({ error: 'User account not found' });
    return;
  }

  const targetProvider = providers.get(parsedProviderId);
  if (!targetProvider) {
    res.status(404).json({ error: 'Service provider not found' });
    return;
  }
  if (targetProvider.blacklisted) {
    res.status(403).json({ error: 'This service provider is currently blocked by admin' });
    return;
  }
  if (targetProvider.userId && targetProvider.userId === sender.id) {
    res.status(400).json({ error: 'You cannot reward your own service provider profile' });
    return;
  }

  const currentCoins = Number(sender.coinBalance || 0);
  if (currentCoins <= 0) {
    res.status(400).json({
      error: 'Your wallet balance is 0 Coins. Please top up or deposit funds in your wallet to proceed.',
    });
    return;
  }
  if (currentCoins < parsedCoins) {
    res.status(400).json({
      error: `Insufficient coins (${currentCoins} Coins in wallet, need ${parsedCoins} Coins). Please top up or deposit funds in your wallet to proceed.`,
    });
    return;
  }

  // Atomic debit & credit (1 Coin = 1 KES)
  sender.coinBalance = currentCoins - parsedCoins;
  targetProvider.walletBalance += parsedCoins;

  const transfer = {
    id: nextTransferId++,
    fromUserId: sender.id,
    fromName: sender.username,
    toProviderId: targetProvider.id,
    toProviderName: targetProvider.name,
    coins: parsedCoins,
    kesValue: parsedCoins,
    message: typeof message === 'string' ? message.trim().slice(0, 120) : '',
    createdAt: Date.now(),
  };
  coinTransfers.unshift(transfer);

  if (targetProvider.userId) {
    addNotification(
      targetProvider.userId,
      targetProvider.id,
      'You received coins!',
      `${sender.username} rewarded you ${parsedCoins} Coins (KES ${parsedCoins}) to your private wallet. You can withdraw cash or use them for your subscription.`
    );
  }

  pushChat({ kind: 'gift', userId: sender.id, name: chatDisplayName(sender), target: targetProvider.name, amount: parsedCoins });
  broadcast('wallet:updated', { userId: sender.id, providerId: targetProvider.id });
  broadcast('provider:updated', serializeProvider(targetProvider));

  res.status(201).json({
    ok: true,
    coinBalance: sender.coinBalance,
    coinsSent: parsedCoins,
    transfer,
  });
});

// Live Cum Show Pay-Per-Minute (50 Coins/min: Provider +50 then -20 = 30 net, Admin Wallet +20)
app.post('/api/live-shows/:providerId/pay', requireAuth, (req, res) => {
  const session = req.session;
  const parsedProviderId = Number(req.params.providerId);
  const rawMinutes = req.body?.minutes === undefined ? 1 : Number(req.body.minutes);
  const parsedMinutes = Math.floor(rawMinutes);

  if (!Number.isInteger(parsedProviderId) || !Number.isInteger(parsedMinutes) || parsedMinutes < 1 || parsedMinutes > 60) {
    res.status(400).json({ error: 'Choose valid minutes (1 - 60)' });
    return;
  }

  const sender = users.get(session.userId);
  if (!sender) {
    res.status(401).json({ error: 'User account not found' });
    return;
  }

  const targetProvider = providers.get(parsedProviderId);
  if (!targetProvider) {
    res.status(404).json({ error: 'Service provider not found' });
    return;
  }
  if (targetProvider.blacklisted) {
    res.status(403).json({ error: 'This service provider is currently blocked by admin' });
    return;
  }
  if (!isProviderSubscribed(targetProvider)) {
    res.status(403).json({ error: 'Provider subscription expired' });
    return;
  }
  if (targetProvider.userId && targetProvider.userId === sender.id) {
    res.status(400).json({ error: 'You cannot pay for your own live show' });
    return;
  }

  const showUrl = targetProvider.liveShowEnabled ? normalizeExternalShowUrl(targetProvider.liveShowUrl) : '';
  if (!showUrl) {
    res.status(404).json({ error: 'This provider does not have an active Live Cum Show link' });
    return;
  }

  const grossCoins = 50 * parsedMinutes;
  const adminCoins = 20 * parsedMinutes;
  const providerNetCoins = grossCoins - adminCoins; // 30 * parsedMinutes

  const currentCoins = Number(sender.coinBalance || 0);
  if (currentCoins <= 0) {
    res.status(400).json({
      error: 'Your wallet balance is 0 Coins. Please top up or deposit funds in your wallet to proceed.',
    });
    return;
  }
  if (currentCoins < grossCoins) {
    res.status(400).json({
      error: `Insufficient coins. Watching costs 50 Coins/min (${grossCoins} Coins needed; you have ${currentCoins} Coins). Please top up or deposit funds in your wallet to proceed.`,
    });
    return;
  }

  // Exact accounting:
  // 1) Debit public user's private wallet (50 Coins/min)
  sender.coinBalance = currentCoins - grossCoins;
  // 2) Credit service provider's private wallet (+50 Coins/min), then immediately debit 20 Coins/min -> +30 net
  targetProvider.walletBalance += grossCoins;
  targetProvider.walletBalance -= adminCoins;
  // 3) Credit Admin wallet (+20 Coins/min) & record Banking ledger revenue from provider
  adminWalletCoins += adminCoins;

  recordBankingEntry({
    source: 'live_show_commission',
    amount: adminCoins,
    label: `Private show revenue from ${targetProvider.name}`,
    code: `SHOW-${adminCoins}`,
  });

  const now = Date.now();
  const accessKey = `${sender.id}:${targetProvider.id}`;
  const existingAccess = liveShowAccess.get(accessKey);
  const baseExpiry = existingAccess && existingAccess.expiresAt > now ? existingAccess.expiresAt : now;
  const expiresAt = baseExpiry + parsedMinutes * 60 * 1000;
  liveShowAccess.set(accessKey, { expiresAt, url: showUrl });

  coinTransfers.unshift({
    id: nextTransferId++,
    fromUserId: sender.id,
    fromName: sender.username,
    toProviderId: targetProvider.id,
    toProviderName: targetProvider.name,
    coins: providerNetCoins,
    kesValue: providerNetCoins,
    message: `Live show (${parsedMinutes} min · 50 paid, 20 admin, 30 net)`,
    createdAt: now,
  });

  if (targetProvider.userId) {
    addNotification(
      targetProvider.userId,
      targetProvider.id,
      'Live show paid!',
      `${sender.username} paid ${grossCoins} Coins (${parsedMinutes} min). ${adminCoins} Coins were debited to Admin wallet; ${providerNetCoins} Coins credited to your private wallet.`
    );
  }

  broadcast('wallet:updated', { userId: sender.id, providerId: targetProvider.id });
  broadcast('provider:updated', serializeProvider(targetProvider));
  broadcast('banking:updated', { adminWalletCoins, amount: adminCoins, fromProvider: targetProvider.name }, { adminOnly: true });

  res.status(201).json({
    ok: true,
    coinBalance: sender.coinBalance,
    liveShowUrl: showUrl,
    expiresAt,
    minutesAdded: parsedMinutes,
    grossCoins,
    adminFee: adminCoins,
    providerNet: providerNetCoins,
  });
});

// Service Provider Manual Cash Withdrawal
app.post('/api/wallet/withdraw', requireAuth, (req, res) => {
  const session = req.session;
  const { amount, phone } = req.body || {};

  const myProvider = findProviderByUserId(session.userId);
  if (!myProvider) {
    res.status(400).json({ error: 'Set up your service provider profile first' });
    return;
  }

  const parsedAmount = Math.floor(Number(amount));
  const cleanPhone = typeof phone === 'string' ? phone.trim() : myProvider.phone || '';

  if (!Number.isFinite(parsedAmount) || parsedAmount < 50 || parsedAmount > 100000) {
    res.status(400).json({ error: 'Enter a valid withdrawal amount (KES 50 - 100,000)' });
    return;
  }
  if (cleanPhone.replace(/\D/g, '').length < 9) {
    res.status(400).json({ error: 'Enter a valid M-Pesa phone number for cash withdrawal' });
    return;
  }
  const currentBalance = Number(myProvider.walletBalance || 0);
  if (currentBalance <= 0) {
    res.status(400).json({
      error: 'Your wallet balance is 0. Please deposit funds or collect coins first.',
    });
    return;
  }
  if (currentBalance < parsedAmount) {
    res.status(400).json({
      error: `Insufficient wallet balance. Available: KES ${currentBalance} (${currentBalance} Coins).`,
    });
    return;
  }

  myProvider.walletBalance -= parsedAmount;

  const wd = {
    id: nextWithdrawalId++,
    userId: session.userId,
    providerId: myProvider.id,
    providerName: myProvider.name,
    phone: cleanPhone,
    amount: parsedAmount,
    status: 'pending',
    t: 'Just now',
    createdAt: Date.now(),
  };
  withdrawals.unshift(wd);

  addNotification(
    session.userId,
    myProvider.id,
    'Withdrawal requested',
    `Manual cash withdrawal of KES ${parsedAmount} (${parsedAmount} Coins) to ${cleanPhone} has been queued.`
  );
  broadcast('withdrawal:created', wd, { adminOnly: true });
  broadcast('provider:updated', serializeProvider(myProvider));
  res.status(201).json({ ok: true, withdrawal: wd, balance: myProvider.walletBalance });
});

app.post('/api/notifications/read', requireAuth, (req, res) => {
  for (const n of notifications) {
    if (n.userId === req.session.userId) {
      n.is_read = 1;
    }
  }
  res.json({ ok: true });
});

// =========================================================================
// Agency user type (reuses provider wallet / deposits / subscription code)
// =========================================================================
function cleanTxt(v, max) {
  return typeof v === 'string' ? v.trim().slice(0, max) : '';
}

function cleanTel(v) {
  const t = String(v || '').replace(/[^\d+]/g, '');
  return t.length >= 7 && t.length <= 16 ? t : '';
}

function validCoord(lat, lng) {
  const la = Number(lat);
  const ln = Number(lng);
  if (lat === '' || lng === '' || lat == null || lng == null) return null;
  if (!Number.isFinite(la) || !Number.isFinite(ln) || la < -90 || la > 90 || ln < -180 || ln > 180) return null;
  return { lat: la, lng: ln };
}

// Returns { error } or { value }. When partial is true, missing fields are left out (for edits).
function parseAgencyBody(body, partial) {
  const b = body || {};
  const out = {};

  const name = cleanTxt(b.name, 80);
  if (!partial || b.name !== undefined) {
    if (name.length < 2) return { error: 'Enter the agency name' };
    out.name = name;
  }
  if (!partial || b.description !== undefined) {
    const d = cleanTxt(b.description, 500);
    if (d.length < 5) return { error: 'Describe what the agency does' };
    out.description = d;
  }
  for (const [key, label] of [['country', 'country'], ['state', 'state'], ['city', 'city'], ['address', 'exact physical location']]) {
    if (!partial || b[key] !== undefined) {
      const v = cleanTxt(b[key], key === 'address' ? 200 : 80);
      if (!v) return { error: `Enter the ${label}` };
      out[key] = v;
    }
  }
  if (!partial || b.lat !== undefined || b.lng !== undefined) {
    const c = validCoord(b.lat, b.lng);
    if (!c) return { error: 'Enter valid main branch latitude and longitude' };
    out.lat = c.lat;
    out.lng = c.lng;
  }
  if (!partial || b.phone !== undefined) {
    const t = cleanTel(b.phone);
    if (!t) return { error: 'Enter a valid telephone number' };
    out.phone = t;
  }
  if (!partial || b.whatsapp !== undefined) {
    const w = cleanTel(b.whatsapp);
    if (!w) return { error: 'Enter a valid WhatsApp number' };
    out.whatsapp = w;
  }
  if (!partial || b.branches !== undefined) {
    const raw = Array.isArray(b.branches) ? b.branches : [];
    if (raw.length > 10) return { error: 'Maximum 10 additional branches' };
    const list = [];
    for (const item of raw) {
      const c = validCoord(item?.lat, item?.lng);
      if (!c) return { error: 'Every additional branch needs a valid latitude and longitude' };
      list.push({ label: cleanTxt(item?.label, 60) || `Branch ${list.length + 1}`, lat: c.lat, lng: c.lng });
    }
    out.branches = list;
  }
  if (b.thumbnail !== undefined && b.thumbnail !== '') {
    const t = String(b.thumbnail);
    const match = t.match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/);
    // The browser already resized/compressed it to a small JPEG; the server enforces a hard size cap + magic bytes.
    if (!match || t.length > 90000) {
      return { error: 'Advert image must be a small JPEG, PNG or WebP thumbnail' };
    }
    const buf = Buffer.from(match[2], 'base64');
    if (buf.length === 0 || !validateImageMagic(buf, match[1])) {
      return { error: 'Advert image must be a valid JPEG, PNG or WebP file' };
    }
    out.thumbnail = t;
  } else if (!partial) {
    return { error: 'Upload the agency advert thumbnail' };
  }
  return { value: out };
}

app.post('/api/agencies/register', requireAuth, (req, res) => {
  const session = req.session;
  const userRow = users.get(session.userId);
  if (!userRow) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  if (findProviderByUserId(session.userId)) {
    res.status(400).json({ error: 'This account already has a service provider profile or agency. Use another account.' });
    return;
  }
  const parsed = parseAgencyBody(req.body, false);
  if (parsed.error) {
    res.status(400).json({ error: parsed.error });
    return;
  }
  const v = parsed.value;
  const row = {
    id: nextProviderId++,
    userId: session.userId,
    kind: 'agency',
    name: v.name,
    initials: makeInitials(v.name),
    trade: 'Agency',
    age: null,
    tribeOrRace: '',
    distanceM: 0,
    angle: 0,
    lat: v.lat,
    lng: v.lng,
    bio: v.description,
    about: v.description,
    gender: 'Prefer not to say',
    sexualOrientation: 'Prefer not to say',
    country: v.country,
    county: v.state,
    city: v.city,
    citiesEstates: [v.city],
    vipBadge: false,
    bdsmBadge: false,
    liveShowEnabled: false,
    liveShowUrl: '',
    followersCount: 0,
    likesCount: 0,
    phone: v.phone,
    whatsapp: v.whatsapp,
    sv: [],
    location: v.address,
    thumbnail: v.thumbnail,
    branches: v.branches,
    serviceMode: 'Incall',
    incallPrice: null,
    outcallPrice: null,
    contactPref: 'Clients call me',
    posted: false,
    isLive: false,
    locationOn: false,
    invisible: true,
    walletBalance: 0,
    subscriptionExpiresAt: null,
    earnings: 0,
    jobsCount: 0,
    rating: 5.0,
    starCount: Number(userRow?.starCount || 0),
    status: 'active',
    blacklisted: false,
    approvalStatus: 'pending',
    createdAt: Date.now(),
  };
  providers.set(row.id, row);
  userRow.role = 'provider';
  logAgencyAudit(row, 'agency_registered');
  addNotification(
    session.userId,
    row.id,
    'Agency registered',
    `Deposit KES ${AGENCY_SUBSCRIPTION_COST} via M-Pesa in your Wallet and subscribe. Your advert goes live once admin approves your registration and your subscription is active.`
  );
  broadcast('deposit:created', { agencyRegistered: row.id }, { adminOnly: true });

  const token = signToken({
    userId: session.userId,
    username: session.username,
    role: 'provider',
    isGuest: session.isGuest,
    adminUnlocked: session.adminUnlocked,
  });
  res.status(201).json({
    token,
    user: {
      id: userRow.id,
      name: userRow.username,
      role: 'provider',
      isGuest: Boolean(userRow.isGuest),
      adminUnlocked: Boolean(session.adminUnlocked),
      coinBalance: Number(userRow.coinBalance || 0),
      locationOn: Boolean(userRow.locationOn),
      invisible: Boolean(userRow.invisible),
      discreet: Boolean(userRow.discreet),
      appearOnMap: !Boolean(userRow.discreet || userRow.invisible),
      revealPhone: Boolean(userRow.revealPhone),
      phone: String(userRow.phone || ''),
      wantedService: String(userRow.wantedService || ''),
      proposedPrice: typeof userRow.proposedPrice === 'number' ? userRow.proposedPrice : null,
      lat: userRow.lat ?? NAIROBI_CENTER.lat,
      lng: userRow.lng ?? NAIROBI_CENTER.lng,
    },
    profile: serializeProvider(row, true),
  });
});

app.post('/api/agencies/update', requireAuth, (req, res) => {
  const row = findProviderByUserId(req.session.userId);
  if (!row || row.kind !== 'agency') {
    res.status(404).json({ error: 'No agency found for this account' });
    return;
  }
  const parsed = parseAgencyBody(req.body, true);
  if (parsed.error) {
    res.status(400).json({ error: parsed.error });
    return;
  }
  const v = parsed.value;
  if (v.name !== undefined) {
    row.name = v.name;
    row.initials = makeInitials(v.name);
  }
  if (v.description !== undefined) row.about = row.bio = v.description;
  if (v.country !== undefined) row.country = v.country;
  if (v.state !== undefined) row.county = v.state;
  if (v.city !== undefined) {
    row.city = v.city;
    row.citiesEstates = [v.city];
  }
  if (v.address !== undefined) row.location = v.address;
  if (v.lat !== undefined) {
    row.lat = v.lat;
    row.lng = v.lng;
  }
  if (v.phone !== undefined) row.phone = v.phone;
  if (v.whatsapp !== undefined) row.whatsapp = v.whatsapp;
  if (v.branches !== undefined) row.branches = v.branches;
  if (v.thumbnail !== undefined) row.thumbnail = v.thumbnail;
  logAgencyAudit(row, 'agency_updated');
  broadcast('provider:updated', serializeProvider(row));
  res.json({ ok: true, profile: serializeProvider(row, true) });
});

// Owner's own payment / subscription / deposit history (deposits themselves come from /api/bootstrap -> myDeposits)
app.get('/api/agencies/history', requireAuth, (req, res) => {
  const row = findProviderByUserId(req.session.userId);
  if (!row || row.kind !== 'agency') {
    res.status(404).json({ error: 'No agency found for this account' });
    return;
  }
  res.json({ history: agencyAudit.filter((e) => e.agencyId === row.id).slice(0, 100) });
});

app.post('/api/admin/agencies/:id/review', requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  const row = providers.get(id);
  if (!Number.isInteger(id) || !row || row.kind !== 'agency') {
    res.status(404).json({ error: 'Agency not found' });
    return;
  }
  const approve = Boolean(req.body?.approve);
  row.approvalStatus = approve ? 'approved' : 'rejected';
  logAgencyAudit(row, approve ? 'registration_approved' : 'registration_rejected');
  addNotification(
    row.userId,
    row.id,
    approve ? 'Agency approved' : 'Agency registration rejected',
    approve
      ? isProviderSubscribed(row)
        ? 'Your agency registration was approved and your advert is now live.'
        : `Your agency registration was approved. Subscribe (KES ${AGENCY_SUBSCRIPTION_COST}/month) from your wallet to publish your advert.`
      : 'Your agency registration was rejected by admin. Your advert will not be published.'
  );
  broadcast('provider:updated', serializeProvider(row));
  scheduleMapChanged();
  res.json({ ok: true, approvalStatus: row.approvalStatus });
});

app.get('/api/admin/dashboard', requireAdmin, (_req, res) => {
  const pendingDeposits = deposits.filter((d) => d.status === 'pending');
  const pendingProviderDeposits = pendingDeposits.filter((d) => d.depositType !== 'public_coins');
  const pendingPublicDeposits = pendingDeposits.filter((d) => d.depositType === 'public_coins');
  const pendingWithdrawals = withdrawals.filter((w) => w.status === 'pending');
  const allProviders = Array.from(providers.values()).filter((p) => p.kind !== 'agency').sort((a, b) => b.id - a.id);
  const allAgencies = Array.from(providers.values()).filter((p) => p.kind === 'agency').sort((a, b) => b.id - a.id);
  const publicUsers = Array.from(users.values())
    .filter((u) => u.role === 'public')
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, 30)
    .map((u) => ({
      id: u.id,
      name: u.username,
      coinBalance: Number(u.coinBalance || 0),
      isGuest: Boolean(u.isGuest),
      locationOn: Boolean(u.locationOn),
    }));

  const now = Date.now();
  const activeCount = allProviders.filter(
    (p) => !p.blacklisted && p.subscriptionExpiresAt && p.subscriptionExpiresAt > now
  ).length;
  const expiredCount = allProviders.filter(
    (p) => !p.blacklisted && (!p.subscriptionExpiresAt || p.subscriptionExpiresAt <= now)
  ).length;
  const blacklistedCount = allProviders.filter((p) => Boolean(p.blacklisted)).length;
  const expiringSoon = allProviders.filter(
    (p) =>
      !p.blacklisted &&
      p.subscriptionExpiresAt &&
      p.subscriptionExpiresAt > now &&
      p.subscriptionExpiresAt - now <= 7 * 24 * 60 * 60 * 1000
  ).length;

  res.json({
    pendingDeposits,
    pendingProviderDeposits,
    pendingPublicDeposits,
    pendingWithdrawals,
    publicUsers,
    providers: allProviders.map((p) => ({
      id: p.id,
      n: p.name,
      t: p.trade,
      balance: p.walletBalance,
      subscribed: isProviderSubscribed(p),
      blacklisted: Boolean(p.blacklisted),
      photoCount: getProviderPhotos(p.id).length,
      isUserOwned: Boolean(p.userId),
    })),
    stats: {
      pending: pendingDeposits.length,
      pendingProviders: pendingProviderDeposits.length,
      pendingPublic: pendingPublicDeposits.length,
      active: activeCount,
      expiring: expiringSoon,
      suspended: expiredCount,
      blacklisted: blacklistedCount,
    },
    banking: computeBankingSummary(),
    agencies: allAgencies.map((a) => ({
      id: a.id,
      userId: a.userId,
      ...serializeAgencyDetails(a),
      name: a.name,
      balance: a.walletBalance,
      subscribed: isProviderSubscribed(a),
      subscriptionExpiresAt: a.subscriptionExpiresAt,
      blacklisted: Boolean(a.blacklisted),
      pendingDeposits: pendingProviderDeposits.filter((d) => d.providerId === a.id).length,
    })),
    agencyAudit: agencyAudit.slice(0, 200),
    agencyRevenue: agencyAudit
      .filter((e) => e.action === 'subscription_paid')
      .reduce((sum, e) => sum + Number(e.amount || 0), 0),
  });
});

app.post('/api/admin/banking/close-year', requireAdmin, (_req, res) => {
  syncFiscalYear();
  const closedYear = activeFiscalYear;
  closeFiscalYear(closedYear);
  const banking = computeBankingSummary();
  broadcast('banking:updated', { closedYear, activeYear: banking.activeYear }, { adminOnly: true });
  res.json({ ok: true, closedYear, banking });
});

app.post('/api/admin/deposits/:id/resolve', requireAdmin, (req, res) => {
  const depositId = Number(req.params.id);
  const { approve } = req.body || {};
  const deposit = deposits.find((d) => d.id === depositId && d.status === 'pending');
  if (!Number.isInteger(depositId) || !deposit) {
    res.status(404).json({ error: 'Deposit not found or already processed' });
    return;
  }

  deposit.status = approve ? 'approved' : 'rejected';
  {
    const ag = deposit.providerId ? providers.get(deposit.providerId) : null;
    if (ag && ag.kind === 'agency' && deposit.depositType !== 'public_coins') {
      logAgencyAudit(ag, approve ? 'deposit_approved' : 'deposit_rejected', {
        amount: deposit.amount,
        code: deposit.c,
        depositId: deposit.id,
      });
      if (approve) logAgencyAudit(ag, 'wallet_credited', { amount: deposit.amount, code: deposit.c, depositId: deposit.id });
    }
  }
  if (approve) {
    if (deposit.depositType === 'public_coins') {
      if (deposit.userId) {
        const targetUser = users.get(deposit.userId);
        if (targetUser) {
          targetUser.coinBalance = Number(targetUser.coinBalance || 0) + deposit.amount;
        }
      }
      recordBankingEntry({
        source: 'public_coin_deposit',
        amount: deposit.amount,
        label: `${deposit.n} · Public Coins`,
        code: deposit.c,
      });
    } else {
      if (deposit.providerId) {
        const p = providers.get(deposit.providerId);
        if (p) p.walletBalance += deposit.amount;
      }
      recordBankingEntry({
        source: 'provider_deposit',
        amount: deposit.amount,
        label: `${deposit.n} · Provider deposit`,
        code: deposit.c,
      });
    }
  }

  if (deposit.userId) {
    if (approve) {
      addNotification(
        deposit.userId,
        deposit.providerId,
        deposit.depositType === 'public_coins' ? 'Coins credited' : 'Payment approved',
        deposit.depositType === 'public_coins'
          ? `Your M-Pesa deposit of KES ${deposit.amount} (${deposit.c}) was approved. ${deposit.amount} Coins credited to your private wallet.`
          : `Your M-Pesa payment of KES ${deposit.amount} (${deposit.c}) has been approved and credited to your private wallet. You can now subscribe.`
      );
    } else {
      addNotification(
        deposit.userId,
        deposit.providerId,
        'Payment declined',
        `Your M-Pesa payment (${deposit.c}) for KES ${deposit.amount} was declined by admin.`
      );
    }
  }

  broadcast('deposit:resolved', { id: depositId, approved: Boolean(approve), userId: deposit.userId });
  res.json({ ok: true, approved: Boolean(approve) });
});

app.post('/api/admin/withdrawals/:id/complete', requireAdmin, (req, res) => {
  const wdId = Number(req.params.id);
  const wd = withdrawals.find((w) => w.id === wdId && w.status === 'pending');
  if (!Number.isInteger(wdId) || !wd) {
    res.status(404).json({ error: 'Withdrawal not found or already completed' });
    return;
  }

  wd.status = 'paid';
  wd.paidAt = Date.now();
  if (wd.userId) {
    addNotification(
      wd.userId,
      wd.providerId,
      'Cash withdrawal sent',
      `Your manual cash withdrawal of KES ${wd.amount} to ${wd.phone} has been completed.`
    );
  }
  broadcast('withdrawal:completed', { id: wdId, userId: wd.userId });
  res.json({ ok: true });
});

app.post('/api/admin/providers/:id/blacklist', requireAdmin, (req, res) => {
  const providerId = Number(req.params.id);
  const provider = providers.get(providerId);
  if (!Number.isInteger(providerId) || !provider) {
    res.status(404).json({ error: 'Provider not found' });
    return;
  }

  const nextBlacklisted = Boolean(req.body?.blacklisted);
  provider.blacklisted = nextBlacklisted;
  provider.status = nextBlacklisted ? 'blacklisted' : 'active';
  if (provider.kind === 'agency') logAgencyAudit(provider, nextBlacklisted ? 'agency_suspended' : 'agency_reactivated');
  if (nextBlacklisted) {
    provider.isLive = false;
  } else {
    provider.isLive =
      Boolean(provider.posted) &&
      isProviderSubscribed(provider) &&
      Boolean(provider.locationOn) &&
      !provider.invisible;
  }

  if (provider.userId) {
    for (const s of io.sockets.sockets.values()) {
      if (s.data.userId === provider.userId) {
        if (nextBlacklisted) {
          userLocations.delete(s.id);
        } else if (typeof s.data.lastLat === 'number' && typeof s.data.lastLng === 'number' && !s.data.invisible) {
          userLocations.set(s.id, {
            lat: s.data.lastLat,
            lng: s.data.lastLng,
            role: s.data.role || 'provider',
            blacklisted: false,
            updatedAt: Date.now(),
          });
        }
      }
    }
    pushNearbyUpdates();

    addNotification(
      provider.userId,
      providerId,
      nextBlacklisted ? 'Account blacklisted' : 'Account unblocked',
      nextBlacklisted
        ? 'Admin has blacklisted/blocked your provider profile. You will not be visible to public users until unblocked.'
        : 'Admin has removed your profile from the blacklist. You are visible to public users again.'
    );
  }

  broadcast('providers:changed', serializeProvider(provider));
  scheduleMapChanged();
  res.json({ ok: true, blacklisted: nextBlacklisted });
});

app.post('/api/admin/providers/:id/expire', requireAdmin, (req, res) => {
  const providerId = Number(req.params.id);
  const provider = providers.get(providerId);
  if (!Number.isInteger(providerId) || !provider) {
    res.status(404).json({ error: 'Provider not found' });
    return;
  }

  provider.subscriptionExpiresAt = Date.now() - 1000;
  provider.posted = false;
  provider.isLive = false;
  if (provider.kind === 'agency') {
    logAgencyAudit(provider, 'subscription_expired');
  }

  if (provider.userId) {
    addNotification(
      provider.userId,
      providerId,
      'Subscription expired',
      `Your monthly subscription has expired. Only Wallet and Notifications are available until you renew (KES ${subscriptionCostFor(provider)}).`
    );
  }

  broadcast('provider:updated', serializeProvider(provider));
  scheduleMapChanged();
  res.json({ ok: true });
});

app.post('/api/admin/users/:id/expire-map', requireAdmin, (req, res) => {
  const u = users.get(req.params.id);
  if (!u || u.isGuest) {
    res.status(404).json({ error: 'User not found' });
    return;
  }
  u.mapExpiresAt = Date.now() - 1000;
  scheduleMapChanged();
  res.json({ ok: true });
});

async function start() {
  const distDir = path.resolve(process.cwd(), 'dist');
  const indexFile = path.join(distDir, 'index.html');
  const forceDev = process.argv.includes('--dev');

  if (!forceDev && fs.existsSync(indexFile)) {
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(indexFile);
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  const port = Number(process.env.PORT) || 3000;
  server.listen(port, '0.0.0.0', () => {
    console.log(`PopApp server listening on http://0.0.0.0:${port}`);
  });
}

start();
