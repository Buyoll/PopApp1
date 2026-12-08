import { useEffect, useRef, useState } from 'react';
import { EMOJI_FONT_STACK } from './EmojiPicker';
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
  userId?: string | null;
  avatarUrl?: string | null;
  role?: 'SP' | 'AG' | 'PU';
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
  avatarUrl?: string | null;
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
// Shared profile photo helpers & component (used by Public User & Agency)
// ---------------------------------------------------------------------------
export function resizeAvatarToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      reject(new Error('Please select a JPEG, PNG, or WebP image'));
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read image file'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Invalid or corrupted image file'));
      img.onload = () => {
        const maxSide = 256;
        const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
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
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL('image/jpeg', 0.8));
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

function CircularPhotoOrInitials({
  url,
  initials,
  size = 42,
  bg,
}: {
  url?: string | null;
  initials: string;
  size?: number;
  bg?: string;
}) {
  const [broken, setBroken] = useState(false);
  useEffect(() => {
    setBroken(false);
  }, [url]);

  if (url && !broken) {
    return (
      <div
        className="av"
        style={{
          width: `${size}px`,
          height: `${size}px`,
          overflow: 'hidden',
          padding: 0,
          flexShrink: 0,
        }}
      >
        <img
          src={url}
          alt=""
          loading="lazy"
          onError={() => setBroken(true)}
          style={{
            width: '100%',
            height: '100%',
            objectFit: 'cover',
            borderRadius: '50%',
            display: 'block',
          }}
        />
      </div>
    );
  }
  return (
    <div
      className="av"
      style={{
        width: `${size}px`,
        height: `${size}px`,
        fontSize: `${Math.max(12, Math.round(size * 0.34))}px`,
        background: bg,
        color: bg ? '#FFFFFF' : undefined,
        flexShrink: 0,
      }}
    >
      {initials}
    </div>
  );
}

