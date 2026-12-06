import { useEffect, useState } from 'react';
import { StarButton, StarSummaryBadge } from './stars';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------
export interface AgencyBranch {
  label: string;
  lat: number;
  lng: number;
}

export interface AgencyDetails {
  description: string;
  country: string;
  state: string;
  city: string;
  address: string;
  lat: number;
  lng: number;
  branches: AgencyBranch[];
  phone: string;
  whatsapp: string;
  thumbnail: string;
  approvalStatus: 'pending' | 'approved' | 'rejected';
  posted?: boolean;
  published: boolean;
}

export interface AgencyPublic extends AgencyDetails {
  id: number;
  name: string;
  starCount?: number;
}

export interface AgencyAdminItem extends AgencyPublic {
  userId: string | null;
  balance: number;
  subscribed: boolean;
  subscriptionExpiresAt: number | null;
  blacklisted: boolean;
  pendingDeposits: number;
}

export interface AgencyAuditItem {
  id: number;
  at: number;
  agencyId: number;
  agencyName: string;
  action: string;
  amount?: number;
  code?: string;
  expiresAt?: number;
}

export interface InboxThread {
  userId: string;
  userName: string;
  userInitials: string;
  userRole?: string;
  lastSender: string;
  lastMessage: string;
  createdAt: number;
}

type ApiFetch = <T>(url: string, options?: RequestInit) => Promise<T>;

const BLUE = '#2563EB';

const ACTION_LABELS: Record<string, string> = {
  agency_registered: 'Agency registered',
  agency_updated: 'Details updated',
  deposit_submitted: 'Deposit submitted',
  deposit_approved: 'Deposit approved',
  deposit_rejected: 'Deposit rejected',
  wallet_credited: 'Wallet credited',
  subscription_paid: 'Subscription paid',
  subscription_expired: 'Subscription expired',
  agency_posted: 'Posted to directory & map',
  registration_approved: 'Registration approved',
  registration_rejected: 'Registration rejected',
  agency_suspended: 'Suspended by admin',
  agency_reactivated: 'Reactivated by admin',
};

function fmtDate(ms: number): string {
  return new Date(ms).toLocaleString();
}

function waLink(num: string): string {
  const digits = num.replace(/\D/g, '');
  return digits.length >= 7 ? `https://wa.me/${digits}` : '#';
}

function telHref(num: string): string {
  const cleaned = num.replace(/[^\d+]/g, '');
  return cleaned.length >= 7 ? `tel:${cleaned}` : '#';
}

// ---------------------------------------------------------------------------
// Image: resize to a small JPEG thumbnail (max 320px, under ~60 KB)
// ---------------------------------------------------------------------------
export function compressThumbnail(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read file'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Invalid image file'));
      img.onload = () => {
        const scale = Math.min(1, 320 / Math.max(img.width, img.height));
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Canvas unavailable'));
          return;
        }
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        let quality = 0.72;
        let out = canvas.toDataURL('image/jpeg', quality);
        while (out.length > 60000 && quality > 0.3) {
          quality -= 0.1;
          out = canvas.toDataURL('image/jpeg', quality);
        }
        resolve(out);
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

// ---------------------------------------------------------------------------
// Register / edit form
// ---------------------------------------------------------------------------
interface BranchDraft {
  label: string;
  lat: string;
  lng: string;
}