export function ProfilePhotoSection({
  isGuest,
  avatarUrl,
  initials,
  apiFetch,
  toast,
  onSaved,
  onDeleted,
  title = 'Profile photo (optional)',
}: {
  isGuest?: boolean;
  avatarUrl?: string | null;
  initials: string;
  apiFetch: ApiFetch;
  toast: (t: string) => void;
  onSaved: (res: { avatarVersion: number; avatarUrl: string }) => Promise<void> | void;
  onDeleted: () => Promise<void> | void;
  title?: string;
}) {
  const [previewDataUrl, setPreviewDataUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const displayUrl = previewDataUrl || avatarUrl || null;

  const handleSelectFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const dataUrl = await resizeAvatarToDataUrl(file);
      setPreviewDataUrl(dataUrl);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not load profile photo');
    }
  };

  const handleSave = async () => {
    if (!previewDataUrl || busy) return;
    setBusy(true);
    try {
      const res = await apiFetch<{ avatarVersion: number; avatarUrl: string }>('/api/profile/photo', {
        method: 'POST',
        body: JSON.stringify({ imageData: previewDataUrl }),
      });
      setPreviewDataUrl(null);
      await onSaved(res);
      toast('Profile photo saved');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not save profile photo');
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async () => {
    if (busy) return;
    if (previewDataUrl && !avatarUrl) {
      setPreviewDataUrl(null);
      return;
    }
    setBusy(true);
    try {
      await apiFetch('/api/profile/photo', { method: 'DELETE' });
      setPreviewDataUrl(null);
      await onDeleted();
      toast('Profile photo deleted');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not delete profile photo');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="form-section" style={{ marginTop: '10px', marginBottom: '10px' }}>
      <div className="form-section-title">{title}</div>
      {isGuest ? (
        <div className="mut">Register an account to upload a profile photo.</div>
      ) : (
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
          <CircularPhotoOrInitials url={displayUrl} initials={initials} size={52} />
          <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', flex: 1 }}>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              style={{ display: 'none' }}
              onChange={handleSelectFile}
            />
            <button
              type="button"
              className="chip"
              disabled={busy}
              onClick={() => fileInputRef.current?.click()}
            >
              {avatarUrl || previewDataUrl ? 'Change photo' : 'Upload photo'}
            </button>
            {previewDataUrl && (
              <button
                type="button"
                className="chip on"
                disabled={busy}
                onClick={() => void handleSave()}
              >
                {busy ? 'Saving…' : 'Save'}
              </button>
            )}
            {(avatarUrl || previewDataUrl) && (
              <button
                type="button"
                className="chip"
                disabled={busy}
                style={{ color: 'var(--warn)', borderColor: 'rgba(254, 44, 85, 0.35)' }}
                onClick={() => void handleDelete()}
              >
                Delete photo
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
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
  const thumbInputRef = useRef<HTMLInputElement | null>(null);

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
    <div style={{ display: 'flex', gap: '6px', alignItems: 'center', marginTop: '6px' }}>
      <input className="pop-input mono" style={{ marginTop: 0 }} placeholder="Latitude" inputMode="decimal" value={la} onChange={(e) => setLa(e.target.value)} />
      <input className="pop-input mono" style={{ marginTop: 0 }} placeholder="Longitude" inputMode="decimal" value={ln} onChange={(e) => setLn(e.target.value)} />
      <button type="button" className="chip" title="Use my current location" onClick={() => useMyLocation((a, b) => { setLa(a); setLn(b); })}>
        📍
      </button>
      {extra}
    </div>
  );

  return (
    <div className="pop-modal-backdrop" role="dialog" aria-modal="true" aria-label="Agency form">
      <div className="pop-modal" style={{ maxHeight: '92vh', overflowY: 'auto' }}>
        <div className="modal-head">
          <div>
            <div className="dash-kicker">Agency Setup</div>
            <h1 style={{ margin: 0 }}>{mode === 'register' ? 'Register Agency' : 'Edit Agency'}</h1>
          </div>
          <button type="button" className="chip" style={{ minHeight: '32px', padding: '4px 10px' }} onClick={onClose} aria-label="Close">×</button>
        </div>

        {mode === 'register' && (
          <div className="alert-card info" style={{ marginTop: 0 }}>
            <div className="mut" style={{ color: 'var(--ink)' }}>
              Agency subscription is <b className="tabular">KES 750/mo</b>, paid from your private wallet after an admin-approved M-Pesa deposit.
            </div>
          </div>
        )}

        <div className="form-section">
          <div className="form-section-title">Agency Identity</div>
          <input className="pop-input" style={{ marginTop: '4px' }} placeholder="Agency name" value={name} onChange={(e) => setName(e.target.value)} />
          <textarea
            className="pop-textarea"
            placeholder="What does your agency do?"
            rows={3}
            maxLength={500}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
        </div>

        <div className="form-section">
          <div className="form-section-title">Location &amp; Branches</div>
          <div className="grid" style={{ marginTop: '4px' }}>
            <input className="pop-input" style={{ marginTop: 0 }} placeholder="Country" value={country} onChange={(e) => setCountry(e.target.value)} />
            <input className="pop-input" style={{ marginTop: 0 }} placeholder="State / County" value={stateName} onChange={(e) => setStateName(e.target.value)} />
          </div>
          <input className="pop-input" placeholder="City" value={city} onChange={(e) => setCity(e.target.value)} />
          <input className="pop-input" placeholder="Exact physical location (street, building, floor)" value={address} onChange={(e) => setAddress(e.target.value)} />

          <div className="mut" style={{ marginTop: '10px', fontWeight: 600 }}>Main branch GPS</div>
          {coordRow(lat, lng, setLat, setLng)}

          <div className="mut" style={{ marginTop: '10px', fontWeight: 600 }}>Additional branches (max 10)</div>
          {branches.map((b, i) => (
            <div key={i} style={{ border: '1px solid rgba(255,255,255,0.08)', borderRadius: '12px', padding: '10px', marginTop: '6px', background: 'rgba(1,1,1,0.25)' }}>
              <input
                className="pop-input"
                style={{ marginTop: 0 }}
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
            <button type="button" className="btn ghost sm" style={{ marginTop: '8px' }} onClick={() => setBranches((prev) => [...prev, { label: '', lat: '', lng: '' }])}>
              + Add branch
            </button>
          )}
        </div>

        <div className="form-section">
          <div className="form-section-title">Contacts &amp; Advert Thumbnail</div>
          <div className="grid" style={{ marginTop: '4px' }}>
            <input className="pop-input" style={{ marginTop: 0 }} placeholder="Telephone" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} />
            <input className="pop-input" style={{ marginTop: 0 }} placeholder="WhatsApp number" inputMode="tel" value={whatsapp} onChange={(e) => setWhatsapp(e.target.value)} />
          </div>

          <div className="mut" style={{ marginTop: '10px', fontWeight: 600 }}>Advert thumbnail</div>
          {thumbnail && (
            <img src={thumbnail} alt="Advert thumbnail preview" style={{ width: '96px', height: '96px', objectFit: 'cover', borderRadius: '12px', margin: '8px 0 6px', display: 'block', border: '1px solid rgba(255,255,255,0.12)' }} />
          )}
          <input
            ref={thumbInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            style={{ display: 'none' }}
            onChange={pickImage}
          />
          <button
            type="button"
            className="btn ghost sm"
            style={{ marginTop: '6px' }}
            onClick={() => thumbInputRef.current?.click()}
          >
            {thumbnail ? 'Replace Thumbnail' : '+ Add Thumbnail'}
          </button>
          <div className="mut" style={{ marginTop: '6px' }}>
            Upload one image or photo to represent your agency advertisement. This image will be displayed as the thumbnail for your agency advert.
          </div>
        </div>

        <button type="button" className="btn" style={{ marginTop: '12px' }} disabled={busy} onClick={submit}>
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
        <div className="modal-head">
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <span className="pop-role-chip ag">AG</span>
            <span className="badge-tag" style={{ background: BLUE, color: '#fff', border: '1px solid rgba(255,255,255,0.35)' }}>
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
            alignItems: 'flex-start',
            width: '100%',
            textAlign: 'left',
            background: 'transparent',
            border: 0,
            color: 'inherit',
            padding: 0,
            cursor: onVisitProfile ? 'pointer' : 'default',
          }}
        >
          {agency.thumbnail ? (
            <img
              src={agency.thumbnail}
              alt={`${agency.name} advert`}
              loading="lazy"
              style={{ width: '80px', height: '80px', objectFit: 'cover', borderRadius: '14px', flexShrink: 0, border: '1px solid rgba(255,255,255,0.1)' }}
            />
          ) : (
            <CircularPhotoOrInitials
              url={agency.avatarUrl}
              initials={agency.name.slice(0, 2).toUpperCase()}
              size={56}
              bg={BLUE}
            />
          )}
          <span style={{ minWidth: 0, display: 'block', flex: 1 }}>
            <span style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
              {agency.thumbnail && (
                <CircularPhotoOrInitials
                  url={agency.avatarUrl}
                  initials={agency.name.slice(0, 2).toUpperCase()}
                  size={26}
                  bg={BLUE}
                />
              )}
              <span className="pop-role-chip ag">AG</span>
              <b style={{ fontSize: '17px', letterSpacing: '-0.01em' }}>{agency.name}</b>
            </span>
            <span className="mut" style={{ display: 'block', marginTop: '2px' }}>
              📍 {physicalLocation || `${agency.city}, ${agency.country}`}
            </span>
            <span style={{ marginTop: '5px', display: 'block', fontSize: '13px', lineHeight: 1.45, color: 'rgba(255,255,255,0.88)' }}>
              {summaryText}
            </span>
          </span>
        </button>

        <div className="card" style={{ marginTop: '12px' }}>
          <div className="dash-kicker">Physical location</div>
          <div style={{ fontSize: '13px', marginTop: '2px' }}>
            {physicalLocation || `${agency.city}, ${agency.country}`}
          </div>
          <div className="dash-kicker" style={{ marginTop: '10px' }}>Contact &amp; WhatsApp</div>
          <div className="tabular" style={{ fontSize: '13px', marginTop: '2px' }}>
            📞 {agency.phone} · 💬 {agency.whatsapp}
          </div>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: onChat ? '1fr 1fr 1fr' : '1fr 1fr', gap: '8px', marginTop: '12px' }}>
          <a
            className="btn sm"
            href={safeTel}
            style={{ textDecoration: 'none', marginTop: 0 }}
          >
            📞 Call
          </a>
          <a
            className="btn ghost sm"
            href={safeWa}
            target="_blank"
            rel="noopener noreferrer"
            style={{ textDecoration: 'none', marginTop: 0 }}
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
            style={{ marginTop: '8px', background: BLUE, color: '#fff' }}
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
        <div className="modal-head">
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
            <span className="pop-role-chip ag">AG</span>
            <span className="badge-tag" style={{ background: BLUE, color: '#fff', border: '1px solid rgba(255,255,255,0.35)' }}>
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

        <div style={{ display: 'flex', gap: '12px', alignItems: 'center' }}>
          {agency.avatarUrl ? (
            <CircularPhotoOrInitials
              url={agency.avatarUrl}
              initials={agency.name.slice(0, 2).toUpperCase()}
              size={64}
              bg={BLUE}
            />
          ) : agency.thumbnail ? (
            <img
              src={agency.thumbnail}
              alt={agency.name}
              style={{ width: '84px', height: '84px', objectFit: 'cover', borderRadius: '14px', flexShrink: 0, border: '1px solid rgba(255,255,255,0.12)' }}
            />
          ) : (
            <CircularPhotoOrInitials
              url={null}
              initials={agency.name.slice(0, 2).toUpperCase()}
              size={64}
              bg={BLUE}
            />
          )}
          <div style={{ minWidth: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
              <span className="pop-role-chip ag">AG</span>
              <h1 style={{ margin: 0, fontSize: '20px' }}>{agency.name}</h1>
            </div>
            <div className="mut" style={{ marginTop: '2px' }}>
              {agency.city}{agency.state ? `, ${agency.state}` : ''}, {agency.country}
            </div>
          </div>
        </div>

        <div className="card" style={{ marginTop: '12px' }}>
          <div className="dash-kicker">About this agency</div>
          <div style={{ marginTop: '4px', lineHeight: 1.5, fontSize: '13.5px' }}>{agency.description}</div>
        </div>

        <div className="card" style={{ marginTop: '8px' }}>
          <div className="dash-kicker">Physical location</div>
          <div style={{ marginTop: '3px', fontSize: '13.5px' }}>{physicalLocation || `${agency.city}, ${agency.country}`}</div>
          <div className="grid" style={{ marginTop: '10px' }}>
            <div>
              <div className="dash-kicker">Telephone</div>
              <div className="tabular" style={{ fontSize: '13px' }}>📞 {agency.phone}</div>
            </div>
            <div>
              <div className="dash-kicker">WhatsApp</div>
              <div className="tabular" style={{ fontSize: '13px' }}>💬 {agency.whatsapp}</div>
            </div>
          </div>
        </div>

        <div className="card" style={{ marginTop: '8px' }}>
          <div className="dash-kicker">Branches &amp; Map Locations</div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '6px', paddingBottom: agency.branches.length ? '6px' : 0, borderBottom: agency.branches.length ? '1px solid rgba(255,255,255,0.06)' : 0 }}>
            <span style={{ fontSize: '13px' }}>
              Main branch · <span className="mono mut">{agency.lat.toFixed(5)}, {agency.lng.toFixed(5)}</span>
            </span>
            <a href={mapLink(agency.lat, agency.lng)} target="_blank" rel="noopener noreferrer" className="chip" style={{ minHeight: '28px', padding: '2px 10px', fontSize: '11.5px', textDecoration: 'none' }}>
              Map ↗
            </a>
          </div>
          {agency.branches.map((b, i) => (
            <div key={i} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '6px' }}>
              <span style={{ fontSize: '13px' }}>
                {b.label} · <span className="mono mut">{b.lat.toFixed(5)}, {b.lng.toFixed(5)}</span>
              </span>
              <a href={mapLink(b.lat, b.lng)} target="_blank" rel="noopener noreferrer" className="chip" style={{ minHeight: '28px', padding: '2px 10px', fontSize: '11.5px', textDecoration: 'none' }}>
                Map ↗
              </a>
            </div>
          ))}
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: onChat ? '1fr 1fr 1fr' : '1fr 1fr', gap: '8px', marginTop: '12px' }}>
          <a
            className="btn sm"
            href={safeTel}
            style={{ textDecoration: 'none', marginTop: 0 }}
          >
            📞 Call
          </a>
          <a
            className="btn ghost sm"
            href={safeWa}
            target="_blank"
            rel="noopener noreferrer"
            style={{ textDecoration: 'none', marginTop: 0 }}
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
        <div className="modal-head">
          <div>
            <div className="dash-kicker">Verified Directory</div>
            <h1 style={{ margin: 0 }}>Agency ({agencies.length})</h1>
          </div>
          <button type="button" className="chip" style={{ minHeight: '32px', padding: '4px 10px' }} onClick={onClose} aria-label="Close">×</button>
        </div>
        {agencies.length === 0 && (
          <div className="card" style={{ textAlign: 'center' }}>
            <div className="mut">No agencies are advertising right now.</div>
          </div>
        )}
        {agencies.map((a) => (
          <div
            key={a.id}
            className="card"
            style={{ marginTop: '8px' }}
          >
            <button
              type="button"
              style={{ display: 'flex', gap: '12px', width: '100%', textAlign: 'left', background: 'transparent', border: 0, color: 'inherit', padding: 0, cursor: 'pointer', alignItems: 'center' }}
              onClick={() => onOpen(a.id)}
            >
              {a.thumbnail ? (
                <img src={a.thumbnail} alt="" loading="lazy" style={{ width: '58px', height: '58px', objectFit: 'cover', borderRadius: '12px', flexShrink: 0, border: '1px solid rgba(255,255,255,0.1)' }} />
              ) : (
                <CircularPhotoOrInitials
                  url={a.avatarUrl}
                  initials={a.name.slice(0, 2).toUpperCase()}
                  size={48}
                  bg={BLUE}
                />
              )}
              <span style={{ minWidth: 0 }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                  <span className="pop-role-chip ag">AG</span>
                  <b style={{ fontSize: '15px' }}>{a.name}</b>
                </span>
                <span className="mut" style={{ display: 'block', marginTop: '2px' }}>{a.address ? `${a.address}, ` : ''}{a.city}, {a.country}</span>
                <span style={{ display: 'block', fontSize: '12.5px', marginTop: '3px', color: 'rgba(255,255,255,0.86)' }}>{a.description.slice(0, 80)}{a.description.length > 80 ? '…' : ''}</span>
                <span className="mut tabular" style={{ display: 'block', marginTop: '3px' }}>📞 {a.phone}</span>
              </span>
            </button>
            <div style={{ display: 'grid', gridTemplateColumns: onChat ? '1fr 1fr 1fr' : '1fr 1fr', gap: '8px', marginTop: '10px' }}>
              <a className="btn sm" href={telHref(a.phone)} style={{ textDecoration: 'none', marginTop: 0 }}>📞 Call</a>
              <a className="btn ghost sm" href={waLink(a.whatsapp)} target="_blank" rel="noopener noreferrer" style={{ textDecoration: 'none', marginTop: 0 }}>💬 WhatsApp</a>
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
  avatarUrl,
  isGuest,
  starCount,
  balance,
  subscribed,
  daysLeft,
  subCost,
  apiFetch,
  toast,
  onPhotoSaved,
  onPhotoDeleted,
  historyKey,
  inbox,
  onReplyChat,
  onEdit,
  onWallet,
  onPost,
}: {
  agency: AgencyDetails;
  name: string;
  avatarUrl?: string | null;
  isGuest?: boolean;
  starCount?: number;
  balance: number;
  subscribed: boolean;
  daysLeft: number;
  subCost: number;
  apiFetch: ApiFetch;
  toast: (t: string) => void;
  onPhotoSaved: (res: { avatarVersion: number; avatarUrl: string }) => Promise<void> | void;
  onPhotoDeleted: () => Promise<void> | void;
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

  const initials =
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase() || '')
      .join('') || 'AG';

  return (
    <>
      <div className="dash-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0, flex: 1 }}>
          <CircularPhotoOrInitials url={avatarUrl} initials={initials} size={46} bg={BLUE} />
          <div className="grow">
            <div className="dash-kicker">Agency Workspace</div>
            <h1 style={{ margin: 0 }}>{name}</h1>
            <div className="mut">Agency dashboard</div>
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexShrink: 0 }}>
          <StarSummaryBadge count={starCount ?? 0} />
          <span className="pop-role-chip ag">AG</span>
          <span className="badge-tag" style={{ background: BLUE, color: '#fff', border: '1px solid rgba(255,255,255,0.35)' }}>● Agency</span>
        </div>
      </div>

      <ProfilePhotoSection
        isGuest={isGuest}
        avatarUrl={avatarUrl}
        initials={initials}
        apiFetch={apiFetch}
        toast={toast}
        onSaved={onPhotoSaved}
        onDeleted={onPhotoDeleted}
        title="Agency profile photo (optional)"
      />

      <div className={`alert-card ${agency.published ? 'ok' : 'warn'}`} style={{ marginTop: 0 }}>
        <div className="dash-kicker">Status</div>
        <b style={{ color: agency.published ? 'var(--ok)' : 'var(--warn)', fontSize: '13.5px' }}>{statusText}</b>
        <div className="grid" style={{ marginTop: '10px' }}>
          <div className="stat-card" style={{ padding: '8px 10px' }}>
            <div className="mut">Subscription</div>
            <div className="big" style={{ fontSize: '15px', color: subscribed ? 'var(--ok)' : 'var(--warn)' }}>
              {subscribed ? `${daysLeft}d left` : 'Inactive'}
            </div>
          </div>
          <div className="stat-card" style={{ padding: '8px 10px' }}>
            <div className="mut">Private Wallet</div>
            <div className="big" style={{ fontSize: '15px' }}>KES {balance.toLocaleString()}</div>
          </div>
        </div>
      </div>

      {subscribed && onPost && (
        <div
          className={`alert-card ${agency.posted ? 'ok' : 'info'}`}
        >
          <b style={{ color: agency.posted ? 'var(--ok)' : '#60A5FA', fontSize: '13.5px' }}>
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
            style={{ marginTop: '10px' }}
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
        <div style={{ display: 'flex', gap: '12px', alignItems: 'center' }}>
          {agency.thumbnail && (
            <img
              src={agency.thumbnail}
              alt={`${name} advert thumbnail`}
              style={{ width: '64px', height: '64px', objectFit: 'cover', borderRadius: '12px', flexShrink: 0, border: '1px solid rgba(255,255,255,0.1)' }}
            />
          )}
          <div className="grow">
            <div className="dash-kicker">Contacts</div>
            <div className="tabular" style={{ fontSize: '13.5px' }}>📞 {agency.phone} · 💬 {agency.whatsapp}</div>
          </div>
        </div>
        <div className="dash-kicker" style={{ marginTop: '10px' }}>Locations</div>
        <div style={{ fontSize: '13px', marginTop: '2px' }}>
          Main · <span className="mono mut">{agency.lat.toFixed(5)}, {agency.lng.toFixed(5)}</span>
        </div>
        {agency.branches.map((b, i) => (
          <div key={i} style={{ fontSize: '13px', marginTop: '3px' }}>
            {b.label} · <span className="mono mut">{b.lat.toFixed(5)}, {b.lng.toFixed(5)}</span>
          </div>
        ))}
      </div>

      {inbox && onReplyChat && (
        <>
          <div className="section-head">
            <h2>Incoming chats</h2>
            <span className="section-count">{inbox.length}</span>
          </div>
          {inbox.length === 0 ? (
            <div className="card">
              <div className="mut">No messages yet. Public users and service providers can chat you from the map pin or profile.</div>
            </div>
          ) : (
            <div className="list-group">
              {inbox.map((t) => (
                <div key={t.userId} className="row">
                  {t.avatarUrl ? (
                    <div className="av" style={{ overflow: 'hidden', padding: 0 }}>
                      <img
                        src={t.avatarUrl}
                        alt=""
                        loading="lazy"
                        style={{ width: '100%', height: '100%', objectFit: 'cover', borderRadius: '50%', display: 'block' }}
                        onError={(e) => {
                          const img = e.currentTarget;
                          const parent = img.parentElement;
                          img.remove();
                          if (parent) parent.textContent = t.userInitials;
                        }}
                      />
                    </div>
                  ) : (
                    <div className="av">{t.userInitials}</div>
                  )}
                  <div className="grow">
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', flexWrap: 'wrap' }}>
                      <span className={`pop-role-chip ${t.userRole === 'provider' ? 'sp' : 'pu'}`}>
                        {t.userRole === 'provider' ? 'SP' : 'PU'}
                      </span>
                      <b>{t.userName}</b>
                    </span>{' '}
                    <span className="mut">· {t.userRole === 'provider' ? 'Service Provider' : 'Public User'}</span>
                    <div className="mut" style={{ fontFamily: EMOJI_FONT_STACK }}>
                      {t.lastSender === 'p' ? 'You: ' : ''}
                      {t.lastMessage}
                    </div>
                  </div>
                  <button type="button" className="chip on" onClick={() => onReplyChat(t)}>
                    Chat
                  </button>
                </div>
              ))}
            </div>
          )}
        </>
      )}

      <div className="section-head">
        <h2>Payment &amp; subscription history</h2>
        <span className="section-count">{history.length}</span>
      </div>
      {history.length === 0 ? (
        <div className="card">
          <div className="mut">Nothing yet.</div>
        </div>
      ) : (
        <div className="list-group">
          {history.map((h) => (
            <div key={h.id} className="row">
              <div className="grow">
                <b>{ACTION_LABELS[h.action] || h.action}</b>
                <div className="mut tabular">
                  {fmtDate(h.at)}
                  {h.code ? <> · <span className="mono">{h.code}</span></> : ''}
                </div>
              </div>
              {typeof h.amount === 'number' && <b className="tabular">KES {h.amount.toLocaleString()}</b>}
            </div>
          ))}
        </div>
      )}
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
      <div className="section-head" style={{ marginTop: 0 }}>
        <h2>Agencies</h2>
        <span className="section-count">{agencies.length}</span>
      </div>
      <div className="stat-card">
        <div className="mut">Agency subscription revenue</div>
        <div className="big" style={{ color: 'var(--ok)' }}>KES {revenue.toLocaleString()}</div>
        <div className="mut" style={{ marginTop: '4px' }}>
          Agency M-Pesa deposits appear in the provider deposits list above, labelled “(Agency)”. Approve or decline them there.
        </div>
      </div>
      {agencies.length === 0 && (
        <div className="card" style={{ marginTop: '8px' }}>
          <div className="mut">No agencies registered yet.</div>
        </div>
      )}
      {agencies.map((a) => (
        <div key={a.id} className="card" style={{ marginTop: '8px' }}>
          <div style={{ display: 'flex', gap: '10px', alignItems: 'center' }}>
            {a.thumbnail && <img src={a.thumbnail} alt="" loading="lazy" style={{ width: '48px', height: '48px', objectFit: 'cover', borderRadius: '10px', flexShrink: 0, border: '1px solid rgba(255,255,255,0.1)' }} />}
            <div style={{ minWidth: 0, flex: 1 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
                <b>{a.name}</b>
                <span className="badge-tag" style={{ background: a.approvalStatus === 'approved' ? 'rgba(37,244,238,0.12)' : 'rgba(254,44,85,0.12)', color: a.approvalStatus === 'approved' ? 'var(--ok)' : 'var(--warn)', border: '1px solid currentColor' }}>
                  {a.approvalStatus.toUpperCase()}
                </span>
              </div>
              <div className="mut">{a.city}, {a.country} · <span className="tabular">{a.phone}</span></div>
              <div className="mut tabular">
                {a.blacklisted ? 'SUSPENDED · ' : ''}Wallet KES {a.balance.toLocaleString()} ·{' '}
                {a.subscribed && a.subscriptionExpiresAt ? `Subscribed until ${new Date(a.subscriptionExpiresAt).toLocaleDateString()}` : 'Not subscribed'}
                {a.pendingDeposits ? ` · ${a.pendingDeposits} pending deposit(s)` : ''}
              </div>
            </div>
          </div>
          <div className="mut" style={{ marginTop: '8px' }}>
            Branches:{' '}
            <a href={mapLink(a.lat, a.lng)} target="_blank" rel="noopener noreferrer" style={{ color: '#60A5FA' }}>Main</a>
            {a.branches.map((b, i) => (
              <span key={i}> · <a href={mapLink(b.lat, b.lng)} target="_blank" rel="noopener noreferrer" style={{ color: '#60A5FA' }}>{b.label}</a></span>
            ))}
          </div>
          <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', marginTop: '10px' }}>
            {a.approvalStatus !== 'approved' && (
              <button className="btn sm" style={{ flex: 1 }} onClick={() => act(`/api/admin/agencies/${a.id}/review`, { approve: true }, 'Agency approved')}>Approve</button>
            )}
            {a.approvalStatus !== 'rejected' && (
              <button className="btn ghost sm" style={{ flex: 1 }} onClick={() => act(`/api/admin/agencies/${a.id}/review`, { approve: false }, 'Agency rejected')}>Reject</button>
            )}
            <button
              className="btn ghost sm"
              style={{ flex: 1 }}
              onClick={() => act(`/api/admin/providers/${a.id}/blacklist`, { blacklisted: !a.blacklisted }, a.blacklisted ? 'Agency reactivated' : 'Agency suspended')}
            >
              {a.blacklisted ? 'Reactivate' : 'Suspend'}
            </button>
            {a.subscribed && (
              <button
                className="btn ghost sm"
                style={{ flex: 1 }}
                onClick={() => act(`/api/admin/providers/${a.id}/expire`, {}, 'Agency subscription expired')}
              >
                Expire
              </button>
            )}
          </div>
        </div>
      ))}
      <button className="btn ghost sm" style={{ marginTop: '10px' }} onClick={() => setShowAudit((v) => !v)}>
        {showAudit ? 'Hide' : 'Show'} agency audit trail ({audit.length})
      </button>
      {showAudit && audit.length > 0 && (
        <div className="list-group">
          {audit.map((e) => (
            <div key={e.id} className="row">
              <div className="grow">
                <b>{e.agencyName}</b> · {ACTION_LABELS[e.action] || e.action}
                <div className="mut tabular">{fmtDate(e.at)}{e.code ? <> · <span className="mono">{e.code}</span></> : ''}</div>
              </div>
              {typeof e.amount === 'number' && <b className="tabular">KES {e.amount.toLocaleString()}</b>}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