export function AgencyForm({
  mode,
  initial,
  apiFetch,
  toast,
  onClose,
  onSaved,
}: {
  mode: 'register' | 'edit';
  initial?: AgencyPublic | null;
  apiFetch: ApiFetch;
  toast: (t: string) => void;
  onClose: () => void;
  onSaved: (res: { token?: string; user?: unknown }) => void;
}) {
  const [name, setName] = useState(initial?.name || '');
  const [description, setDescription] = useState(initial?.description || '');
  const [country, setCountry] = useState(initial?.country || 'Kenya');
  const [stateName, setStateName] = useState(initial?.state || '');
  const [city, setCity] = useState(initial?.city || '');
  const [address, setAddress] = useState(initial?.address || '');
  const [lat, setLat] = useState(initial ? String(initial.lat) : '');
  const [lng, setLng] = useState(initial ? String(initial.lng) : '');
  const [phone, setPhone] = useState(initial?.phone || '');
  const [whatsapp, setWhatsapp] = useState(initial?.whatsapp || '');
  const [thumbnail, setThumbnail] = useState(initial?.thumbnail || '');
  const [branches, setBranches] = useState<BranchDraft[]>(
    (initial?.branches || []).map((b) => ({ label: b.label, lat: String(b.lat), lng: String(b.lng) }))
  );
  const [busy, setBusy] = useState(false);

  const useMyLocation = (apply: (la: string, ln: string) => void) => {
    if (!navigator.geolocation) {
      toast('Location is not available on this device');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => apply(pos.coords.latitude.toFixed(6), pos.coords.longitude.toFixed(6)),
      () => toast('Could not read your location. Type the coordinates instead.'),
      { enableHighAccuracy: true, timeout: 10000 }
    );
  };

  const pickImage = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      setThumbnail(await compressThumbnail(file));
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not use that image');
    }
  };

  const submit = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const body = JSON.stringify({
        name,
        description,
        country,
        state: stateName,
        city,
        address,
        lat: lat.trim(),
        lng: lng.trim(),
        phone,
        whatsapp,
        thumbnail,
        branches: branches.map((b) => ({ label: b.label, lat: b.lat.trim(), lng: b.lng.trim() })),
      });
      const res = await apiFetch<{ token?: string; user?: unknown }>(
        mode === 'register' ? '/api/agencies/register' : '/api/agencies/update',
        { method: 'POST', body }
      );
      toast(mode === 'register' ? 'Agency registered. Deposit and subscribe from your Wallet.' : 'Agency details saved');
      onSaved(res);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not save agency');
    } finally {
      setBusy(false);
    }
  };

  const coordRow = (
    la: string,
    ln: string,
    setLa: (v: string) => void,
    setLn: (v: string) => void,
    extra?: React.ReactNode
  ) => (
    <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
      <input className="pop-input" placeholder="Latitude" inputMode="decimal" value={la} onChange={(e) => setLa(e.target.value)} />
      <input className="pop-input" placeholder="Longitude" inputMode="decimal" value={ln} onChange={(e) => setLn(e.target.value)} />
      <button type="button" className="chip" title="Use my current location" onClick={() => useMyLocation((a, b) => { setLa(a); setLn(b); })}>
        📍
      </button>
      {extra}
    </div>
  );

  return (
    <div className="pop-modal-backdrop" role="dialog" aria-modal="true" aria-label="Agency form">
      <div className="pop-modal" style={{ maxHeight: '92vh', overflowY: 'auto' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <h1 style={{ margin: 0 }}>{mode === 'register' ? 'Register Agency' : 'Edit Agency'}</h1>
          <button type="button" className="chip" onClick={onClose} aria-label="Close">×</button>
        </div>
        {mode === 'register' && (
          <div className="mut" style={{ margin: '6px 0 10px' }}>
            Agency subscription is KES 750 per month, paid from your private wallet after an admin-approved M-Pesa deposit.
          </div>
        )}
        <input className="pop-input" placeholder="Agency name" value={name} onChange={(e) => setName(e.target.value)} />
        <textarea
          className="pop-input"
          placeholder="What does your agency do?"
          rows={3}
          maxLength={500}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
        />
        <div className="grid" style={{ marginTop: 0 }}>
          <input className="pop-input" placeholder="Country" value={country} onChange={(e) => setCountry(e.target.value)} />
          <input className="pop-input" placeholder="State / County" value={stateName} onChange={(e) => setStateName(e.target.value)} />
        </div>
        <input className="pop-input" placeholder="City" value={city} onChange={(e) => setCity(e.target.value)} />
        <input className="pop-input" placeholder="Exact physical location (street, building, floor)" value={address} onChange={(e) => setAddress(e.target.value)} />

        <div className="mut" style={{ marginTop: '8px' }}>Main branch GPS</div>
        {coordRow(lat, lng, setLat, setLng)}

        <div className="mut" style={{ marginTop: '10px' }}>Additional branches (max 10)</div>
        {branches.map((b, i) => (
          <div key={i} style={{ border: '1px solid var(--line)', borderRadius: '12px', padding: '8px', marginTop: '6px' }}>
            <input
              className="pop-input"
              placeholder={`Branch ${i + 1} name`}
              value={b.label}
              onChange={(e) => setBranches((prev) => prev.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))}
            />
            {coordRow(
              b.lat,
              b.lng,
              (v) => setBranches((prev) => prev.map((x, j) => (j === i ? { ...x, lat: v } : x))),
              (v) => setBranches((prev) => prev.map((x, j) => (j === i ? { ...x, lng: v } : x))),
              <button type="button" className="chip" aria-label="Remove branch" onClick={() => setBranches((prev) => prev.filter((_, j) => j !== i))}>
                🗑
              </button>
            )}
          </div>
        ))}
        {branches.length < 10 && (
          <button type="button" className="btn ghost sm" style={{ marginTop: '6px' }} onClick={() => setBranches((prev) => [...prev, { label: '', lat: '', lng: '' }])}>
            + Add branch
          </button>
        )}

        <div className="grid" style={{ marginTop: '10px' }}>
          <input className="pop-input" placeholder="Telephone" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} />
          <input className="pop-input" placeholder="WhatsApp number" inputMode="tel" value={whatsapp} onChange={(e) => setWhatsapp(e.target.value)} />
        </div>

        <div className="mut" style={{ marginTop: '8px' }}>Advert thumbnail (auto-resized to a small image)</div>
        {thumbnail && (
          <img src={thumbnail} alt="Advert thumbnail preview" style={{ width: '96px', height: '96px', objectFit: 'cover', borderRadius: '12px', margin: '6px 0', display: 'block' }} />
        )}
        <input type="file" accept="image/*" onChange={pickImage} style={{ margin: '4px 0 10px' }} />

        <button type="button" className="btn" disabled={busy} onClick={submit}>
          {busy ? 'Saving…' : mode === 'register' ? 'Register Agency' : 'Save changes'}
        </button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Blue map pin card modal -> summary, contacts, physical location, chat -> Agency profile
// ---------------------------------------------------------------------------
export function AgencyCardModal({
  agency,
  starred,
  isSelf,
  onToggleStar,
  onClose,
  onChat,
  onVisitProfile,
}: {
  agency: AgencyPublic;
  starred?: boolean;
  isSelf?: boolean;
  onToggleStar?: (agency: AgencyPublic) => void;
  onClose: () => void;
  onChat?: (agency: AgencyPublic) => void;
  onVisitProfile?: (agency: AgencyPublic) => void;
}) {
  const safeTel = telHref(agency.phone);
  const safeWa = waLink(agency.whatsapp);
  const physicalLocation = [agency.address, agency.city, agency.state, agency.country].filter(Boolean).join(', ');
  const summaryText =
    agency.description.length > 140 ? `${agency.description.slice(0, 140)}…` : agency.description;

  return (
    <div
      className="pop-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Agency summary card"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="pop-modal" style={{ maxHeight: '90vh', overflowY: 'auto' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <span className="badge-tag" style={{ background: BLUE, color: '#fff', border: '1px solid #fff' }}>
              ● Agency
            </span>
            {onToggleStar ? (
              <StarButton
                count={agency.starCount || 0}
                starred={Boolean(starred)}
                disabled={isSelf}
                onClick={() => onToggleStar(agency)}
              />
            ) : (
              <StarSummaryBadge count={agency.starCount || 0} />
            )}
          </div>
          <button
            type="button"
            className="chip"
            style={{ minHeight: '32px', padding: '4px 10px' }}
            onClick={onClose}
            aria-label="Close agency card"
          >
            ×
          </button>
        </div>

        <button
          type="button"
          onClick={() => onVisitProfile?.(agency)}
          style={{
            display: 'flex',
            gap: '12px',
            marginTop: '10px',
            width: '100%',
            textAlign: 'left',
            background: 'transparent',
            border: 0,
            color: 'inherit',
            padding: 0,
            cursor: onVisitProfile ? 'pointer' : 'default',
          }}
        >
          {agency.thumbnail && (
            <img
              src={agency.thumbnail}
              alt={`${agency.name} advert`}
              loading="lazy"
              style={{ width: '84px', height: '84px', objectFit: 'cover', borderRadius: '12px', flexShrink: 0 }}
            />
          )}
          <span style={{ minWidth: 0, display: 'block' }}>
            <b style={{ fontSize: '17px', display: 'block' }}>{agency.name}</b>
            <span className="mut" style={{ display: 'block', marginTop: '2px' }}>
              📍 {physicalLocation || `${agency.city}, ${agency.country}`}
            </span>
            <span style={{ marginTop: '4px', display: 'block', fontSize: '13px', lineHeight: 1.4 }}>
              {summaryText}
            </span>
          </span>
        </button>

        <div className="card" style={{ marginTop: '10px' }}>
          <div className="mut">Physical location</div>
          <div style={{ fontSize: '13px', marginTop: '2px' }}>
            {physicalLocation || `${agency.city}, ${agency.country}`}
          </div>
          <div className="mut" style={{ marginTop: '6px' }}>Contact &amp; WhatsApp</div>
          <div style={{ fontSize: '13px', marginTop: '2px' }}>
            📞 {agency.phone} · 💬 {agency.whatsapp}
          </div>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: onChat ? '1fr 1fr 1fr' : '1fr 1fr', gap: '8px', marginTop: '10px' }}>
          <a
            className="btn sm"
            href={safeTel}
            style={{ textAlign: 'center', textDecoration: 'none', display: 'flex', alignItems: 'center', justifyContent: 'center', marginTop: 0 }}
          >
            📞 Call
          </a>
          <a
            className="btn ghost sm"
            href={safeWa}
            target="_blank"
            rel="noopener noreferrer"
            style={{ textAlign: 'center', textDecoration: 'none', display: 'flex', alignItems: 'center', justifyContent: 'center', marginTop: 0 }}
          >
            💬 WhatsApp
          </a>
          {onChat && (
            <button
              type="button"
              className="btn ghost sm"
              style={{ marginTop: 0 }}
              onClick={() => onChat(agency)}
            >
              ✉️ Chat
            </button>
          )}
        </div>

        {onVisitProfile && (
          <button
            type="button"
            className="btn sm"
            style={{ marginTop: '8px' }}
            onClick={() => onVisitProfile(agency)}
          >
            Visit agency profile ›
          </button>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Dedicated full Agency profile view
// ---------------------------------------------------------------------------
export function AgencyProfileModal({
  agency,
  starred,
  isSelf,
  onToggleStar,
  onClose,
  onBack,
  onChat,
}: {
  agency: AgencyPublic;
  starred?: boolean;
  isSelf?: boolean;
  onToggleStar?: (agency: AgencyPublic) => void;
  onClose: () => void;
  onBack?: () => void;
  onChat?: (agency: AgencyPublic) => void;
}) {
  const safeTel = telHref(agency.phone);
  const safeWa = waLink(agency.whatsapp);
  const physicalLocation = [agency.address, agency.city, agency.state, agency.country].filter(Boolean).join(', ');
  const mapLink = (lat: number, lng: number) => `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}#map=16/${lat}/${lng}`;

  return (
    <div
      className="pop-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Agency profile"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="pop-modal" style={{ maxHeight: '92vh', overflowY: 'auto' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
            {onBack && (
              <button
                type="button"
                className="chip"
                style={{ minHeight: '32px', padding: '4px 10px' }}
                onClick={onBack}
              >
                ‹ Back
              </button>
            )}
            <span className="badge-tag" style={{ background: BLUE, color: '#fff', border: '1px solid #fff' }}>
              ● Agency Profile
            </span>
            {onToggleStar ? (
              <StarButton
                count={agency.starCount || 0}
                starred={Boolean(starred)}
                disabled={isSelf}
                onClick={() => onToggleStar(agency)}
              />
            ) : (
              <StarSummaryBadge count={agency.starCount || 0} />
            )}
          </div>
          <button
            type="button"
            className="chip"
            style={{ minHeight: '32px', padding: '4px 10px' }}
            onClick={onClose}
            aria-label="Close agency profile"
          >
            ×
          </button>
        </div>

        <div style={{ display: 'flex', gap: '12px', alignItems: 'center', marginTop: '12px' }}>
          {agency.thumbnail ? (
            <img
              src={agency.thumbnail}
              alt={agency.name}
              style={{ width: '92px', height: '92px', objectFit: 'cover', borderRadius: '14px', flexShrink: 0 }}
            />
          ) : (
            <div className="av" style={{ width: '64px', height: '64px', background: BLUE, color: '#fff', fontSize: '20px' }}>
              {agency.name.slice(0, 2).toUpperCase()}
            </div>
          )}
          <div style={{ minWidth: 0 }}>
            <h1 style={{ margin: 0, fontSize: '20px' }}>{agency.name}</h1>
            <div className="mut" style={{ marginTop: '2px' }}>
              {agency.city}{agency.state ? `, ${agency.state}` : ''}, {agency.country}
            </div>
          </div>
        </div>

        <div className="card" style={{ marginTop: '12px' }}>
          <div className="mut">About this agency</div>
          <div style={{ marginTop: '4px', lineHeight: 1.5 }}>{agency.description}</div>
        </div>

        <div className="card" style={{ marginTop: '8px' }}>
          <div className="mut">Physical location</div>
          <div style={{ marginTop: '4px' }}>{physicalLocation || `${agency.city}, ${agency.country}`}</div>
          <div className="mut" style={{ marginTop: '8px' }}>Telephone</div>
          <div style={{ marginTop: '2px' }}>📞 {agency.phone}</div>
          <div className="mut" style={{ marginTop: '8px' }}>WhatsApp</div>
          <div style={{ marginTop: '2px' }}>💬 {agency.whatsapp}</div>
        </div>

        <div className="card" style={{ marginTop: '8px' }}>
          <div className="mut">Branches &amp; Map Locations</div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '6px' }}>
            <span>Main branch · {agency.lat.toFixed(5)}, {agency.lng.toFixed(5)}</span>
            <a href={mapLink(agency.lat, agency.lng)} target="_blank" rel="noopener noreferrer" style={{ fontSize: '12px' }}>
              Map ↗
            </a>
          </div>
          {agency.branches.map((b, i) => (
            <div key={i} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '4px' }}>
              <span>{b.label} · {b.lat.toFixed(5)}, {b.lng.toFixed(5)}</span>
              <a href={mapLink(b.lat, b.lng)} target="_blank" rel="noopener noreferrer" style={{ fontSize: '12px' }}>
                Map ↗
              </a>
            </div>
          ))}
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: onChat ? '1fr 1fr 1fr' : '1fr 1fr', gap: '8px', marginTop: '12px' }}>
          <a
            className="btn sm"
            href={safeTel}
            style={{ textAlign: 'center', textDecoration: 'none', display: 'flex', alignItems: 'center', justifyContent: 'center', marginTop: 0 }}
          >
            📞 Call
          </a>
          <a
            className="btn ghost sm"
            href={safeWa}
            target="_blank"
            rel="noopener noreferrer"
            style={{ textAlign: 'center', textDecoration: 'none', display: 'flex', alignItems: 'center', justifyContent: 'center', marginTop: 0 }}
          >
            💬 WhatsApp
          </a>
          {onChat && (
            <button
              type="button"
              className="btn sm"
              style={{ marginTop: 0, background: BLUE, color: '#fff' }}
              onClick={() => onChat(agency)}
            >
              ✉️ Chat
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Directory category "Agency"
// ---------------------------------------------------------------------------
export function AgencyList({
  agencies,
  onOpen,
  onChat,
  onClose,
}: {
  agencies: AgencyPublic[];
  onOpen: (id: number) => void;
  onChat?: (agency: AgencyPublic) => void;
  onClose: () => void;
}) {
  return (
    <div className="pop-modal-backdrop" role="dialog" aria-modal="true" aria-label="Agency directory">
      <div className="pop-modal" style={{ maxHeight: '90vh', overflowY: 'auto' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <h1 style={{ margin: 0 }}>Agency</h1>
          <button type="button" className="chip" onClick={onClose} aria-label="Close">×</button>
        </div>
        {agencies.length === 0 && <div className="mut" style={{ marginTop: '10px' }}>No agencies are advertising right now.</div>}
        {agencies.map((a) => (
          <div
            key={a.id}
            className="card"
            style={{ marginTop: '8px' }}
          >
            <button
              type="button"
              style={{ display: 'flex', gap: '10px', width: '100%', textAlign: 'left', background: 'transparent', border: 0, color: 'inherit', padding: 0, cursor: 'pointer' }}
              onClick={() => onOpen(a.id)}
            >
              {a.thumbnail && <img src={a.thumbnail} alt="" loading="lazy" style={{ width: '56px', height: '56px', objectFit: 'cover', borderRadius: '10px', flexShrink: 0 }} />}
              <span style={{ minWidth: 0 }}>
                <b>{a.name}</b>
                <span className="mut" style={{ display: 'block' }}>{a.address ? `${a.address}, ` : ''}{a.city}, {a.country}</span>
                <span style={{ display: 'block', fontSize: '13px', marginTop: '2px' }}>{a.description.slice(0, 80)}{a.description.length > 80 ? '…' : ''}</span>
                <span className="mut" style={{ display: 'block', marginTop: '2px' }}>📞 {a.phone}</span>
              </span>
            </button>
            <div style={{ display: 'grid', gridTemplateColumns: onChat ? '1fr 1fr 1fr' : '1fr 1fr', gap: '8px', marginTop: '8px' }}>
              <a className="btn sm" href={telHref(a.phone)} style={{ textAlign: 'center', textDecoration: 'none', display: 'flex', alignItems: 'center', justifyContent: 'center', marginTop: 0 }}>📞 Call</a>
              <a className="btn ghost sm" href={waLink(a.whatsapp)} target="_blank" rel="noopener noreferrer" style={{ textAlign: 'center', textDecoration: 'none', display: 'flex', alignItems: 'center', justifyContent: 'center', marginTop: 0 }}>💬 WhatsApp</a>
              {onChat && (
                <button type="button" className="btn ghost sm" style={{ marginTop: 0 }} onClick={() => onChat(a)}>
                  ✉️ Chat
                </button>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Agency owner home (wallet / deposit / subscribe live in the existing Wallet tab)
// ---------------------------------------------------------------------------
export function AgencyOwnerPanel({
  agency,
  name,
  starCount,
  balance,
  subscribed,
  daysLeft,
  subCost,
  apiFetch,
  historyKey,
  inbox,
  onReplyChat,
  onEdit,
  onWallet,
  onPost,
}: {
  agency: AgencyDetails;
  name: string;
  starCount?: number;
  balance: number;
  subscribed: boolean;
  daysLeft: number;
  subCost: number;
  apiFetch: ApiFetch;
  historyKey: string;
  inbox?: InboxThread[];
  onReplyChat?: (thread: InboxThread) => void;
  onEdit: () => void;
  onWallet?: () => void;
  onPost?: () => void;
}) {
  const [history, setHistory] = useState<AgencyAuditItem[]>([]);
  useEffect(() => {
    let live = true;
    apiFetch<{ history: AgencyAuditItem[] }>('/api/agencies/history')
      .then((r) => live && setHistory(r.history || []))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [apiFetch, historyKey]);

  const statusText =
    agency.approvalStatus === 'rejected'
      ? 'Registration rejected by admin'
      : agency.published
        ? 'Advert is live on the service provider list and map (blue pin)'
        : !subscribed
          ? `Subscription inactive — deposit & subscribe (KES ${subCost}) in Wallet`
          : !agency.posted
            ? 'Subscription active — click POST to go to the service provider list & map'
            : 'Advert hidden';

  return (
    <>
      <div className="row" style={{ border: 0, padding: 0 }}>
        <div className="grow">
          <h1>{name}</h1>
          <div className="mut">Agency dashboard</div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
          <StarSummaryBadge count={starCount ?? 0} />
          <span className="badge-tag" style={{ background: BLUE, color: '#fff', border: '1px solid #fff' }}>● Agency</span>
        </div>
      </div>
      <div className="card" style={{ marginTop: '8px' }}>
        <div className="mut">Status</div>
        <b style={{ color: agency.published ? 'var(--ok)' : 'var(--warn)' }}>{statusText}</b>
        <div className="mut" style={{ marginTop: '6px' }}>
          Subscription: {subscribed ? `active · ${daysLeft} days left` : 'inactive'} · Wallet: KES {balance}
        </div>
      </div>
      {subscribed && onPost && (
        <div
          className="card"
          style={{
            marginTop: '10px',
            border: agency.posted ? '1px solid var(--ok)' : `1px solid ${BLUE}`,
          }}
        >
          <b style={{ color: agency.posted ? 'var(--ok)' : '#60A5FA' }}>
            {agency.posted ? 'Posted to Service Provider List & Map ✓' : 'Final Step: POST to Service Provider List & Map'}
          </b>
          <div className="mut" style={{ marginTop: '4px' }}>
            {agency.posted
              ? 'Your agency appears in the Agency category and as a blue dot on the map.'
              : 'Subscription is paid! Click the POST icon to place your agency on the service provider list and map as a blue dot.'}
          </div>
          <button
            type="button"
            className="btn sm"
            style={{ marginTop: '8px', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px' }}
            onClick={onPost}
          >
            <span aria-hidden="true">📤</span> POST
          </button>
        </div>
      )}
      <div className="grid">
        {onWallet && <button className="btn sm" onClick={onWallet}>Wallet · Deposit · Subscribe</button>}
        <button className="btn ghost sm" onClick={onEdit}>Edit agency &amp; branches</button>
      </div>
      <div className="card" style={{ marginTop: '10px' }}>
        {agency.thumbnail && (
          <img
            src={agency.thumbnail}
            alt={`${name} advert thumbnail`}
            style={{ width: '72px', height: '72px', objectFit: 'cover', borderRadius: '10px', marginBottom: '8px', display: 'block' }}
          />
        )}
        <div className="mut">Contacts</div>
        <div>📞 {agency.phone} · 💬 {agency.whatsapp}</div>
        <div className="mut" style={{ marginTop: '6px' }}>Locations</div>
        <div>Main · {agency.lat.toFixed(5)}, {agency.lng.toFixed(5)}</div>
        {agency.branches.map((b, i) => (
          <div key={i}>{b.label} · {b.lat.toFixed(5)}, {b.lng.toFixed(5)}</div>
        ))}
      </div>
      {inbox && onReplyChat && (
        <>
          <h1 style={{ marginTop: '14px', fontSize: '16px' }}>Incoming chats ({inbox.length})</h1>
          {inbox.length === 0 && <div className="mut">No messages yet. Public users and service providers can chat you from the map pin or profile.</div>}
          {inbox.map((t) => (
            <div key={t.userId} className="row" style={{ borderBottom: '1px solid var(--line)' }}>
              <div className="av">{t.userInitials}</div>
              <div className="grow">
                <b>{t.userName}</b>{' '}
                <span className="mut">· {t.userRole === 'provider' ? 'Service Provider' : 'Public User'}</span>
                <div className="mut">{t.lastSender === 'p' ? 'You: ' : ''}{t.lastMessage}</div>
              </div>
              <button type="button" className="chip on" onClick={() => onReplyChat(t)}>
                Chat
              </button>
            </div>
          ))}
        </>
      )}
      <h1 style={{ marginTop: '14px', fontSize: '16px' }}>Payment &amp; subscription history</h1>
      {history.length === 0 && <div className="mut">Nothing yet.</div>}
      {history.map((h) => (
        <div key={h.id} className="row" style={{ borderBottom: '1px solid var(--line)' }}>
          <div className="grow">
            <b>{ACTION_LABELS[h.action] || h.action}</b>
            <div className="mut">{fmtDate(h.at)}{h.code ? ` · ${h.code}` : ''}</div>
          </div>
          {typeof h.amount === 'number' && <b>KES {h.amount}</b>}
        </div>
      ))}
    </>
  );
}

// ---------------------------------------------------------------------------
// Admin panel (deposits are approved in the existing deposits list; they are labelled "(Agency)")
// ---------------------------------------------------------------------------
export function AgencyAdminPanel({
  agencies,
  audit,
  revenue,
  apiFetch,
  toast,
  onChanged,
}: {
  agencies: AgencyAdminItem[];
  audit: AgencyAuditItem[];
  revenue: number;
  apiFetch: ApiFetch;
  toast: (t: string) => void;
  onChanged: () => void;
}) {
  const [showAudit, setShowAudit] = useState(false);

  const act = async (url: string, body: unknown, okMsg: string) => {
    try {
      await apiFetch(url, { method: 'POST', body: JSON.stringify(body) });
      toast(okMsg);
      onChanged();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Action failed');
    }
  };

  const mapLink = (lat: number, lng: number) => `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}#map=16/${lat}/${lng}`;

  return (
    <div style={{ marginTop: '18px' }}>
      <h1>Agencies ({agencies.length})</h1>
      <div className="card">
        <div className="mut">Agency subscription revenue</div>
        <b>KES {revenue}</b>
        <div className="mut" style={{ marginTop: '4px' }}>
          Agency M-Pesa deposits appear in the provider deposits list above, labelled “(Agency)”. Approve or decline them there.
        </div>
      </div>
      {agencies.length === 0 && <div className="mut" style={{ marginTop: '8px' }}>No agencies registered yet.</div>}
      {agencies.map((a) => (
        <div key={a.id} className="card" style={{ marginTop: '8px' }}>
          <div style={{ display: 'flex', gap: '10px' }}>
            {a.thumbnail && <img src={a.thumbnail} alt="" loading="lazy" style={{ width: '48px', height: '48px', objectFit: 'cover', borderRadius: '10px' }} />}
            <div style={{ minWidth: 0 }}>
              <b>{a.name}</b>
              <div className="mut">{a.city}, {a.country} · {a.phone}</div>
              <div className="mut">
                {a.approvalStatus.toUpperCase()}
                {a.blacklisted ? ' · SUSPENDED' : ''} · Wallet KES {a.balance} ·{' '}
                {a.subscribed && a.subscriptionExpiresAt ? `Subscribed until ${new Date(a.subscriptionExpiresAt).toLocaleDateString()}` : 'Not subscribed'}
                {a.pendingDeposits ? ` · ${a.pendingDeposits} pending deposit(s)` : ''}
              </div>
            </div>
          </div>
          <div className="mut" style={{ marginTop: '6px' }}>
            Branches:{' '}
            <a href={mapLink(a.lat, a.lng)} target="_blank" rel="noopener noreferrer">Main</a>
            {a.branches.map((b, i) => (
              <span key={i}> · <a href={mapLink(b.lat, b.lng)} target="_blank" rel="noopener noreferrer">{b.label}</a></span>
            ))}
          </div>
          <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', marginTop: '8px' }}>
            {a.approvalStatus !== 'approved' && (
              <button className="btn sm" onClick={() => act(`/api/admin/agencies/${a.id}/review`, { approve: true }, 'Agency approved')}>Approve</button>
            )}
            {a.approvalStatus !== 'rejected' && (
              <button className="btn ghost sm" onClick={() => act(`/api/admin/agencies/${a.id}/review`, { approve: false }, 'Agency rejected')}>Reject</button>
            )}
            <button
              className="btn ghost sm"
              onClick={() => act(`/api/admin/providers/${a.id}/blacklist`, { blacklisted: !a.blacklisted }, a.blacklisted ? 'Agency reactivated' : 'Agency suspended')}
            >
              {a.blacklisted ? 'Reactivate' : 'Suspend'}
            </button>
            {a.subscribed && (
              <button
                className="btn ghost sm"
                onClick={() => act(`/api/admin/providers/${a.id}/expire`, {}, 'Agency subscription expired')}
              >
                Expire
              </button>
            )}
          </div>
        </div>
      ))}
      <button className="btn ghost sm" style={{ marginTop: '10px' }} onClick={() => setShowAudit((v) => !v)}>
        {showAudit ? 'Hide' : 'Show'} agency audit trail
      </button>
      {showAudit &&
        audit.map((e) => (
          <div key={e.id} className="row" style={{ borderBottom: '1px solid var(--line)' }}>
            <div className="grow">
              <b>{e.agencyName}</b> · {ACTION_LABELS[e.action] || e.action}
              <div className="mut">{fmtDate(e.at)}{e.code ? ` · ${e.code}` : ''}</div>
            </div>
            {typeof e.amount === 'number' && <b>KES {e.amount}</b>}
          </div>
        ))}
    </div>
  );
}
