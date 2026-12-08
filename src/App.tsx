import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import {
  type GlobalPin,
  type LiveMarker,
  LyftMap,
  type MapCustomer,
  NAIROBI_CENTER,
  type NearbySocketUser,
  type PinRoleCode,
} from './components/LyftMap';
import { LiveChat, type ChatItem } from './LiveChat';
import {
  EMOJI_FONT_STACK,
  EmojiPopover,
  EmojiToggleButton,
  countGraphemes,
  insertEmojiAtCaret,
  restoreCaret,
} from './EmojiPicker';
import {
  AgencyAdminPanel,
  AgencyCardModal,
  AgencyForm,
  AgencyList,
  AgencyOwnerPanel,
  AgencyProfileModal,
  ProfilePhotoSection,
  type AgencyAdminItem,
  type AgencyAuditItem,
  type AgencyDetails,
  type AgencyPublic,
  type InboxThread,
} from './AgencyUI';
import {
  StarButton,
  StarSummaryBadge,
  formatStarCount,
  providerAccountKey,
  publicAccountKey,
} from './stars';

type Role = 'public' | 'provider' | 'admin';
type PublicStage = 'home' | 'profile' | 'order' | 'search' | 'arrive' | 'serve' | 'done';
type Tab = 'home' | 'act' | 'al' | 'wal' | 'notif';
type Overlay = null | 'chat' | 'contact' | 'cust_chat' | 'cust_offer' | 'reward' | 'live_show';

interface PhotoItem {
  id: number;
  url: string;
  caption: string;
}

interface Provider {
  kind?: string;
  role?: PinRoleCode;
  subCost?: number;
  agency?: AgencyDetails;
  id: number;
  userId: string | null;
  avatarUrl?: string | null;
  n: string;
  i: string;
  t: string;
  age?: number | null;
  weightKg?: number | null;
  tribeOrRace?: string;
  d: number;
  a: number;
  lat: number;
  lng: number;
  bio: string;
  about: string;
  gender: string;
  sexualOrientation: string;
  county: string;
  city: string;
  citiesEstates?: string[];
  vipBadge?: boolean;
  bdsmBadge?: boolean;
  liveShowEnabled?: boolean;
  hasLiveShow?: boolean;
  liveShowPrice?: number;
  liveShowUnlocked?: boolean;
  liveShowExpiresAt?: number | null;
  liveShowUrl?: string;
  f: number;
  l: number;
  ph: string;
  sv: [string, number][];
  location: string;
  serviceMode: string;
  incallPrice: number | null;
  outcallPrice: number | null;
  contactPref: string;
  live: boolean;
  posted?: boolean;
  locationOn: boolean;
  balance: number;
  subscribed: boolean;
  subscriptionExpiresAt: number | null;
  daysLeft: number;
  photos: PhotoItem[];
  photoCount: number;
  earnings: number;
  jobs: number;
  rating: number;
  starCount?: number;
  status: string;
  blacklisted?: boolean;
}

interface AlertItem {
  id: number;
  provider_id: number;
  provider_user_id?: string | null;
  provider_avatar_url?: string | null;
  alert_type?: 'newcomer' | 'marketing' | 'activity';
  is_global?: boolean;
  message: string;
  service_name?: string;
  offer_price?: number | null;
  time_label: string;
  provider_name: string;
  provider_initials: string;
}

interface OfferItem {
  id: string;
  service_name: string;
  price: number;
  message: string;
  created_at: number;
  provider_id: number;
  provider_user_id?: string | null;
  provider_avatar_url?: string | null;
  provider_name: string;
  provider_initials: string;
}

interface RecentChatItem {
  providerId: number;
  providerUserId?: string | null;
  avatarUrl?: string | null;
  providerName: string;
  providerInitials: string;
  lastSender: string;
  lastMessage: string;
  createdAt: number;
}

interface ProviderNotification {
  id: number;
  title: string;
  body: string;
  is_read: number;
  created_at: number;
  alertType?: string;
  customerUserId?: string;
  customerName?: string;
  customerInitials?: string;
  customerPhone?: string | null;
  distanceM?: number;
  wantedService?: string;
  proposedPrice?: number | null;
  lat?: number;
  lng?: number;
}

interface MyDepositItem {
  id: number;
  depositType?: 'provider' | 'public_coins';
  n: string;
  c: string;
  amount: number;
  t: string;
  status: string;
}

interface WithdrawalItem {
  id: number;
  providerName: string;
  phone: string;
  amount: number;
  status: string;
  t: string;
  createdAt: number;
}

interface CoinTransferItem {
  id: number;
  fromUserId: string;
  fromName: string;
  toProviderId: number;
  toProviderName: string;
  coins: number;
  kesValue: number;
  message: string;
  createdAt: number;
}

interface ActivityItem {
  id: string;
  d: number;
  p: string;
  i: string;
  providerUserId?: string | null;
  avatarUrl?: string | null;
  s: string;
  f: number;
  r: number;
}

interface PendingRequest {
  id: string;
  role?: PinRoleCode;
  n: string;
  i: string;
  s: string;
  d: string;
  p: number;
  providerId: number;
  clientPhone?: string | null;
}

interface PendingDeposit {
  id: number;
  depositType?: 'provider' | 'public_coins';
  n: string;
  c: string;
  t: string;
  amount: number;
}

interface AdminProviderItem {
  id: number;
  n: string;
  t: string;
  balance: number;
  subscribed: boolean;
  blacklisted: boolean;
  photoCount: number;
  isUserOwned: boolean;
}

interface AdminPublicUserItem {
  id: string;
  name: string;
  coinBalance: number;
  isGuest: boolean;
  locationOn: boolean;
}

interface BankingEntryItem {
  id: number;
  fiscalYear: number;
  source: 'provider_deposit' | 'public_coin_deposit' | 'subscription' | 'live_show_commission';
  amount: number;
  label: string;
  code: string;
  createdAt: number;
}

interface BankingMonthlyItem {
  month: string;
  total: number;
  isCurrent?: boolean;
}

interface BankingArchiveItem {
  year: number;
  archiveLabel: string;
  totalRevenue: number;
  providerDepositsTotal: number;
  publicCoinDepositsTotal: number;
  liveShowRevenueTotal?: number;
  subscriptionsTotal: number;
  entryCount: number;
  monthlyBreakdown: { month: string; total: number }[];
  closedAt: number;
}

interface BankingSummary {
  activeYear: number;
  adminWalletCoins?: number;
  todayTotal: number;
  monthTotal: number;
  yearTotal: number;
  allTimeTotal: number;
  providerDepositsTotal: number;
  publicCoinDepositsTotal: number;
  liveShowRevenueTotal?: number;
  subscriptionsTotal: number;
  monthlyBreakdown: BankingMonthlyItem[];
  recentEntries: BankingEntryItem[];
  archivedYears: BankingArchiveItem[];
}

interface AdminStats {
  pending: number;
  pendingProviders: number;
  pendingPublic: number;
  active: number;
  expiring: number;
  suspended: number;
  blacklisted: number;
}

interface UserSession {
  id: string;
  name: string;
  role: Role;
  isGuest: boolean;
  adminUnlocked: boolean;
  avatarUrl?: string | null;
  coinBalance?: number;
  locationOn: boolean;
  invisible?: boolean;
  discreet?: boolean;
  appearOnMap?: boolean;
  revealPhone?: boolean;
  phone?: string;
  wantedService?: string;
  proposedPrice?: number | null;
  starCount?: number;
  accountKey?: string;
  lat?: number;
  lng?: number;
}

const KENYA_COUNTIES = [
  'Nairobi',
  'Mombasa',
  'Kisumu',
  'Nakuru',
  'Kiambu',
  'Uasin Gishu',
  'Machakos',
  'Kajiado',
  'Kilifi',
  'Nyeri',
  'Other',
];

const GENDER_OPTIONS = ['Woman', 'Man', 'Non-binary', 'Prefer not to say'];
const ORIENTATION_OPTIONS = ['Straight', 'Gay', 'Lesbian', 'Bisexual', 'Queer', 'Prefer not to say'];

const ESTATE_SUGGESTIONS = [
  'Nairobi CBD',
  'Westlands',
  'Kilimani',
  'Kileleshwa',
  'Kasarani',
  'South B',
  'Nyali',
];

function isSafeExternalHttpUrl(raw?: string): boolean {
  if (!raw || typeof raw !== 'string') return false;
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function sanitizeTelHref(phone?: string | null): string | null {
  if (!phone || typeof phone !== 'string') return null;
  const cleaned = phone.replace(/[^\d+]/g, '');
  if (cleaned.replace(/\D/g, '').length < 7) return null;
  return `tel:${cleaned}`;
}

function calcHaversineMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

const ROLE_LABELS: Record<Role, string> = {
  public: 'Public',
  provider: 'Service provider',
  admin: 'Admin',
};

function compressImageToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read file'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Invalid image file'));
      img.onload = () => {
        const maxSide = 640;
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
        resolve(canvas.toDataURL('image/jpeg', 0.78));
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

function resolveAvatarUrl(
  baseUrl: string | null | undefined,
  userId: string | null | undefined,
  avatarVersions: Record<string, number | null>
): string | null {
  if (userId && userId in avatarVersions) {
    const ver = avatarVersions[userId];
    return ver ? `/api/avatars/${userId}?v=${ver}` : null;
  }
  return baseUrl || null;
}

function UserAvatar({
  url,
  initials,
  className = 'av',
  style,
}: {
  url?: string | null;
  initials: string;
  className?: string;
  style?: React.CSSProperties;
}) {
  const [broken, setBroken] = useState(false);
  useEffect(() => {
    setBroken(false);
  }, [url]);
  if (url && !broken) {
    return (
      <div className={className} style={{ ...style, overflow: 'hidden', padding: 0 }}>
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
    <div className={className} style={style}>
      {initials}
    </div>
  );
}

function mergeLiveChatItem(prev: ChatItem[], incoming: ChatItem): ChatItem[] {
  if (!incoming) return prev;
  const byId = prev.findIndex((x) => x.id === incoming.id);
  if (byId >= 0) {
    const next = prev.slice();
    next[byId] = { ...incoming, clientId: prev[byId].clientId ?? incoming.clientId };
    return next;
  }
  if (incoming.clientId) {
    const byClient = prev.findIndex((x) => x.clientId && x.clientId === incoming.clientId);
    if (byClient >= 0) {
      const next = prev.slice();
      next[byClient] = incoming;
      return next;
    }
  }
  return [...prev, incoming].slice(-40);
}

function mergeLiveChatList(prev: ChatItem[], serverItems: ChatItem[]): ChatItem[] {
  let merged = serverItems.slice(-40);
  for (const item of prev) {
    if (item.id < 0 && item.clientId) {
      const confirmed = merged.some((s) => s.clientId === item.clientId);
      if (!confirmed) {
        merged = [...merged, item].slice(-40);
      }
    }
  }
  return merged;
}

export default function App() {
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<UserSession | null>(null);
  const [providers, setProviders] = useState<Provider[]>([]);
  const [alerts, setAlerts] = useState<AlertItem[]>([]);
  const [followedIds, setFollowedIds] = useState<number[]>([]);
  const [likedIds, setLikedIds] = useState<number[]>([]);
  const [starredAccountIds, setStarredAccountIds] = useState<string[]>([]);
  const [activity, setActivity] = useState<ActivityItem[]>([]);
  const [incomingOffers, setIncomingOffers] = useState<OfferItem[]>([]);
  const [recentChats, setRecentChats] = useState<RecentChatItem[]>([]);
  const [nearbyCustomers, setNearbyCustomers] = useState<MapCustomer[]>([]);
  const [notifications, setNotifications] = useState<ProviderNotification[]>([]);
  const [myDeposits, setMyDeposits] = useState<MyDepositItem[]>([]);
  const [myWithdrawals, setMyWithdrawals] = useState<WithdrawalItem[]>([]);
  const [myCoinTransfers, setMyCoinTransfers] = useState<CoinTransferItem[]>([]);
  const [myProviderProfile, setMyProviderProfile] = useState<Provider | null>(null);
  const [liveChatItems, setLiveChatItems] = useState<ChatItem[]>([]);
  const [globalPins, setGlobalPins] = useState<GlobalPin[]>([]);
  const [mapTick, setMapTick] = useState(0);
  const mapBoxRef = useRef<{ w: number; s: number; e: number; n: number } | null>(null);
  const pinsTimerRef = useRef<number | null>(null);
  const [mapStatus, setMapStatus] = useState<{
    eligible: boolean;
    active?: boolean;
    expiresAt?: number;
    renewCost?: number;
  } | null>(null);
  const [agencies, setAgencies] = useState<AgencyPublic[]>([]);
  const [agencyFormMode, setAgencyFormMode] = useState<null | 'register' | 'edit'>(null);
  const [agencyViewId, setAgencyViewId] = useState<number | null>(null);
  const [agencyProfileId, setAgencyProfileId] = useState<number | null>(null);
  const [agencyProfileFallback, setAgencyProfileFallback] = useState<AgencyPublic | null>(null);
  const [agencyListOpen, setAgencyListOpen] = useState(false);
  const [providerInbox, setProviderInbox] = useState<InboxThread[]>([]);
  const [adminAgencies, setAdminAgencies] = useState<AgencyAdminItem[]>([]);
  const [adminAgencyAudit, setAdminAgencyAudit] = useState<AgencyAuditItem[]>([]);
  const [adminAgencyRevenue, setAdminAgencyRevenue] = useState(0);
  const [providerDash, setProviderDash] = useState<{
    earnings: number;
    jobs: number;
    balance: number;
    posted?: boolean;
    live: boolean;
    subscribed: boolean;
    blacklisted?: boolean;
    daysLeft: number;
    photoCount: number;
    rating: number;
    requests: PendingRequest[];
    pendingDepositCount: number;
  }>({
    earnings: 0,
    jobs: 0,
    balance: 0,
    posted: false,
    live: false,
    subscribed: false,
    blacklisted: false,
    daysLeft: 0,
    photoCount: 0,
    rating: 5.0,
    requests: [],
    pendingDepositCount: 0,
  });

  const [adminStatus, setAdminStatus] = useState<{ configured: boolean; unlocked: boolean }>({
    configured: false,
    unlocked: false,
  });
  const [adminSubTab, setAdminSubTab] = useState<'providers' | 'public' | 'banking'>('providers');
  const [adminProviderDeposits, setAdminProviderDeposits] = useState<PendingDeposit[]>([]);
  const [adminPublicDeposits, setAdminPublicDeposits] = useState<PendingDeposit[]>([]);
  const [adminPublicUsers, setAdminPublicUsers] = useState<AdminPublicUserItem[]>([]);
  const [adminWithdrawals, setAdminWithdrawals] = useState<WithdrawalItem[]>([]);
  const [adminProviders, setAdminProviders] = useState<AdminProviderItem[]>([]);
  const [adminStats, setAdminStats] = useState<AdminStats>({
    pending: 0,
    pendingProviders: 0,
    pendingPublic: 0,
    active: 0,
    expiring: 0,
    suspended: 0,
    blacklisted: 0,
  });
  const [adminBanking, setAdminBanking] = useState<BankingSummary>(() => ({
    activeYear: new Date().getFullYear(),
    todayTotal: 0,
    monthTotal: 0,
    yearTotal: 0,
    allTimeTotal: 0,
    providerDepositsTotal: 0,
    publicCoinDepositsTotal: 0,
    subscriptionsTotal: 0,
    monthlyBreakdown: [],
    recentEntries: [],
    archivedYears: [],
  }));
  const [adminPasscode, setAdminPasscode] = useState('');

  const [stage, setStage] = useState<PublicStage>('home');
  const [tab, setTab] = useState<Tab>('home');
  const [overlay, setOverlay] = useState<Overlay>(null);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [selectedCustomer, setSelectedCustomer] = useState<MapCustomer | null>(null);
  const [serviceIndex, setServiceIndex] = useState(0);
  const [mode, setMode] = useState<'outcall' | 'incall'>('outcall');
  const [pay, setPay] = useState<'Cash' | 'M-Pesa'>('Cash');
  const [query, setQuery] = useState('');
  const [msgs, setMsgs] = useState<[string, string][]>([]);
  const [msgDraft, setMsgDraft] = useState('');
  const [offerDraftMsg, setOfferDraftMsg] = useState('');
  const [offerSvcIdx, setOfferSvcIdx] = useState(0);
  const [rate, setRate] = useState(5);
  const [tip, setTip] = useState(0);
  const [activeOrderId, setActiveOrderId] = useState<string | null>(null);
  const [etaText, setEtaText] = useState('5 min');
  const [serveProgress, setServeProgress] = useState(0);
  const [liveMarker, setLiveMarker] = useState<LiveMarker | null>(null);
  const [routeCoords, setRouteCoords] = useState<[number, number][]>([]);
  const [routeVisible, setRouteVisible] = useState(false);
  const [nearbyUsers, setNearbyUsers] = useState<NearbySocketUser[]>([]);
  const [liveCoords, setLiveCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [geoError, setGeoError] = useState<string | null>(null);

  // Auth form state
  const [suRole, setSuRole] = useState<'public' | 'provider' | 'agency'>('public');
  const [suLogin, setSuLogin] = useState(false);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');

  // Age disclaimer gate before login
  const [ageVerified, setAgeVerified] = useState(false);
  const [under18Blocked, setUnder18Blocked] = useState(false);

  // Provider setup & edit form state
  const [editingProviderProfile, setEditingProviderProfile] = useState(false);
  const [pn, setPn] = useState('');
  const [providerAge, setProviderAge] = useState('');
  const [providerWeight, setProviderWeight] = useState('');
  const [providerTribeOrRace, setProviderTribeOrRace] = useState('');
  const [about, setAbout] = useState('');
  const [gender, setGender] = useState('Woman');
  const [sexualOrientation, setSexualOrientation] = useState('Straight');
  const [county, setCounty] = useState('Nairobi');
  const [city, setCity] = useState('Nairobi');
  const [servicesList, setServicesList] = useState<{ name: string; price: string }[]>([
    { name: '', price: '' },
  ]);
  const [pm, setPm] = useState<'Outcall' | 'Incall' | 'Both'>('Outcall');
  const [incallPrice, setIncallPrice] = useState('');
  const [outcallPrice, setOutcallPrice] = useState('');
  const [ph, setPh] = useState('');
  const [pc, setPc] = useState<'Clients call me' | 'Clients WhatsApp me'>('Clients call me');
  const [vipBadge, setVipBadge] = useState(false);
  const [bdsmBadge, setBdsmBadge] = useState(false);
  const [liveShowEnabled, setLiveShowEnabled] = useState(false);
  const [liveShowUrl, setLiveShowUrl] = useState('');
  const [setupPhotos, setSetupPhotos] = useState<{ dataUrl: string; caption: string }[]>([]);

  // Live avatar version sync across sessions
  const [avatarVersions, setAvatarVersions] = useState<Record<string, number | null>>({});

  // Provider live badge & estate quick-editor state
  const [editVipBadge, setEditVipBadge] = useState(false);
  const [editBdsmBadge, setEditBdsmBadge] = useState(false);
  const [editLiveShowEnabled, setEditLiveShowEnabled] = useState(false);
  const [editLiveShowUrl, setEditLiveShowUrl] = useState('');
  const [editCitiesText, setEditCitiesText] = useState('');

  // Deposit popup modal state (shared by Provider & Public Coin Wallet)
  const [depositModalOpen, setDepositModalOpen] = useState(false);
  const [mpesaCode, setMpesaCode] = useState('');
  const [depositAmount, setDepositAmount] = useState('250');

  // Provider cash withdrawal modal state
  const [withdrawModalOpen, setWithdrawModalOpen] = useState(false);
  const [withdrawAmount, setWithdrawAmount] = useState('250');
  const [withdrawPhone, setWithdrawPhone] = useState('');

  // Public coin reward, privacy phone/service/price drafts & Pin Modal state
  const [publicPhoneDraft, setPublicPhoneDraft] = useState('');
  const [publicWantedServiceDraft, setPublicWantedServiceDraft] = useState('');
  const [publicProposedPriceDraft, setPublicProposedPriceDraft] = useState('');
  const [publicSettingsOpen, setPublicSettingsOpen] = useState(true);
  const [pinModalProviderId, setPinModalProviderId] = useState<number | null>(null);
  const [pinModalFallbackProvider, setPinModalFallbackProvider] = useState<Provider | null>(null);
  const [pinModalCustomer, setPinModalCustomer] = useState<MapCustomer | null>(null);
  const [rewardCoins, setRewardCoins] = useState('50');
  const [rewardMessage, setRewardMessage] = useState('');
  const [liveShowMinutes, setLiveShowMinutes] = useState(1);
  const [showClockNow, setShowClockNow] = useState(() => Date.now());
  const [marketingDraft, setMarketingDraft] = useState('');
  const [chatModalCustomer, setChatModalCustomer] = useState<MapCustomer | null>(null);
  const [chatModalProvider, setChatModalProvider] = useState<Provider | null>(null);
  const [modalChatMsgs, setModalChatMsgs] = useState<[string, string][]>([]);
  const [modalChatDraft, setModalChatDraft] = useState('');
  const [directEmojiTarget, setDirectEmojiTarget] = useState<null | 'overlay' | 'modal'>(null);

  const [toastMsg, setToastMsg] = useState('');
  const [toastOn, setToastOn] = useState(false);

  const toastTimerRef = useRef<number | null>(null);
  const rafRef = useRef<number>(0);
  const searchTimerRef = useRef<number | null>(null);
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const msgInputRef = useRef<HTMLInputElement | null>(null);
  const directEmojiBtnRef = useRef<HTMLButtonElement | null>(null);
  const modalChatListRef = useRef<HTMLDivElement | null>(null);
  const modalChatInputRef = useRef<HTMLInputElement | null>(null);
  const modalEmojiBtnRef = useRef<HTMLButtonElement | null>(null);
  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const setupPhotoInputRef = useRef<HTMLInputElement | null>(null);
  const socketRef = useRef<Socket | null>(null);
  const stageRef = useRef<PublicStage>(stage);
  const userRef = useRef<UserSession | null>(user);
  const providersRef = useRef<Provider[]>(providers);
  const selectedIndexRef = useRef<number>(selectedIndex);
  const selectedCustomerRef = useRef<MapCustomer | null>(selectedCustomer);
  const chatModalCustomerRef = useRef<MapCustomer | null>(chatModalCustomer);
  const chatModalProviderRef = useRef<Provider | null>(chatModalProvider);
  const myProviderIdRef = useRef<number | null>(null);
  const tokenRef = useRef<string | null>(token);
  const optimisticChatSeqRef = useRef(0);

  useEffect(() => {
    stageRef.current = stage;
  }, [stage]);

  useEffect(() => {
    userRef.current = user;
  }, [user]);

  useEffect(() => {
    providersRef.current = providers;
  }, [providers]);

  useEffect(() => {
    selectedIndexRef.current = selectedIndex;
  }, [selectedIndex]);

  useEffect(() => {
    selectedCustomerRef.current = selectedCustomer;
  }, [selectedCustomer]);

  useEffect(() => {
    chatModalCustomerRef.current = chatModalCustomer;
  }, [chatModalCustomer]);

  useEffect(() => {
    chatModalProviderRef.current = chatModalProvider;
  }, [chatModalProvider]);

  useEffect(() => {
    myProviderIdRef.current = myProviderProfile?.id ?? null;
  }, [myProviderProfile]);

  useEffect(() => {
    tokenRef.current = token;
    if (socketRef.current && socketRef.current.connected && token) {
      socketRef.current.emit('auth', { token });
    }
  }, [token]);

  const toast = useCallback((t: string) => {
    setToastMsg(t);
    setToastOn(true);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToastOn(false), 2200);
  }, []);

  const apiFetch = useCallback(
    async <T,>(url: string, options: RequestInit = {}, overrideToken?: string): Promise<T> => {
      const activeTok = overrideToken ?? tokenRef.current;
      const headers = new Headers(options.headers);
      if (!headers.has('Content-Type') && options.body) {
        headers.set('Content-Type', 'application/json');
      }
      if (activeTok) {
        headers.set('Authorization', `Bearer ${activeTok}`);
      }
      const res = await fetch(url, { ...options, headers });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error((data as { error?: string }).error || 'Request failed');
      }
      return data as T;
    },
    []
  );

  const refreshBootstrap = useCallback(
    async (overrideToken?: string) => {
      try {
        const data = await apiFetch<{
          providers: Provider[];
          alerts: AlertItem[];
          user: UserSession | null;
          followedIds?: number[];
          likedIds?: number[];
          starredAccountIds?: string[];
          activity?: ActivityItem[];
          incomingOffers?: OfferItem[];
          recentChats?: RecentChatItem[];
          providerInbox?: InboxThread[];
          agencies?: AgencyPublic[];
          nearbyCustomers?: MapCustomer[];
          notifications?: ProviderNotification[];
          myDeposits?: MyDepositItem[];
          myWithdrawals?: WithdrawalItem[];
          myCoinTransfers?: CoinTransferItem[];
          myProviderProfile?: Provider | null;
          providerDashboard?: typeof providerDash;
        }>('/api/bootstrap', {}, overrideToken);

        setProviders(data.providers);
        setAgencies(data.agencies || []);
        setAlerts(data.alerts);
        if (data.user) {
          setUser(data.user);
          if (typeof data.user.phone === 'string') {
            setPublicPhoneDraft((prev) => prev || data.user!.phone || '');
          }
          if (typeof data.user.wantedService === 'string') {
            setPublicWantedServiceDraft((prev) => prev || data.user!.wantedService || '');
          }
          if (typeof data.user.proposedPrice === 'number' && data.user.proposedPrice > 0) {
            setPublicProposedPriceDraft((prev) => prev || String(data.user!.proposedPrice));
          }
          setFollowedIds(data.followedIds || []);
          setLikedIds(data.likedIds || []);
          setStarredAccountIds(data.starredAccountIds || []);
          setActivity(data.activity || []);
          setIncomingOffers(data.incomingOffers || []);
          setRecentChats(data.recentChats || []);
          setProviderInbox(data.providerInbox || []);
          setNearbyCustomers(data.nearbyCustomers || []);
          setNotifications(data.notifications || []);
          setMyDeposits(data.myDeposits || []);
          setMyWithdrawals(data.myWithdrawals || []);
          setMyCoinTransfers(data.myCoinTransfers || []);
          setMyProviderProfile(data.myProviderProfile ?? null);
          if (data.myProviderProfile) {
            setEditVipBadge(Boolean(data.myProviderProfile.vipBadge));
            setEditBdsmBadge(Boolean(data.myProviderProfile.bdsmBadge));
            setEditLiveShowEnabled(Boolean(data.myProviderProfile.liveShowEnabled));
            setEditLiveShowUrl(data.myProviderProfile.liveShowUrl || '');
            setEditCitiesText(
              data.myProviderProfile.citiesEstates?.join(', ') || data.myProviderProfile.city || ''
            );
          }
          if (data.providerDashboard) {
            setProviderDash(data.providerDashboard);
          }
          setPn((prev) => prev || data.user!.name);
        }
      } catch (err) {
        console.error(err);
      }
    },
    [apiFetch]
  );

  const fetchAdminDashboard = useCallback(
    async (overrideToken?: string) => {
      try {
        const data = await apiFetch<{
          pendingDeposits: PendingDeposit[];
          pendingProviderDeposits?: PendingDeposit[];
          pendingPublicDeposits?: PendingDeposit[];
          pendingWithdrawals: WithdrawalItem[];
          publicUsers?: AdminPublicUserItem[];
          providers: AdminProviderItem[];
          stats: AdminStats;
          banking?: BankingSummary;
          agencies?: AgencyAdminItem[];
          agencyAudit?: AgencyAuditItem[];
          agencyRevenue?: number;
        }>('/api/admin/dashboard', {}, overrideToken);
        setAdminAgencies(data.agencies || []);
        setAdminAgencyAudit(data.agencyAudit || []);
        setAdminAgencyRevenue(data.agencyRevenue || 0);
        const provDeps =
          data.pendingProviderDeposits ||
          (data.pendingDeposits || []).filter((d) => d.depositType !== 'public_coins');
        const pubDeps =
          data.pendingPublicDeposits ||
          (data.pendingDeposits || []).filter((d) => d.depositType === 'public_coins');
        setAdminProviderDeposits(provDeps);
        setAdminPublicDeposits(pubDeps);
        setAdminPublicUsers(data.publicUsers || []);
        setAdminWithdrawals(data.pendingWithdrawals || []);
        setAdminProviders(data.providers || []);
        setAdminStats(data.stats);
        if (data.banking) {
          setAdminBanking(data.banking);
        }
      } catch {
        // Not unlocked yet
      }
    },
    [apiFetch]
  );

  useEffect(() => {
    refreshBootstrap();
  }, [refreshBootstrap]);

  useEffect(() => {
    const socket = io();
    socketRef.current = socket;

    socket.on('connect', () => {
      if (tokenRef.current) {
        socket.emit('auth', { token: tokenRef.current });
        apiFetch<{ items: ChatItem[] }>('/api/livechat')
          .then((r) => {
            if (Array.isArray(r.items)) {
              setLiveChatItems((prev) => mergeLiveChatList(prev, r.items));
            }
          })
          .catch(() => undefined);
      }
    });

    socket.on('nearby', (list: NearbySocketUser[]) => {
      setNearbyUsers(Array.isArray(list) ? list : []);
    });

    socket.on('event', (msg: { type: string; data: unknown }) => {
      try {
        if (msg.type === 'livechat:item') {
          const item = msg.data as ChatItem;
          setLiveChatItems((prev) => mergeLiveChatItem(prev, item));
          return;
        }
        if (msg.type === 'livechat:update' || msg.type === 'livechat:updated') {
          const item = msg.data as ChatItem;
          setLiveChatItems((prev) => mergeLiveChatItem(prev, item));
          return;
        }
        if (msg.type === 'livechat:delete' || msg.type === 'livechat:deleted') {
          const payload = msg.data as { id?: number };
          if (typeof payload?.id === 'number') {
            setLiveChatItems((prev) => prev.filter((x) => x.id !== payload.id));
          }
          return;
        }
        if (msg.type === 'map:changed') {
          setMapTick((t) => t + 1);
          return;
        }
        if (msg.type === 'avatar:changed') {
          const payload = msg.data as { userId?: string; avatarVersion?: number | null };
          if (payload?.userId) {
            const uid = payload.userId;
            const ver = payload.avatarVersion ?? null;
            const nextUrl = ver ? `/api/avatars/${uid}?v=${ver}` : null;
            setAvatarVersions((prev) => ({ ...prev, [uid]: ver }));
            setUser((prev) => (prev && prev.id === uid ? { ...prev, avatarUrl: nextUrl } : prev));
            setProviders((prev) =>
              prev.map((p) => (p.userId === uid ? { ...p, avatarUrl: nextUrl } : p))
            );
            setMyProviderProfile((prev) =>
              prev && prev.userId === uid ? { ...prev, avatarUrl: nextUrl } : prev
            );
            setPinModalFallbackProvider((prev) =>
              prev && prev.userId === uid ? { ...prev, avatarUrl: nextUrl } : prev
            );
            setNearbyCustomers((prev) =>
              prev.map((c) => (c.id === uid || c.userId === uid ? { ...c, avatarUrl: nextUrl } : c))
            );
            setPinModalCustomer((prev) =>
              prev && (prev.id === uid || prev.userId === uid) ? { ...prev, avatarUrl: nextUrl } : prev
            );
            setGlobalPins((prev) =>
              prev.map((gp) => (gp.userId === uid ? { ...gp, avatarUrl: nextUrl } : gp))
            );
            setNearbyUsers((prev) =>
              prev.map((nu) => (nu.userId === uid ? { ...nu, avatarUrl: nextUrl } : nu))
            );
            setAgencies((prev) =>
              prev.map((ag) => (ag.userId === uid ? { ...ag, avatarUrl: nextUrl } : ag))
            );
            setAgencyProfileFallback((prev) =>
              prev && prev.userId === uid ? { ...prev, avatarUrl: nextUrl } : prev
            );
          }
          return;
        }
        if (msg.type === 'star:updated') {
          const payload = msg.data as { toAccountId: string; starCount: number };
          const { toAccountId, starCount } = payload;
          if (toAccountId.startsWith('p:')) {
            const pid = Number(toAccountId.slice(2));
            setProviders((prev) => prev.map((p) => (p.id === pid ? { ...p, starCount } : p)));
            setAgencies((prev) => prev.map((a) => (a.id === pid ? { ...a, starCount } : a)));
            setGlobalPins((prev) =>
              prev.map((gp) => (gp.kind === 'provider' && Number(gp.id) === pid ? { ...gp, starCount } : gp))
            );
            setNearbyUsers((prev) =>
              prev.map((nu) => (nu.providerId === pid ? { ...nu, starCount } : nu))
            );
            setMyProviderProfile((prev) => (prev && prev.id === pid ? { ...prev, starCount } : prev));
            setPinModalFallbackProvider((prev) => (prev && prev.id === pid ? { ...prev, starCount } : prev));
          } else if (toAccountId.startsWith('u:')) {
            const uid = toAccountId.slice(2);
            setNearbyCustomers((prev) => prev.map((c) => (c.id === uid ? { ...c, starCount } : c)));
            setGlobalPins((prev) =>
              prev.map((gp) => (gp.kind === 'public' && String(gp.id) === uid ? { ...gp, starCount } : gp))
            );
            setNearbyUsers((prev) =>
              prev.map((nu) => (nu.userId === uid ? { ...nu, starCount } : nu))
            );
            setPinModalCustomer((prev) => (prev && prev.id === uid ? { ...prev, starCount } : prev));
          }
          setUser((prev) => (prev && prev.accountKey === toAccountId ? { ...prev, starCount } : prev));
          return;
        }
        if (msg.type === 'provider:moved') {
          const moved = msg.data as {
            providerId: number;
            lat: number;
            lng: number;
            live?: boolean;
            posted?: boolean;
          };
          if (userRef.current?.role === 'public' && userRef.current?.locationOn) {
            const uLat = userRef.current.lat ?? NAIROBI_CENTER.lat;
            const uLng = userRef.current.lng ?? NAIROBI_CENTER.lng;
            const distM = Math.round(calcHaversineMeters(uLat, uLng, moved.lat, moved.lng));
            const existing = providersRef.current.find((p) => p.id === moved.providerId);
            if (existing) {
              if (distM <= 100 || !existing.userId) {
                setProviders((prev) =>
                  prev.map((p) =>
                    p.id === moved.providerId
                      ? { ...p, lat: moved.lat, lng: moved.lng, d: distM }
                      : p
                  )
                );
              } else {
                refreshBootstrap();
              }
            } else if (distM <= 100) {
              refreshBootstrap();
            }
          }
        }
        if (
          msg.type === 'providers:changed' ||
          msg.type === 'provider:updated' ||
          msg.type === 'order:created' ||
          msg.type === 'order:updated' ||
          msg.type === 'deposit:created' ||
          msg.type === 'deposit:resolved' ||
          msg.type === 'withdrawal:created' ||
          msg.type === 'withdrawal:completed' ||
          msg.type === 'wallet:updated' ||
          msg.type === 'banking:updated' ||
          msg.type === 'presence:updated' ||
          msg.type === 'offer:created' ||
          msg.type === 'notification:new' ||
          msg.type === 'alert:new'
        ) {
          refreshBootstrap();
          if (userRef.current?.adminUnlocked) {
            fetchAdminDashboard();
          }
          if (msg.type === 'notification:new') {
            const note = msg.data as { title?: string };
            if (note.title) toast(note.title);
          }
          if (msg.type === 'alert:new' && userRef.current?.role === 'public') {
            const alertNote = msg.data as { title?: string };
            if (alertNote.title) toast(alertNote.title);
          }
        }
        if (msg.type === 'chat:message') {
          const payload = msg.data as {
            userId: string;
            providerId: number;
            providerName?: string;
            senderName?: string;
            message: [string, string];
          };
          const currentProv = providersRef.current[selectedIndexRef.current];
          if (
            userRef.current &&
            userRef.current.role === 'public' &&
            payload.userId === userRef.current.id &&
            currentProv &&
            payload.providerId === currentProv.id
          ) {
            setMsgs((prev) => {
              const last = prev[prev.length - 1];
              if (last && last[0] === payload.message[0] && last[1] === payload.message[1]) {
                return prev;
              }
              return [...prev, payload.message];
            });
          }
          if (
            userRef.current &&
            payload.userId === userRef.current.id &&
            chatModalProviderRef.current &&
            payload.providerId === chatModalProviderRef.current.id
          ) {
            setModalChatMsgs((prev) => {
              const last = prev[prev.length - 1];
              if (last && last[0] === payload.message[0] && last[1] === payload.message[1]) {
                return prev;
              }
              return [...prev, payload.message];
            });
          } else if (
            userRef.current &&
            payload.userId === userRef.current.id &&
            payload.message?.[0] === 'p'
          ) {
            toast(`${payload.providerName || 'Provider'}: ${payload.message[1]}`);
            refreshBootstrap();
          }
          if (
            userRef.current &&
            userRef.current.role === 'provider' &&
            payload.userId !== userRef.current.id &&
            payload.providerId === myProviderIdRef.current &&
            selectedCustomerRef.current &&
            payload.userId === selectedCustomerRef.current.id
          ) {
            setMsgs((prev) => {
              const last = prev[prev.length - 1];
              if (last && last[0] === payload.message[0] && last[1] === payload.message[1]) {
                return prev;
              }
              return [...prev, payload.message];
            });
          }
          if (
            userRef.current &&
            userRef.current.role === 'provider' &&
            payload.userId !== userRef.current.id &&
            payload.providerId === myProviderIdRef.current &&
            chatModalCustomerRef.current &&
            payload.userId === chatModalCustomerRef.current.id
          ) {
            setModalChatMsgs((prev) => {
              const last = prev[prev.length - 1];
              if (last && last[0] === payload.message[0] && last[1] === payload.message[1]) {
                return prev;
              }
              return [...prev, payload.message];
            });
          } else if (
            userRef.current &&
            userRef.current.role === 'provider' &&
            payload.userId !== userRef.current.id &&
            payload.providerId === myProviderIdRef.current &&
            payload.message?.[0] === 'u'
          ) {
            toast(`New message from ${payload.senderName || 'user'}: ${payload.message[1]}`);
            refreshBootstrap();
          }
        }
      } catch {
        // ignore
      }
    });

    return () => {
      socket.disconnect();
      socketRef.current = null;
    };
  }, [refreshBootstrap, fetchAdminDashboard, toast]);

  // Live geolocation watcher: emits "loc" with { lat, lng } on every position update
  useEffect(() => {
    if (!user?.locationOn) {
      setNearbyUsers([]);
      setLiveCoords(null);
      return;
    }

    if (!('geolocation' in navigator)) {
      setGeoError('Location is unavailable in this browser. Turn on location to see nearby users.');
      return;
    }

    const watchId = navigator.geolocation.watchPosition(
      (pos) => {
        const lat = pos.coords.latitude;
        const lng = pos.coords.longitude;
        setGeoError(null);
        setLiveCoords({ lat, lng });
        socketRef.current?.emit('loc', { lat, lng });
      },
      (err) => {
        if (err.code === err.PERMISSION_DENIED) {
          setGeoError(
            'Location is switched off or denied. Please turn on location in your browser settings to see nearby users.'
          );
        } else {
          setGeoError(
            'Waiting for GPS signal. Make sure device location is turned on to see nearby users.'
          );
        }
      },
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 10000 }
    );

    return () => {
      navigator.geolocation.clearWatch(watchId);
    };
  }, [user?.locationOn]);

  const activeRole: Role = user ? user.role : 'public';
  const currentProvider = providers[selectedIndex] || providers[0];
  const pinModalProvider = useMemo(
    () =>
      pinModalProviderId !== null
        ? providers.find((p) => p.id === pinModalProviderId) ||
          (myProviderProfile && myProviderProfile.id === pinModalProviderId ? myProviderProfile : null) ||
          pinModalFallbackProvider
        : pinModalFallbackProvider,
    [providers, pinModalProviderId, myProviderProfile, pinModalFallbackProvider]
  );

  const activeAgencyView = useMemo(() => {
    const raw =
      agencyViewId !== null
        ? agencies.find((a) => a.id === agencyViewId) ||
          (agencyProfileFallback?.id === agencyViewId ? agencyProfileFallback : null)
        : null;
    return raw
      ? { ...raw, avatarUrl: resolveAvatarUrl(raw.avatarUrl, raw.userId, avatarVersions) }
      : null;
  }, [agencies, agencyViewId, agencyProfileFallback, avatarVersions]);

  const activeAgencyProfile = useMemo(() => {
    const raw =
      agencyProfileId !== null
        ? agencies.find((a) => a.id === agencyProfileId) ||
          (agencyProfileFallback?.id === agencyProfileId ? agencyProfileFallback : null)
        : null;
    return raw
      ? { ...raw, avatarUrl: resolveAvatarUrl(raw.avatarUrl, raw.userId, avatarVersions) }
      : null;
  }, [agencies, agencyProfileId, agencyProfileFallback, avatarVersions]);

  // When a service provider's subscription is expired, force tab to Wallet or Notifications
  const providerExpired =
    activeRole === 'provider' && Boolean(myProviderProfile) && !providerDash.subscribed;
  const subCost = myProviderProfile?.subCost ?? 250;
  const isAgencyOwner = activeRole === 'provider' && myProviderProfile?.kind === 'agency';

  useEffect(() => {
    if (providerExpired && tab !== 'wal' && tab !== 'notif') {
      setTab('wal');
      setOverlay(null);
    }
  }, [providerExpired, tab]);

  useEffect(() => {
    if (overlay !== 'live_show') return;
    setShowClockNow(Date.now());
    const id = window.setInterval(() => setShowClockNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [overlay]);

  const filteredProviders = useMemo(() => {
    const q = query.trim().toLowerCase();
    return providers.filter(
      (p) =>
        !q ||
        p.n.toLowerCase().includes(q) ||
        p.t.toLowerCase().includes(q) ||
        p.city.toLowerCase().includes(q) ||
        (p.citiesEstates || []).some((ce) => ce.toLowerCase().includes(q))
    );
  }, [providers, query]);

  const filteredAgencies = useMemo(() => {
    const q = query.trim().toLowerCase();
    return agencies.filter(
      (a) =>
        !q ||
        a.name.toLowerCase().includes(q) ||
        a.description.toLowerCase().includes(q) ||
        a.city.toLowerCase().includes(q) ||
        a.address.toLowerCase().includes(q) ||
        a.state.toLowerCase().includes(q) ||
        a.country.toLowerCase().includes(q) ||
        'agency'.includes(q)
    );
  }, [agencies, query]);

  const publicAlerts = useMemo(
    () =>
      alerts.filter(
        (a) => a.is_global || (followedIds.length > 0 && followedIds.includes(a.provider_id))
      ),
    [alerts, followedIds]
  );

  const unreadNotifCount = useMemo(
    () => notifications.filter((n) => !n.is_read).length,
    [notifications]
  );

  const userLat = liveCoords?.lat ?? user?.lat ?? NAIROBI_CENTER.lat;
  const userLng = liveCoords?.lng ?? user?.lng ?? NAIROBI_CENTER.lng;

  const etaMin = currentProvider ? Math.max(1, Math.round(currentProvider.d / 10)) : 5;
  const baseServicePrice = currentProvider
    ? (currentProvider.sv[serviceIndex] || currentProvider.sv[0])?.[1] ?? 500
    : 500;
  const selectedPrice = currentProvider
    ? mode === 'incall'
      ? currentProvider.incallPrice ?? baseServicePrice
      : currentProvider.outcallPrice ?? baseServicePrice
    : 500;
  const selectedServiceName = currentProvider
    ? (currentProvider.sv[serviceIndex] || currentProvider.sv[0])?.[0] ?? 'Service'
    : 'Service';

  const resetOrderFlow = useCallback(() => {
    cancelAnimationFrame(rafRef.current);
    if (searchTimerRef.current) window.clearTimeout(searchTimerRef.current);
    setStage('home');
    setOverlay(null);
    setPinModalProviderId(null);
    setPinModalFallbackProvider(null);
    setPinModalCustomer(null);
    setAgencyViewId(null);
    setAgencyProfileId(null);
    setChatModalCustomer(null);
    setChatModalProvider(null);
    setModalChatMsgs([]);
    setModalChatDraft('');
    setMsgs([]);
    setRouteVisible(false);
    setRouteCoords([]);
    setLiveMarker(null);
    setActiveOrderId(null);
    setServeProgress(0);
  }, []);

  const animateProgress = useCallback((ms: number, onTick: (t: number) => void, onDone: () => void) => {
    const t0 = performance.now();
    const frame = (now: number) => {
      const t = Math.min(1, (now - t0) / ms);
      onTick(t);
      if (t < 1) {
        rafRef.current = requestAnimationFrame(frame);
      } else {
        onDone();
      }
    };
    rafRef.current = requestAnimationFrame(frame);
  }, []);

  const beginArrivalPhase = useCallback(
    async (
      orderId: string,
      provider: Provider,
      chosenMode: 'outcall' | 'incall',
      svcName: string,
      tok: string
    ) => {
      const uLat = liveCoords?.lat ?? userRef.current?.lat ?? NAIROBI_CENTER.lat;
      const uLng = liveCoords?.lng ?? userRef.current?.lng ?? NAIROBI_CENTER.lng;
      const isOutcall = chosenMode === 'outcall';
      const fromPt = isOutcall ? { lat: provider.lat, lng: provider.lng } : { lat: uLat, lng: uLng };
      const toPt = isOutcall ? { lat: uLat, lng: uLng } : { lat: provider.lat, lng: provider.lng };

      const coords: [number, number][] = [
        [fromPt.lng, fromPt.lat],
        [toPt.lng, toPt.lat],
      ];

      if (stageRef.current !== 'search') return;

      setRouteCoords(coords);
      setRouteVisible(true);
      setStage('arrive');
      setMsgs([
        [
          'p',
          `Hey, saw you pop up nearby. Free for ${isOutcall ? 'Outcall' : 'Incall'} ${svcName.toLowerCase()}?`,
        ],
      ]);

      const totalEta = Math.max(1, Math.round(provider.d / 10));
      setEtaText(`${totalEta} min`);

      apiFetch(
        `/api/orders/${orderId}/advance`,
        { method: 'POST', body: JSON.stringify({ status: 'arriving' }) },
        tok
      ).catch(() => {});

      // Precompute cumulative segment distances for smooth MapLibre polyline animation
      const segLengths: number[] = [];
      let totalLen = 0;
      for (let i = 0; i < coords.length - 1; i++) {
        const len = Math.hypot(coords[i + 1][0] - coords[i][0], coords[i + 1][1] - coords[i][1]);
        segLengths.push(len);
        totalLen += len;
      }

      animateProgress(
        7000,
        (t) => {
          if (totalLen > 0) {
            const target = totalLen * t;
            let acc = 0;
            for (let i = 0; i < segLengths.length; i++) {
              const sLen = segLengths[i];
              if (acc + sLen >= target || i === segLengths.length - 1) {
                const frac = sLen > 0 ? Math.min(1, Math.max(0, (target - acc) / sLen)) : 0;
                const lng = coords[i][0] + (coords[i + 1][0] - coords[i][0]) * frac;
                const lat = coords[i][1] + (coords[i + 1][1] - coords[i][1]) * frac;
                const dLng = coords[i + 1][0] - coords[i][0];
                const dLat = coords[i + 1][1] - coords[i][1];
                const angleDeg = (Math.atan2(-dLat, dLng) * 180) / Math.PI;
                setLiveMarker(isOutcall ? { lat, lng, label: provider.i, angleDeg } : { lat, lng, angleDeg });
                break;
              }
              acc += sLen;
            }
          }
          setEtaText(`${Math.max(0, Math.ceil(totalEta * (1 - t)))} min`);
        },
        () => {
          setStage('serve');
          setRouteVisible(false);
          setLiveMarker(
            isOutcall
              ? { lat: uLat + 0.00009, lng: uLng + 0.00009, label: provider.i, angleDeg: -35 }
              : null
          );
          apiFetch(
            `/api/orders/${orderId}/advance`,
            { method: 'POST', body: JSON.stringify({ status: 'serving' }) },
            tok
          ).catch(() => {});

          animateProgress(
            8000,
            (t) => {
              setServeProgress(t * 100);
            },
            () => {
              setStage('done');
              setRate(5);
              setTip(0);
            }
          );
        }
      );
    },
    [animateProgress, apiFetch, liveCoords]
  );

  const handleAuthSubmit = async () => {
    if (!ageVerified) {
      toast('Confirm that you are 18 years or older to proceed');
      return;
    }
    const cleanUser = username.trim();
    if (!cleanUser || !password) {
      toast('Enter a username and password');
      return;
    }
    try {
      const endpoint = suLogin ? '/api/auth/login' : '/api/auth/register';
      const data = await apiFetch<{ token: string; user: UserSession }>(endpoint, {
        method: 'POST',
        body: JSON.stringify({ username: cleanUser, password, role: suRole }),
      });
      setToken(data.token);
      setUser(data.user);
      setPn(data.user.name);
      setTab('home');
      setEditingProviderProfile(false);
      setPublicSettingsOpen(true);
      setPinModalProviderId(null);
      setPinModalFallbackProvider(null);
      setPinModalCustomer(null);
      setPassword('');
      await refreshBootstrap(data.token);
      if (!suLogin && suRole === 'agency') {
        setAgencyFormMode('register');
      }
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Authentication failed');
    }
  };

  const handleLogout = async () => {
    try {
      if (token) {
        await apiFetch('/api/auth/logout', { method: 'POST' });
      }
    } catch {
      // ignore
    }
    resetOrderFlow();
    setToken(null);
    setUser(null);
    setMyProviderProfile(null);
    setSelectedCustomer(null);
    setEditingProviderProfile(false);
    setProviderWeight('');
    setServicesList([{ name: '', price: '' }]);
    setPublicSettingsOpen(true);
    setAgeVerified(false);
    setUnder18Blocked(false);
    setAdminStatus({ configured: false, unlocked: false });
    setTab('home');
    setUsername('');
    setPassword('');
    setPublicPhoneDraft('');
    setPublicWantedServiceDraft('');
    setPublicProposedPriceDraft('');
    toast('Logged out');
  };

  const openEditProviderProfile = () => {
    if (!myProviderProfile) return;
    setPn(myProviderProfile.n || '');
    setProviderAge(myProviderProfile.age ? String(myProviderProfile.age) : '');
    setProviderWeight(
      typeof myProviderProfile.weightKg === 'number' && myProviderProfile.weightKg > 0
        ? String(myProviderProfile.weightKg)
        : ''
    );
    setProviderTribeOrRace(myProviderProfile.tribeOrRace || '');
    setAbout(myProviderProfile.about || myProviderProfile.bio || '');
    setGender(myProviderProfile.gender || 'Woman');
    setSexualOrientation(myProviderProfile.sexualOrientation || 'Straight');
    setCounty(myProviderProfile.county || 'Nairobi');
    setCity(
      myProviderProfile.citiesEstates?.length
        ? myProviderProfile.citiesEstates.join(', ')
        : myProviderProfile.city || ''
    );
    setServicesList(
      myProviderProfile.sv && myProviderProfile.sv.length > 0
        ? myProviderProfile.sv.map(([n, p]) => ({ name: n, price: String(p) }))
        : [{ name: '', price: '' }]
    );
    setPm(
      myProviderProfile.serviceMode === 'Incall'
        ? 'Incall'
        : myProviderProfile.serviceMode === 'Both'
          ? 'Both'
          : 'Outcall'
    );
    setIncallPrice(myProviderProfile.incallPrice ? String(myProviderProfile.incallPrice) : '');
    setOutcallPrice(myProviderProfile.outcallPrice ? String(myProviderProfile.outcallPrice) : '');
    setPh(myProviderProfile.ph || '');
    setPc(
      myProviderProfile.contactPref === 'Clients WhatsApp me'
        ? 'Clients WhatsApp me'
        : 'Clients call me'
    );
    setVipBadge(Boolean(myProviderProfile.vipBadge));
    setBdsmBadge(Boolean(myProviderProfile.bdsmBadge));
    setLiveShowEnabled(Boolean(myProviderProfile.liveShowEnabled));
    setLiveShowUrl(myProviderProfile.liveShowUrl || '');
    setSetupPhotos([]);
    setEditingProviderProfile(true);
  };

  const handleAvatarSaved = useCallback(
    async (res: { avatarVersion: number; avatarUrl: string }) => {
      if (user) {
        setAvatarVersions((prev) => ({ ...prev, [user.id]: res.avatarVersion }));
        setUser((prev) => (prev ? { ...prev, avatarUrl: res.avatarUrl } : prev));
      }
      await refreshBootstrap();
    },
    [user, refreshBootstrap]
  );

  const handleAvatarDeleted = useCallback(async () => {
    if (user) {
      setAvatarVersions((prev) => ({ ...prev, [user.id]: null }));
      setUser((prev) => (prev ? { ...prev, avatarUrl: null } : prev));
    }
    await refreshBootstrap();
  }, [user, refreshBootstrap]);

  const renderProfilePhotoSection = () => {
    if (!user) return null;
    const savedAvatar = resolveAvatarUrl(user.avatarUrl, user.id, avatarVersions);
    const myInitials =
      user.name
        .split(/\s+/)
        .filter(Boolean)
        .slice(0, 2)
        .map((w) => w[0]?.toUpperCase() || '')
        .join('') || 'U';
    return (
      <ProfilePhotoSection
        isGuest={user.isGuest}
        avatarUrl={savedAvatar}
        initials={myInitials}
        apiFetch={apiFetch}
        toast={toast}
        onSaved={handleAvatarSaved}
        onDeleted={handleAvatarDeleted}
      />
    );
  };

  const handleToggleLocation = async (enable: boolean) => {
    if (!user) return;
    const sendLoc = async (lat?: number, lng?: number) => {
      try {
        await apiFetch('/api/location', {
          method: 'POST',
          body: JSON.stringify({ enabled: enable, lat, lng }),
        });
        if (enable && typeof lat === 'number' && typeof lng === 'number') {
          setLiveCoords({ lat, lng });
          socketRef.current?.emit('loc', { lat, lng });
        } else if (!enable) {
          setGeoError(null);
          setLiveCoords(null);
          setNearbyUsers([]);
        }
        await refreshBootstrap();
        toast(enable ? 'Mobile location is on' : 'Mobile location turned off');
      } catch (err) {
        toast(err instanceof Error ? err.message : 'Could not update location');
      }
    };

    if (!enable) {
      await sendLoc();
      return;
    }

    if (!('geolocation' in navigator)) {
      setGeoError('Location is unavailable in this browser. Please enable device location.');
      await sendLoc();
      return;
    }

    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setGeoError(null);
        sendLoc(pos.coords.latitude, pos.coords.longitude);
      },
      (err) => {
        if (err.code === err.PERMISSION_DENIED) {
          setGeoError(
            'Location is switched off or denied. Please turn on location in your browser settings.'
          );
          toast('Turn on location in your browser settings');
        } else {
          setGeoError('GPS signal unavailable — using your last known area.');
          sendLoc();
        }
      },
      { enableHighAccuracy: true, timeout: 6000 }
    );
  };

  const handleToggleInvisible = async (nextInv: boolean) => {
    if (!user) return;
    try {
      socketRef.current?.emit('invisible', { invisible: nextInv });
      await apiFetch('/api/location', {
        method: 'POST',
        body: JSON.stringify({ invisible: nextInv }),
      });
      await refreshBootstrap();
      toast(nextInv ? 'Invisible mode on — location hidden' : 'Invisible mode off');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not update visibility');
    }
  };

  const handleCycleRole = async () => {
    if (!user && !ageVerified) {
      toast('Please confirm you are 18 years or older first');
      return;
    }
    try {
      if (!user || !token) {
        const guest = await apiFetch<{ token: string; user: UserSession }>('/api/auth/guest', {
          method: 'POST',
          body: JSON.stringify({ role: 'provider' }),
        });
        setToken(guest.token);
        setUser(guest.user);
        setPn(guest.user.name);
        resetOrderFlow();
        setTab('home');
        await refreshBootstrap(guest.token);
        toast(`Now viewing as ${ROLE_LABELS[guest.user.role]}`);
        return;
      }

      const nextRole: Role = user.role === 'public' ? 'provider' : 'public';
      const res = await apiFetch<{ token: string; user: UserSession }>('/api/auth/role', {
        method: 'POST',
        body: JSON.stringify({ role: nextRole }),
      });
      setToken(res.token);
      setUser(res.user);
      setEditingProviderProfile(false);
      resetOrderFlow();
      setTab('home');
      await refreshBootstrap(res.token);
      toast(`Now viewing as ${ROLE_LABELS[nextRole]}`);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not switch role');
    }
  };

  const handleOpenAdminHeader = async () => {
    if (!user && !ageVerified) {
      toast('Please confirm you are 18 years or older first');
      return;
    }
    try {
      let activeTok = token;
      let baseUser = user;
      if (!baseUser || !activeTok) {
        const guest = await apiFetch<{ token: string; user: UserSession }>('/api/auth/guest', {
          method: 'POST',
          body: JSON.stringify({ role: 'public' }),
        });
        setToken(guest.token);
        setUser(guest.user);
        activeTok = guest.token;
        baseUser = guest.user;
      }

      if (baseUser.role === 'admin') {
        const res = await apiFetch<{ token: string; user: UserSession }>(
          '/api/auth/role',
          { method: 'POST', body: JSON.stringify({ role: 'public' }) },
          activeTok
        );
        setToken(res.token);
        setUser(res.user);
        resetOrderFlow();
        setTab('home');
        await refreshBootstrap(res.token);
        toast('Returned to Public view');
        return;
      }

      const status = await apiFetch<{ configured: boolean; unlocked: boolean }>(
        '/api/admin/status',
        {},
        activeTok
      );
      setAdminStatus({ configured: status.configured, unlocked: status.unlocked });
      setUser({ ...baseUser, role: 'admin' });
      resetOrderFlow();
      setTab('home');
      if (status.unlocked) {
        await fetchAdminDashboard(activeTok);
      }
      toast('Admin Dashboard');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not open admin dashboard');
    }
  };

  const handleAdminUnlock = async () => {
    if (!adminPasscode.trim()) {
      toast('Enter admin passcode');
      return;
    }
    try {
      const endpoint = adminStatus.configured ? '/api/admin/unlock' : '/api/admin/claim';
      const res = await apiFetch<{ token: string; user: UserSession }>(endpoint, {
        method: 'POST',
        body: JSON.stringify({ passcode: adminPasscode.trim() }),
      });
      setToken(res.token);
      setUser(res.user);
      setAdminStatus({ configured: true, unlocked: true });
      setAdminPasscode('');
      await fetchAdminDashboard(res.token);
      toast(adminStatus.configured ? 'Admin unlocked' : 'Admin passcode saved');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to unlock admin');
    }
  };

  const handlePickProvider = (idx: number) => {
    if (stage !== 'home' && stage !== 'profile') return;
    setSelectedIndex(idx);
    setStage('profile');
  };

  const handleToggleFollow = async (providerId: number) => {
    try {
      await apiFetch(`/api/providers/${providerId}/follow`, { method: 'POST' });
      await refreshBootstrap();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not update follow');
    }
  };

  const handleToggleLike = async (providerId: number) => {
    try {
      await apiFetch(`/api/providers/${providerId}/like`, { method: 'POST' });
      await refreshBootstrap();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not update like');
    }
  };

  const applyStarCountDelta = useCallback((toAccountId: string, deltaOrExact: { delta?: number; exact?: number }) => {
    const calc = (cur?: number) =>
      deltaOrExact.exact !== undefined
        ? Math.max(0, deltaOrExact.exact)
        : Math.max(0, Number(cur || 0) + (deltaOrExact.delta || 0));

    if (toAccountId.startsWith('p:')) {
      const pid = Number(toAccountId.slice(2));
      setProviders((prev) => prev.map((p) => (p.id === pid ? { ...p, starCount: calc(p.starCount) } : p)));
      setAgencies((prev) => prev.map((a) => (a.id === pid ? { ...a, starCount: calc(a.starCount) } : a)));
      setGlobalPins((prev) =>
        prev.map((gp) =>
          gp.kind === 'provider' && Number(gp.id) === pid ? { ...gp, starCount: calc(gp.starCount) } : gp
        )
      );
      setNearbyUsers((prev) =>
        prev.map((nu) => (nu.providerId === pid ? { ...nu, starCount: calc(nu.starCount) } : nu))
      );
      setPinModalFallbackProvider((prev) =>
        prev && prev.id === pid ? { ...prev, starCount: calc(prev.starCount) } : prev
      );
    } else if (toAccountId.startsWith('u:')) {
      const uid = toAccountId.slice(2);
      setNearbyCustomers((prev) =>
        prev.map((c) => (c.id === uid ? { ...c, starCount: calc(c.starCount) } : c))
      );
      setGlobalPins((prev) =>
        prev.map((gp) =>
          gp.kind === 'public' && String(gp.id) === uid ? { ...gp, starCount: calc(gp.starCount) } : gp
        )
      );
      setNearbyUsers((prev) =>
        prev.map((nu) => (nu.userId === uid ? { ...nu, starCount: calc(nu.starCount) } : nu))
      );
      setPinModalCustomer((prev) =>
        prev && prev.id === uid ? { ...prev, starCount: calc(prev.starCount) } : prev
      );
    }
  }, []);

  const handleToggleStar = async (toAccountId: string) => {
    if (!user) {
      toast('Sign in to star accounts');
      return;
    }
    if (user.accountKey === toAccountId || toAccountId === publicAccountKey(user.id)) {
      toast('You cannot star your own account');
      return;
    }
    const currentlyStarred = starredAccountIds.includes(toAccountId);
    const nextStarred = !currentlyStarred;

    // Optimistic update
    setStarredAccountIds((prev) =>
      nextStarred ? (prev.includes(toAccountId) ? prev : [...prev, toAccountId]) : prev.filter((id) => id !== toAccountId)
    );
    applyStarCountDelta(toAccountId, { delta: nextStarred ? 1 : -1 });

    try {
      const res = nextStarred
        ? await apiFetch<{ starred: boolean; toAccountId: string; starCount: number }>('/api/stars', {
            method: 'POST',
            body: JSON.stringify({ toAccountId }),
          })
        : await apiFetch<{ starred: boolean; toAccountId: string; starCount: number }>(
            `/api/stars/${encodeURIComponent(toAccountId)}`,
            { method: 'DELETE' }
          );

      setStarredAccountIds((prev) =>
        res.starred
          ? prev.includes(res.toAccountId)
            ? prev
            : [...prev, res.toAccountId]
          : prev.filter((id) => id !== res.toAccountId)
      );
      applyStarCountDelta(res.toAccountId, { exact: res.starCount });
    } catch (err) {
      // Roll back optimistic state on error
      setStarredAccountIds((prev) =>
        currentlyStarred ? (prev.includes(toAccountId) ? prev : [...prev, toAccountId]) : prev.filter((id) => id !== toAccountId)
      );
      applyStarCountDelta(toAccountId, { delta: nextStarred ? -1 : 1 });
      toast(err instanceof Error ? err.message : 'Could not update star');
    }
  };

  const handleFlagProvider = async (providerId: number, kind: 'block' | 'report') => {
    try {
      await apiFetch(`/api/providers/${providerId}/flag`, {
        method: 'POST',
        body: JSON.stringify({ kind }),
      });
      toast(kind === 'block' ? 'Blocked' : 'Report sent');
    } catch {
      toast(kind === 'block' ? 'Blocked' : 'Report sent');
    }
  };

  const handleOpenProviderChatModal = async (targetProvider: Provider) => {
    if (!targetProvider.subscribed) {
      toast('Provider subscription expired. Chat is unavailable.');
      return;
    }
    setChatModalCustomer(null);
    setChatModalProvider(targetProvider);
    setModalChatMsgs([]);
    setModalChatDraft('');
    try {
      const data = await apiFetch<{ messages: [string, string][] }>(`/api/chat/${targetProvider.id}`);
      setModalChatMsgs(data.messages);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Chat unavailable');
      setChatModalProvider(null);
    }
  };

  const handleOpenAgencyChat = async (agency: AgencyPublic) => {
    if (myProviderProfile?.id === agency.id) {
      toast('This is your own agency. Reply to incoming chats from your Agency Dashboard.');
      return;
    }
    const initials =
      agency.name
        .split(/\s+/)
        .filter(Boolean)
        .slice(0, 2)
        .map((w) => w[0]?.toUpperCase() || '')
        .join('') || 'AG';
    setAgencyViewId(null);
    setAgencyProfileId(null);
    setAgencyListOpen(false);
    const syntheticAgencyProvider: Provider = {
      kind: 'agency',
      agency,
      id: agency.id,
      userId: null,
      n: agency.name,
      i: initials,
      t: 'Agency',
      d: Math.round(calcHaversineMeters(userLat, userLng, agency.lat, agency.lng)),
      a: 0,
      lat: agency.lat,
      lng: agency.lng,
      bio: agency.description,
      about: agency.description,
      gender: '',
      sexualOrientation: '',
      county: agency.state || agency.city,
      city: agency.city,
      f: 0,
      l: 0,
      ph: agency.phone,
      sv: [['Agency service', 750]],
      location: agency.address,
      serviceMode: 'Incall',
      incallPrice: null,
      outcallPrice: null,
      contactPref: 'Call or WhatsApp',
      live: true,
      posted: true,
      locationOn: true,
      balance: 0,
      subscribed: true,
      subscriptionExpiresAt: null,
      daysLeft: 30,
      photos: [],
      photoCount: 0,
      earnings: 0,
      jobs: 0,
      rating: 5,
      status: 'active',
    };
    await handleOpenProviderChatModal(syntheticAgencyProvider);
  };

  const handleOpenChat = async () => {
    if (!currentProvider) return;
    await handleOpenProviderChatModal(currentProvider);
  };

  useEffect(() => {
    setDirectEmojiTarget((prev) => {
      if (prev === 'overlay' && overlay !== 'chat' && overlay !== 'cust_chat') return null;
      if (prev === 'modal' && !chatModalCustomer && !chatModalProvider) return null;
      return prev;
    });
  }, [overlay, chatModalCustomer, chatModalProvider]);

  const handleSelectDirectEmoji = (emoji: string) => {
    if (directEmojiTarget === 'modal') {
      if (countGraphemes(modalChatDraft) >= 500) return;
      const { nextValue, nextCaret } = insertEmojiAtCaret(
        modalChatInputRef.current,
        modalChatDraft,
        emoji
      );
      if (countGraphemes(nextValue) > 500) return;
      setModalChatDraft(nextValue);
      restoreCaret(modalChatInputRef.current, nextCaret);
      return;
    }
    if (directEmojiTarget === 'overlay') {
      if (countGraphemes(msgDraft) >= 500) return;
      const { nextValue, nextCaret } = insertEmojiAtCaret(msgInputRef.current, msgDraft, emoji);
      if (countGraphemes(nextValue) > 500) return;
      setMsgDraft(nextValue);
      restoreCaret(msgInputRef.current, nextCaret);
    }
  };

  const handleSendChat = async () => {
    const clean = msgDraft.replace(/[ \t\r\n]+/g, ' ').trim();
    if (!clean || !currentProvider) return;
    if (countGraphemes(clean) > 500) {
      toast('Message must be 500 characters or fewer');
      return;
    }
    setMsgDraft('');
    setDirectEmojiTarget((v) => (v === 'overlay' ? null : v));
    setMsgs((prev) => [...prev, ['u', clean]]);
    try {
      await apiFetch(`/api/chat/${currentProvider.id}`, {
        method: 'POST',
        body: JSON.stringify({ body: clean }),
      });
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Message failed');
    }
  };

  const handleOpenCustomerChat = async (customer: MapCustomer) => {
    if (!providerDash.subscribed) {
      toast('Subscription expired. Renew in Wallet to chat.');
      return;
    }
    setSelectedCustomer(customer);
    setChatModalProvider(null);
    setChatModalCustomer(customer);
    setModalChatMsgs([]);
    setModalChatDraft('');
    try {
      const data = await apiFetch<{ messages: [string, string][] }>(`/api/provider/chat/${customer.id}`);
      setModalChatMsgs(data.messages);
    } catch {
      setModalChatMsgs([]);
    }
  };

  const handleSendCustomerChat = async () => {
    const clean = msgDraft.replace(/[ \t\r\n]+/g, ' ').trim();
    if (!clean || !selectedCustomer) return;
    if (countGraphemes(clean) > 500) {
      toast('Message must be 500 characters or fewer');
      return;
    }
    setMsgDraft('');
    setDirectEmojiTarget((v) => (v === 'overlay' ? null : v));
    setMsgs((prev) => [...prev, ['p', clean]]);
    try {
      await apiFetch(`/api/provider/chat/${selectedCustomer.id}`, {
        method: 'POST',
        body: JSON.stringify({ body: clean }),
      });
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not send message');
    }
  };

  const handleSendModalChat = async () => {
    const clean = modalChatDraft.replace(/[ \t\r\n]+/g, ' ').trim();
    if (!clean) return;
    if (countGraphemes(clean) > 500) {
      toast('Message must be 500 characters or fewer');
      return;
    }
    if (chatModalCustomer) {
      setModalChatDraft('');
      setDirectEmojiTarget((v) => (v === 'modal' ? null : v));
      setModalChatMsgs((prev) => [...prev, ['p', clean]]);
      try {
        await apiFetch(`/api/provider/chat/${chatModalCustomer.id}`, {
          method: 'POST',
          body: JSON.stringify({ body: clean }),
        });
      } catch (err) {
        toast(err instanceof Error ? err.message : 'Could not send message');
      }
      return;
    }
    if (chatModalProvider) {
      setModalChatDraft('');
      setDirectEmojiTarget((v) => (v === 'modal' ? null : v));
      setModalChatMsgs((prev) => [...prev, ['u', clean]]);
      try {
        await apiFetch(`/api/chat/${chatModalProvider.id}`, {
          method: 'POST',
          body: JSON.stringify({ body: clean }),
        });
      } catch (err) {
        toast(err instanceof Error ? err.message : 'Message failed');
      }
    }
  };

  const handleSendServiceOffer = async () => {
    if (!selectedCustomer || !myProviderProfile) return;
    const svc = myProviderProfile.sv[offerSvcIdx] || myProviderProfile.sv[0] || [myProviderProfile.t, 500];
    try {
      await apiFetch('/api/provider/offer', {
        method: 'POST',
        body: JSON.stringify({
          customerUserId: selectedCustomer.id,
          serviceName: svc[0],
          price: svc[1],
          message: offerDraftMsg.trim(),
        }),
      });
      setOfferDraftMsg('');
      setOverlay(null);
      toast(`Offer sent to ${selectedCustomer.name}`);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not send offer');
    }
  };

  useEffect(() => {
    if (overlay === 'chat' || overlay === 'cust_chat') {
      msgInputRef.current?.focus();
      if (sheetRef.current) {
        sheetRef.current.scrollTop = sheetRef.current.scrollHeight;
      }
    }
  }, [overlay, msgs.length]);

  useEffect(() => {
    if (chatModalCustomer || chatModalProvider) {
      modalChatInputRef.current?.focus();
      if (modalChatListRef.current) {
        modalChatListRef.current.scrollTop = modalChatListRef.current.scrollHeight;
      }
    }
  }, [chatModalCustomer, chatModalProvider, modalChatMsgs.length]);

  const handleRequestOrder = async () => {
    if (!currentProvider || !token) return;
    setStage('search');
    try {
      const res = await apiFetch<{ order: { id: string } }>('/api/orders', {
        method: 'POST',
        body: JSON.stringify({
          providerId: currentProvider.id,
          serviceIndex,
          mode,
          pay,
        }),
      });
      setActiveOrderId(res.order.id);
      const chosenProvider = currentProvider;
      const chosenMode = mode;
      const chosenSvc = selectedServiceName;
      const activeTok = token;

      searchTimerRef.current = window.setTimeout(() => {
        if (stageRef.current !== 'search') return;
        beginArrivalPhase(res.order.id, chosenProvider, chosenMode, chosenSvc, activeTok);
      }, 2600);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not place order');
      setStage('order');
    }
  };

  const handleCancelOrEndOrder = async () => {
    if (activeOrderId) {
      apiFetch(`/api/orders/${activeOrderId}/advance`, {
        method: 'POST',
        body: JSON.stringify({ status: 'cancelled' }),
      }).catch(() => {});
    }
    resetOrderFlow();
  };

  const handleSaveJob = async () => {
    if (activeOrderId) {
      try {
        await apiFetch(`/api/orders/${activeOrderId}/complete`, {
          method: 'POST',
          body: JSON.stringify({ rate, tip }),
        });
        await refreshBootstrap();
      } catch (err) {
        toast(err instanceof Error ? err.message : 'Could not save order');
      }
    }
    resetOrderFlow();
    toast('Saved to Activity');
  };

  const handleAddSetupPhoto = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (!files.length) return;
    const remainingSlots = 2 - setupPhotos.length;
    if (remainingSlots <= 0) {
      toast('Maximum 2 photos allowed');
      return;
    }
    const chosen = files.slice(0, remainingSlots);
    try {
      const compressed = await Promise.all(
        chosen.map(async (file) => ({
          dataUrl: await compressImageToDataUrl(file),
          caption: servicesList[0]?.name.trim() || 'Work sample',
        }))
      );
      setSetupPhotos((prev) => [...prev, ...compressed].slice(0, 2));
      toast(`Added ${compressed.length} photo(s)`);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not load photo');
    }
  };

  const handleRemoveSetupPhoto = (idx: number) => {
    setSetupPhotos((prev) => prev.filter((_, i) => i !== idx));
  };

  const toggleEstateInString = (current: string, estate: string): string => {
    const list = current
      .split(/[,;\n]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    const exists = list.some((item) => item.toLowerCase() === estate.toLowerCase());
    const next = exists
      ? list.filter((item) => item.toLowerCase() !== estate.toLowerCase())
      : [...list, estate];
    return next.join(', ');
  };

  const handleSaveProfile = async () => {
    if (providerAge.trim()) {
      const parsedAge = Math.floor(Number(providerAge));
      if (!Number.isFinite(parsedAge) || parsedAge < 18 || parsedAge > 99) {
        toast('Service providers must be 18 years or older (18 - 99)');
        return;
      }
    }
    let parsedWeightKg: number | null = null;
    if (providerWeight.trim()) {
      const rawWeight = Number(providerWeight);
      const roundedWeight = Math.round(rawWeight * 10) / 10;
      if (!Number.isFinite(rawWeight) || rawWeight <= 0 || rawWeight > 500 || roundedWeight <= 0) {
        toast('Weight (KG) must be a positive number up to 500');
        return;
      }
      parsedWeightKg = roundedWeight;
    }

    if (servicesList.length < 1 || servicesList.length > 10) {
      toast('Add between 1 and 10 services with prices');
      return;
    }
    const seenServiceNames = new Set<string>();
    const parsedServices: { name: string; price: number }[] = [];
    for (let i = 0; i < servicesList.length; i++) {
      const row = servicesList[i];
      const sName = row.name.trim();
      const sPriceRaw = row.price.trim();
      if (!sName || sName.length > 40) {
        toast(`Enter a valid service name (1-40 characters) for service #${i + 1}`);
        return;
      }
      const lower = sName.toLowerCase();
      if (seenServiceNames.has(lower)) {
        toast(`Duplicate service name "${sName}" is not allowed`);
        return;
      }
      seenServiceNames.add(lower);
      const numPrice = Number(sPriceRaw);
      const roundedPrice = Math.round(numPrice * 100) / 100;
      if (!sPriceRaw || !Number.isFinite(numPrice) || numPrice <= 0 || numPrice > 1000000 || roundedPrice <= 0) {
        toast(`Enter a valid price (1 to 1,000,000 KES) for "${sName}"`);
        return;
      }
      parsedServices.push({ name: sName, price: roundedPrice });
    }

    try {
      const parsedCities = city
        .split(/[,;\n]+/)
        .map((s) => s.trim())
        .filter(Boolean);

      const wasEditing = editingProviderProfile;
      const res = await apiFetch<{
        profile: Provider;
        token?: string;
        user?: UserSession;
      }>('/api/providers/profile', {
        method: 'POST',
        body: JSON.stringify({
          name: pn.trim(),
          age: providerAge.trim() ? Math.floor(Number(providerAge)) : null,
          weightKg: parsedWeightKg,
          tribeOrRace: providerTribeOrRace.trim(),
          about: about.trim().slice(0, 500),
          gender,
          sexualOrientation,
          county,
          city: city.trim(),
          citiesEstates: parsedCities,
          services: parsedServices,
          serviceMode: pm,
          incallPrice: pm === 'Incall' || pm === 'Both' ? Number(incallPrice) || null : null,
          outcallPrice: pm === 'Outcall' || pm === 'Both' ? Number(outcallPrice) || null : null,
          phone: ph,
          contactPref: pc,
          vipBadge,
          bdsmBadge,
          liveShowEnabled: Boolean(liveShowEnabled && liveShowUrl.trim()),
          liveShowUrl: liveShowUrl.trim(),
          photos: setupPhotos.slice(0, 2),
        }),
      });
      if (res.token) {
        tokenRef.current = res.token;
        setToken(res.token);
      }
      if (res.user) {
        setUser(res.user);
      }
      setSetupPhotos([]);
      setEditingProviderProfile(false);
      await refreshBootstrap(res.token || undefined);
      if (wasEditing) {
        setTab('home');
        toast('Profile updated');
      } else {
        setTab('wal');
        toast('Profile saved. Proceeded to Wallet.');
      }
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not save profile');
    }
  };

  const handleSaveProviderBadges = async () => {
    try {
      await apiFetch('/api/providers/badges', {
        method: 'POST',
        body: JSON.stringify({
          vipBadge: editVipBadge,
          bdsmBadge: editBdsmBadge,
          liveShowEnabled: editLiveShowEnabled,
          liveShowUrl: editLiveShowUrl.trim(),
          city: editCitiesText.trim(),
        }),
      });
      await refreshBootstrap();
      toast('Badges, live link & locations updated');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not update badges');
    }
  };

  const handleSendMarketingAlert = async () => {
    const clean = marketingDraft.trim();
    if (clean.length < 3) {
      toast('Enter a short marketing message (at least 3 characters)');
      return;
    }
    try {
      await apiFetch('/api/providers/marketing-alert', {
        method: 'POST',
        body: JSON.stringify({ message: clean }),
      });
      setMarketingDraft('');
      await refreshBootstrap();
      toast('Marketing alert sent to all public users!');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not send marketing alert');
    }
  };

  const handlePayLiveShow = async (minutesToBuy: number) => {
    if (!currentProvider) return;
    const cost = 50 * minutesToBuy;
    const myCoins = Number(user?.coinBalance ?? 0);
    if (myCoins <= 0) {
      toast('Your wallet is 0 Coins. Deposit funds in your wallet to watch Live Show.');
      return;
    }
    if (myCoins < cost) {
      toast(`Insufficient coins (${myCoins} Coins). Top up ${cost} Coins in your wallet to proceed.`);
      return;
    }
    try {
      await apiFetch(`/api/live-shows/${currentProvider.id}/pay`, {
        method: 'POST',
        body: JSON.stringify({ minutes: minutesToBuy }),
      });
      setShowClockNow(Date.now());
      await refreshBootstrap();
      toast(`Paid ${cost} Coins · Live show link unlocked!`);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not unlock live show');
    }
  };

  const handleUploadPhotoFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const dataUrl = await compressImageToDataUrl(file);
      await apiFetch('/api/providers/photos', {
        method: 'POST',
        body: JSON.stringify({ dataUrl, caption: myProviderProfile?.t || 'Work sample' }),
      });
      await refreshBootstrap();
      toast('Photo uploaded');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not upload photo');
    }
  };

  const handleDeletePhoto = async (photoId: number) => {
    try {
      await apiFetch(`/api/providers/photos/${photoId}`, { method: 'DELETE' });
      await refreshBootstrap();
      toast('Photo removed');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not remove photo');
    }
  };

  const handleToggleLive = async () => {
    const nextLive = !providerDash.live;
    try {
      await apiFetch('/api/providers/live', {
        method: 'POST',
        body: JSON.stringify({ live: nextLive }),
      });
      await refreshBootstrap();
      toast(nextLive ? 'You are now live' : 'You are offline');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not update status');
    }
  };

  const handleAcceptRequest = async (reqItem: PendingRequest) => {
    try {
      await apiFetch(`/api/orders/${reqItem.id}/accept`, { method: 'POST' });
      await refreshBootstrap();
      toast(`Accepted ${reqItem.n}`);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not accept request');
    }
  };

  const handleFinishDeposit = async () => {
    const cleanCode = mpesaCode.trim().toUpperCase();
    const cleanAmt = Math.round(Number(depositAmount) || 0);
    if (cleanCode.length < 6) {
      toast('Enter the full M-Pesa code');
      return;
    }
    if (cleanAmt < 50) {
      toast('Enter the amount paid (at least KES 50)');
      return;
    }
    try {
      await apiFetch('/api/wallet/topup', {
        method: 'POST',
        body: JSON.stringify({
          code: cleanCode,
          amount: cleanAmt,
          target: activeRole === 'provider' ? 'provider' : 'public_coins',
        }),
      });
      setMpesaCode('');
      setDepositAmount('250');
      setDepositModalOpen(false);
      await refreshBootstrap();
      toast('Deposit sent to admin for approval');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not submit deposit');
    }
  };

  const handleSendReward = async () => {
    if (!currentProvider || !user) return;
    const myCoins = Number(user.coinBalance || 0);
    const amount = Math.floor(Number(rewardCoins) || 0);
    if (myCoins <= 0) {
      toast('Your wallet is 0 Coins. Please deposit funds in your wallet to proceed.');
      return;
    }
    if (amount < 1) {
      toast('Select a coin amount to reward');
      return;
    }
    if (amount > myCoins) {
      toast(`Insufficient coins (${myCoins} Coins). Please top up or deposit funds in your wallet to proceed.`);
      return;
    }
    try {
      await apiFetch('/api/rewards', {
        method: 'POST',
        body: JSON.stringify({
          providerId: currentProvider.id,
          coins: amount,
          message: rewardMessage.trim(),
        }),
      });
      setRewardMessage('');
      setOverlay(null);
      await refreshBootstrap();
      toast(`Sent ${amount} Coins to ${currentProvider.n}`);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not send reward');
    }
  };

  const handleWithdrawCash = async () => {
    const amt = Math.floor(Number(withdrawAmount) || 0);
    const phone = withdrawPhone.trim() || myProviderProfile?.ph || '';
    if (amt < 50) {
      toast('Minimum cash withdrawal is KES 50 (50 Coins)');
      return;
    }
    if (phone.replace(/\D/g, '').length < 9) {
      toast('Enter a valid M-Pesa phone number');
      return;
    }
    try {
      await apiFetch('/api/wallet/withdraw', {
        method: 'POST',
        body: JSON.stringify({ amount: amt, phone }),
      });
      setWithdrawModalOpen(false);
      await refreshBootstrap();
      toast(`Cash withdrawal of KES ${amt} requested`);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not request withdrawal');
    }
  };

  const handleCompleteWithdrawal = async (wdId: number) => {
    try {
      await apiFetch(`/api/admin/withdrawals/${wdId}/complete`, { method: 'POST' });
      await fetchAdminDashboard();
      await refreshBootstrap();
      toast('Withdrawal marked paid');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not complete withdrawal');
    }
  };

  const handleToggleBlacklistProvider = async (providerId: number, blacklisted: boolean) => {
    try {
      await apiFetch(`/api/admin/providers/${providerId}/blacklist`, {
        method: 'POST',
        body: JSON.stringify({ blacklisted }),
      });
      await fetchAdminDashboard();
      await refreshBootstrap();
      toast(blacklisted ? 'Provider blacklisted & hidden from public' : 'Provider removed from blacklist');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not update blacklist status');
    }
  };

  const handleSubscribe = async () => {
    const currentBalance = Number(providerDash.balance ?? 0);
    if (currentBalance <= 0) {
      toast('Your wallet is 0. Deposit funds in your wallet to subscribe.');
      setTab('wal');
      return;
    }
    if (currentBalance < subCost) {
      toast(`Insufficient wallet balance (${currentBalance} Coins). Deposit at least KES ${subCost} in your wallet to proceed.`);
      setTab('wal');
      return;
    }
    try {
      await apiFetch('/api/wallet/subscribe', { method: 'POST' });
      await refreshBootstrap();
      toast(
        myProviderProfile?.kind === 'agency'
          ? 'Subscription active! Click the POST icon to go to the service provider list and map as a blue dot.'
          : 'Subscription active! Now click POST to appear on the map & service provider list.'
      );
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not activate subscription');
    }
  };

  const handlePostToMap = async () => {
    if (myProviderProfile?.kind === 'agency') {
      try {
        const res = await apiFetch<{ ok: boolean; published?: boolean }>('/api/providers/post', {
          method: 'POST',
          body: JSON.stringify({}),
        });
        await refreshBootstrap();
        setTab('home');
        setOverlay(null);
        toast(
          res.published
            ? 'Posted! Your agency is now live on the service provider list and map as a blue dot.'
            : 'Posted! Waiting for admin approval to appear on the service provider list and map.'
        );
      } catch (err) {
        toast(err instanceof Error ? err.message : 'Could not post agency');
      }
      return;
    }

    const submitPost = async (lat?: number, lng?: number) => {
      try {
        await apiFetch('/api/providers/post', {
          method: 'POST',
          body: JSON.stringify({ lat, lng }),
        });
        if (typeof lat === 'number' && typeof lng === 'number') {
          setLiveCoords({ lat, lng });
          socketRef.current?.emit('loc', { lat, lng, role: 'provider', invisible: false });
        }
        await refreshBootstrap();
        setTab('home');
        setOverlay(null);
        toast('Posted! You are now live on the map & service provider list.');
      } catch (err) {
        toast(err instanceof Error ? err.message : 'Could not post profile');
      }
    };

    if (!('geolocation' in navigator)) {
      await submitPost();
      return;
    }

    navigator.geolocation.getCurrentPosition(
      (pos) => {
        submitPost(pos.coords.latitude, pos.coords.longitude);
      },
      () => {
        submitPost();
      },
      { enableHighAccuracy: true, timeout: 3000 }
    );
  };

  const handleSavePublicSettings = async (patch: {
    appearOnMap?: boolean;
    discreet?: boolean;
    revealPhone?: boolean;
    phone?: string;
    wantedService?: string;
    proposedPrice?: number | null;
    locationOn?: boolean;
  }) => {
    if (!user) return;
    try {
      const res = await apiFetch<{
        ok: boolean;
        settings: {
          locationOn: boolean;
          discreet: boolean;
          appearOnMap: boolean;
          revealPhone: boolean;
          phone: string;
          wantedService: string;
          proposedPrice: number | null;
        };
      }>('/api/public/settings', {
        method: 'POST',
        body: JSON.stringify(patch),
      });
      socketRef.current?.emit('invisible', { invisible: res.settings.discreet });
      await refreshBootstrap();
      if (patch.appearOnMap !== undefined || patch.discreet !== undefined) {
        toast(res.settings.discreet ? 'Discreet mode on — hidden from map' : 'Appearing on map');
      } else if (patch.revealPhone !== undefined) {
        toast(res.settings.revealPhone ? 'Phone number visible to providers' : 'Phone number hidden');
      } else {
        toast('Privacy settings updated');
      }
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not update settings');
    }
  };

  const handleSaveAndShowProviders = async () => {
    if (!user) return;
    const cleanProposed = publicProposedPriceDraft.trim();
    const parsedProposed = cleanProposed ? Math.round(Number(cleanProposed)) : null;
    if (cleanProposed && (!Number.isFinite(parsedProposed) || (parsedProposed ?? 0) < 1)) {
      toast('Enter a valid proposed price in KES');
      return;
    }
    const getQuickCoords = (): Promise<{ lat?: number; lng?: number }> =>
      new Promise((resolve) => {
        if (!('geolocation' in navigator)) {
          resolve({});
          return;
        }
        let settled = false;
        const done = (coords: { lat?: number; lng?: number }) => {
          if (settled) return;
          settled = true;
          resolve(coords);
        };
        const timer = window.setTimeout(() => done({}), 1800);
        navigator.geolocation.getCurrentPosition(
          (pos) => {
            window.clearTimeout(timer);
            setGeoError(null);
            done({ lat: pos.coords.latitude, lng: pos.coords.longitude });
          },
          () => {
            window.clearTimeout(timer);
            done({});
          },
          { enableHighAccuracy: true, timeout: 1700 }
        );
      });

    try {
      const quickCoords = !user.locationOn ? await getQuickCoords() : {};
      const res = await apiFetch<{
        ok: boolean;
        settings: {
          locationOn: boolean;
          discreet: boolean;
          appearOnMap: boolean;
          revealPhone: boolean;
          phone: string;
          wantedService: string;
          proposedPrice: number | null;
        };
      }>('/api/public/settings', {
        method: 'POST',
        body: JSON.stringify({
          phone: publicPhoneDraft,
          revealPhone: Boolean(user.revealPhone),
          wantedService: publicWantedServiceDraft.trim(),
          proposedPrice: parsedProposed,
          appearOnMap: !(user.discreet || user.invisible),
          discreet: Boolean(user.discreet || user.invisible),
          locationOn: true,
          ...(typeof quickCoords.lat === 'number' && typeof quickCoords.lng === 'number'
            ? { lat: quickCoords.lat, lng: quickCoords.lng }
            : {}),
        }),
      });
      if (typeof quickCoords.lat === 'number' && typeof quickCoords.lng === 'number') {
        setLiveCoords({ lat: quickCoords.lat, lng: quickCoords.lng });
        socketRef.current?.emit('loc', { lat: quickCoords.lat, lng: quickCoords.lng });
      }
      socketRef.current?.emit('invisible', { invisible: res.settings.discreet });
      await refreshBootstrap();
      setPublicSettingsOpen(false);
      setTab('home');
      setStage('home');
      setOverlay(null);
      window.setTimeout(() => {
        sheetRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
      }, 40);
      toast('Saved! Showing service providers below.');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not save settings');
    }
  };

  const handleMarkNotificationsRead = async () => {
    try {
      await apiFetch('/api/notifications/read', { method: 'POST' });
      await refreshBootstrap();
    } catch {
      // ignore
    }
  };

  const handleResolveDeposit = async (depId: number, approve: boolean) => {
    try {
      await apiFetch(`/api/admin/deposits/${depId}/resolve`, {
        method: 'POST',
        body: JSON.stringify({ approve }),
      });
      await fetchAdminDashboard();
      await refreshBootstrap();
      toast(approve ? 'Approved & wallet credited' : 'Declined');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Action failed');
    }
  };

  const handleExpireProvider = async (providerId: number) => {
    try {
      await apiFetch(`/api/admin/providers/${providerId}/expire`, { method: 'POST' });
      await fetchAdminDashboard();
      await refreshBootstrap();
      toast('Subscription marked expired');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not expire subscription');
    }
  };

  const handleCloseFiscalYear = async () => {
    try {
      const res = await apiFetch<{ ok: boolean; closedYear: number; banking: BankingSummary }>(
        '/api/admin/banking/close-year',
        { method: 'POST' }
      );
      if (res.banking) {
        setAdminBanking(res.banking);
      }
      await fetchAdminDashboard();
      toast(`Archived ${res.closedYear}. Started ${res.banking.activeYear}.`);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not close fiscal year');
    }
  };

  const navTabs: [Tab, string][] = !user
    ? []
    : activeRole === 'public'
      ? [
          ['home', 'Nearby'],
          ['act', 'Activity'],
          ['wal', `Wallet (${user.coinBalance ?? 0})`],
          ['al', 'Alerts'],
        ]
      : activeRole === 'provider'
        ? !myProviderProfile
          ? []
          : providerExpired
            ? [
                ['wal', 'Wallet'],
                ['notif', unreadNotifCount ? `Alerts (${unreadNotifCount})` : 'Alerts'],
              ]
            : [
                ['home', 'Home'],
                ['wal', 'Wallet'],
                ['notif', unreadNotifCount ? `Alerts (${unreadNotifCount})` : 'Alerts'],
              ]
        : [['home', 'Admin']];

  const alertCount = publicAlerts.length + incomingOffers.length + recentChats.length;

  useEffect(() => {
    if (!user?.id) {
      setLiveChatItems([]);
      return;
    }
    let live = true;
    apiFetch<{ items: ChatItem[] }>('/api/livechat')
      .then((r) => {
        if (live) setLiveChatItems((prev) => mergeLiveChatList(prev, r.items || []));
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [user?.id, apiFetch]);

  const sendLiveChat = useCallback(
    async (text: string, isQuestion: boolean) => {
      const cleanText = text.replace(/[ \t\r\n]+/g, ' ').trim();
      if (!cleanText) return;
      const currentUser = userRef.current;
      const seq = ++optimisticChatSeqRef.current;
      const clientId = `lc_${Date.now()}_${seq}`;
      const optimisticName = !currentUser
        ? 'Guest'
        : currentUser.isGuest
          ? 'Guest'
          : currentUser.role === 'public' && (currentUser.discreet || currentUser.invisible)
            ? 'Someone'
            : String(currentUser.name || 'Someone').slice(0, 40);

      const optimisticRole: PinRoleCode =
        currentUser?.role === 'public'
          ? 'PU'
          : myProviderProfile?.kind === 'agency'
            ? 'AG'
            : currentUser?.role === 'provider'
              ? 'SP'
              : 'PU';
      const optimisticItem: ChatItem = {
        id: -(Date.now() * 1000 + (seq % 1000)),
        clientId,
        at: Date.now(),
        kind: isQuestion ? 'question' : 'comment',
        userId: currentUser?.id,
        role: optimisticRole,
        avatarUrl: currentUser?.avatarUrl ?? null,
        name: optimisticName,
        text: cleanText,
      };
      setLiveChatItems((prev) => [...prev, optimisticItem].slice(-40));

      try {
        const res = await apiFetch<{ ok: boolean; id?: number; item?: ChatItem }>(
          '/api/livechat/comment',
          {
            method: 'POST',
            body: JSON.stringify({ text: cleanText, question: isQuestion, clientId }),
          }
        );
        if (res?.item) {
          setLiveChatItems((prev) => mergeLiveChatItem(prev, res.item!));
        }
      } catch (err) {
        setLiveChatItems((prev) => prev.filter((x) => x.clientId !== clientId));
        toast(err instanceof Error ? err.message : 'Could not send');
        throw err;
      }
    },
    [apiFetch, toast, myProviderProfile?.kind]
  );

  const editLiveChat = useCallback(
    async (id: number, text: string, isQuestion: boolean) => {
      const cleanText = text.replace(/[ \t\r\n]+/g, ' ').trim();
      if (!cleanText) return;
      let previousSnapshot: ChatItem | undefined;
      setLiveChatItems((prev) =>
        prev.map((x) => {
          if (x.id !== id) return x;
          previousSnapshot = x;
          return {
            ...x,
            text: cleanText,
            kind: isQuestion ? 'question' : 'comment',
            editedAt: Date.now(),
          };
        })
      );
      try {
        const res = await apiFetch<{ ok: boolean; item?: ChatItem }>(
          `/api/livechat/${id}`,
          {
            method: 'PATCH',
            body: JSON.stringify({ text: cleanText, question: isQuestion }),
          }
        );
        if (res?.item) {
          setLiveChatItems((prev) => mergeLiveChatItem(prev, res.item!));
        }
      } catch (err) {
        if (previousSnapshot) {
          const rollback = previousSnapshot;
          setLiveChatItems((prev) => prev.map((x) => (x.id === id ? rollback : x)));
        }
        toast(err instanceof Error ? err.message : 'Could not edit message');
        throw err;
      }
    },
    [apiFetch, toast]
  );

  const deleteLiveChat = useCallback(
    async (id: number) => {
      let removed: ChatItem | undefined;
      setLiveChatItems((prev) => {
        removed = prev.find((x) => x.id === id);
        return prev.filter((x) => x.id !== id);
      });
      try {
        await apiFetch(`/api/livechat/${id}`, { method: 'DELETE' });
      } catch (err) {
        if (removed) {
          const restore = removed;
          setLiveChatItems((prev) =>
            prev.some((x) => x.id === restore.id)
              ? prev
              : [...prev, restore].sort((a, b) => a.at - b.at).slice(-40)
          );
        }
        toast(err instanceof Error ? err.message : 'Could not delete message');
      }
    },
    [apiFetch, toast]
  );

  const openLiveChatAuthorProfile = useCallback(
    async (item: ChatItem) => {
      if (!item.userId || !userRef.current) return;
      try {
        const res = await apiFetch<
          | { kind: 'agency'; agency: AgencyPublic }
          | { kind: 'provider'; provider: Provider }
          | { kind: 'public'; customer: MapCustomer }
        >(`/api/livechat/profile/${encodeURIComponent(item.userId)}`);

        setPinModalProviderId(null);
        setPinModalFallbackProvider(null);
        setPinModalCustomer(null);
        setAgencyViewId(null);
        setAgencyProfileId(null);
        setAgencyListOpen(false);
        setChatModalCustomer(null);
        setChatModalProvider(null);

        if (res.kind === 'agency' && res.agency) {
          setAgencyProfileFallback(res.agency);
          setAgencyProfileId(res.agency.id);
          return;
        }
        if (res.kind === 'provider' && res.provider) {
          const viewerRole = userRef.current.role;
          if (viewerRole === 'public') {
            const idx = providersRef.current.findIndex((p) => p.id === res.provider.id);
            if (idx >= 0) {
              setSelectedIndex(idx);
              setTab('home');
              setOverlay(null);
              setStage('profile');
              return;
            }
          }
          setPinModalFallbackProvider(res.provider);
          setPinModalProviderId(res.provider.id);
          return;
        }
        if (res.kind === 'public' && res.customer) {
          setSelectedCustomer(res.customer);
          setPinModalCustomer(res.customer);
          if (item.userId === userRef.current.id && userRef.current.role === 'public') {
            setTab('home');
            setOverlay(null);
            setStage('home');
            setPublicSettingsOpen(true);
          }
        }
      } catch (err) {
        toast(err instanceof Error ? err.message : 'Could not open profile');
      }
    },
    [apiFetch, toast]
  );

  const fetchGlobalPins = useCallback(async () => {
    const b = mapBoxRef.current;
    if (!user?.id || !b) return;
    try {
      const r = await apiFetch<{ participants: GlobalPin[] }>(
        `/api/map/participants?w=${b.w}&s=${b.s}&e=${b.e}&n=${b.n}&limit=300`
      );
      setGlobalPins(r.participants || []);
    } catch {
      /* keep the previous pins on a transient error */
    }
  }, [user?.id, apiFetch]);

  const handleViewportChange = useCallback(
    (box: { w: number; s: number; e: number; n: number }) => {
      mapBoxRef.current = box;
      if (pinsTimerRef.current) window.clearTimeout(pinsTimerRef.current);
      pinsTimerRef.current = window.setTimeout(() => void fetchGlobalPins(), 350);
    },
    [fetchGlobalPins]
  );

  useEffect(() => {
    if (!user?.id) {
      setGlobalPins([]);
      return;
    }
    void fetchGlobalPins();
    const t = window.setInterval(() => void fetchGlobalPins(), 60000);
    return () => window.clearInterval(t);
  }, [user?.id, mapTick, fetchGlobalPins]);

  const refreshMapStatus = useCallback(async () => {
    if (!user?.id) return;
    try {
      setMapStatus(await apiFetch('/api/public/map/status'));
    } catch {
      /* ignore */
    }
  }, [user?.id, apiFetch]);

  useEffect(() => {
    void refreshMapStatus();
  }, [refreshMapStatus, publicSettingsOpen]);

  const handleRenewMap = async () => {
    try {
      await apiFetch('/api/public/map/renew', { method: 'POST' });
      toast('Map visibility renewed for 30 days');
      setMapTick((t) => t + 1);
      await refreshMapStatus();
      await refreshBootstrap();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not renew');
    }
  };

  const agencyOwnerPanel =
    isAgencyOwner && myProviderProfile?.agency ? (
      <AgencyOwnerPanel
        agency={myProviderProfile.agency}
        name={myProviderProfile.n}
        avatarUrl={resolveAvatarUrl(user?.avatarUrl, user?.id, avatarVersions)}
        isGuest={user?.isGuest}
        starCount={myProviderProfile.starCount ?? 0}
        balance={providerDash.balance ?? 0}
        subscribed={providerDash.subscribed}
        daysLeft={providerDash.daysLeft ?? 0}
        subCost={subCost}
        apiFetch={apiFetch}
        toast={toast}
        onPhotoSaved={handleAvatarSaved}
        onPhotoDeleted={handleAvatarDeleted}
        historyKey={`${providerDash.balance}-${providerDash.subscribed}-${providerDash.posted}-${myDeposits.map((d) => d.status).join('')}`}
        inbox={providerInbox}
        onReplyChat={(t) =>
          handleOpenCustomerChat({
            id: t.userId,
            name: t.userName,
            initials: t.userInitials,
            distanceM: 0,
            lat: 0,
            lng: 0,
          })
        }
        onEdit={() => setAgencyFormMode('edit')}
        onWallet={providerExpired ? undefined : () => setTab('wal')}
        onPost={!providerExpired ? handlePostToMap : undefined}
      />
    ) : null;
  const providerFirstName = ((myProviderProfile && myProviderProfile.n) || (user && user.name) || 'Friend')
    .split(' ')[0]
    .toUpperCase();
  const selfRoleCode: PinRoleCode =
    activeRole === 'public' ? 'PU' : isAgencyOwner ? 'AG' : 'SP';

  return (
    <div id="app">
      <div id="map">
        <LyftMap
          isSignedIn={Boolean(user)}
          activeRole={activeRole}
          selfRoleCode={selfRoleCode}
          tab={tab}
          stage={stage}
          mode={mode}
          userLat={userLat}
          userLng={userLng}
          locationOn={Boolean(user?.locationOn)}
          invisible={Boolean(user?.invisible)}
          providerSubscribed={providerDash.subscribed}
          providers={providers}
          globalPins={globalPins}
          onViewportChange={handleViewportChange}
          onPickGlobalPin={(pin) => {
            const code: PinRoleCode =
              pin.role === 'AG'
                ? 'AG'
                : pin.role === 'SP' || pin.kind === 'provider'
                  ? 'SP'
                  : 'PU';
            const roleLabel =
              code === 'AG'
                ? 'Agency'
                : code === 'SP'
                  ? `Service Provider${pin.trade ? ` (${pin.trade})` : ''}`
                  : 'Public User';
            toast(
              `[${code}] ${pin.name} · ${roleLabel}${pin.starCount ? ` · ★ ${formatStarCount(pin.starCount)}` : ''}${pin.online ? '' : ' · offline'}`
            );
          }}
          agencies={agencies}
          onPickAgency={(id) => {
            setPinModalProviderId(null);
            setPinModalFallbackProvider(null);
            setPinModalCustomer(null);
            setAgencyListOpen(false);
            setAgencyProfileId(null);
            setAgencyViewId(id);
          }}
          nearbyUsers={nearbyUsers}
          nearbyCustomers={nearbyCustomers}
          avatarVersions={avatarVersions}
          selectedCustomerId={selectedCustomer?.id ?? null}
          onPickCustomer={(c) => {
            setSelectedCustomer(c);
            setPinModalCustomer(c);
            setPinModalProviderId(null);
            setPinModalFallbackProvider(null);
            setOverlay(null);
          }}
          selectedIndex={selectedIndex}
          query={query}
          providerRequests={providerDash.requests}
          onPickProvider={(idx) => {
            const picked = providers[idx];
            if (picked) {
              setSelectedIndex(idx);
              setPinModalProviderId(picked.id);
              setPinModalFallbackProvider(null);
              setPinModalCustomer(null);
            }
          }}
          onPickSelfPublic={() => {
            if (!user || activeRole !== 'public') return;
            const initials =
              user.name
                .split(/\s+/)
                .filter(Boolean)
                .slice(0, 2)
                .map((w) => w[0]?.toUpperCase() || '')
                .join('') || 'PU';
            setPinModalCustomer({
              id: user.id,
              userId: user.id,
              role: 'PU',
              avatarUrl: resolveAvatarUrl(user.avatarUrl, user.id, avatarVersions),
              name: user.name,
              initials,
              distanceM: 0,
              lat: userLat,
              lng: userLng,
              revealPhone: Boolean(user.revealPhone),
              phone: user.revealPhone && (user.phone || publicPhoneDraft) ? user.phone || publicPhoneDraft : null,
              wantedService: user.wantedService || publicWantedServiceDraft || '',
              proposedPrice:
                typeof user.proposedPrice === 'number'
                  ? user.proposedPrice
                  : Number(publicProposedPriceDraft) || null,
              starCount: Number(user.starCount || 0),
            });
            setPinModalProviderId(null);
            setPinModalFallbackProvider(null);
          }}
          onPickSelfProvider={() => {
            if (!user || activeRole !== 'provider') return;
            if (myProviderProfile) {
              setPinModalProviderId(myProviderProfile.id);
              setPinModalFallbackProvider(null);
              setPinModalCustomer(null);
            } else {
              toast('Complete your provider profile first to preview your pin summary');
            }
          }}
          onPickNearbyDot={(dotUser) => {
            const isPub = dotUser.role === 'PU' || dotUser.role === 'public' || dotUser.role === 'rider';
            if (isPub) {
              const matched = nearbyCustomers.find((c) => c.id === dotUser.userId);
              if (matched) {
                setSelectedCustomer(matched);
                setPinModalCustomer(matched);
              } else {
                const name = dotUser.name || 'Public User';
                const initials = dotUser.initials || 'PU';
                setPinModalCustomer({
                  id: dotUser.userId || dotUser.id,
                  userId: dotUser.userId || dotUser.id,
                  avatarUrl: resolveAvatarUrl(dotUser.avatarUrl, dotUser.userId || dotUser.id, avatarVersions),
                  name,
                  initials,
                  distanceM: dotUser.distanceM ?? 0,
                  lat: dotUser.lat,
                  lng: dotUser.lng,
                  revealPhone: Boolean(dotUser.revealPhone),
                  phone: dotUser.revealPhone && dotUser.phone ? dotUser.phone : null,
                  wantedService: dotUser.wantedService || '',
                  proposedPrice: typeof dotUser.proposedPrice === 'number' ? dotUser.proposedPrice : null,
                  starCount: Number(dotUser.starCount || 0),
                });
              }
              setPinModalProviderId(null);
              setPinModalFallbackProvider(null);
              return;
            }
            const matchedProv = providers.find(
              (p) =>
                (dotUser.providerId && p.id === dotUser.providerId) ||
                (dotUser.userId && p.userId === dotUser.userId)
            );
            if (matchedProv) {
              const idx = providers.findIndex((p) => p.id === matchedProv.id);
              if (idx >= 0) setSelectedIndex(idx);
              setPinModalProviderId(matchedProv.id);
              setPinModalFallbackProvider(null);
              setPinModalCustomer(null);
            } else if (myProviderProfile && dotUser.userId === user?.id) {
              setPinModalProviderId(myProviderProfile.id);
              setPinModalFallbackProvider(null);
              setPinModalCustomer(null);
            } else {
              setPinModalProviderId(null);
              setPinModalCustomer(null);
              setPinModalFallbackProvider({
                id: dotUser.providerId || 0,
                userId: dotUser.userId || null,
                avatarUrl: resolveAvatarUrl(dotUser.avatarUrl, dotUser.userId, avatarVersions),
                n: dotUser.name || 'Service Provider',
                i: dotUser.initials || 'SP',
                t: 'Live nearby provider',
                age: null,
                tribeOrRace: '',
                d: dotUser.distanceM ?? 0,
                a: 0,
                lat: dotUser.lat,
                lng: dotUser.lng,
                bio: 'Currently live near your location.',
                about: 'Currently live near your location.',
                gender: '',
                sexualOrientation: '',
                county: 'Nairobi',
                city: 'Nearby',
                f: 0,
                l: 0,
                starCount: Number(dotUser.starCount || 0),
                ph: '',
                sv: [['On-demand service', 500]],
                location: 'Nearby',
                serviceMode: 'Outcall',
                incallPrice: null,
                outcallPrice: null,
                contactPref: 'In-app chat',
                live: true,
                posted: false,
                locationOn: true,
                balance: 0,
                subscribed: true,
                subscriptionExpiresAt: null,
                daysLeft: 30,
                photos: [],
                photoCount: 0,
                earnings: 0,
                jobs: 0,
                rating: 5,
                status: 'active',
              });
            }
          }}
          liveMarker={liveMarker}
          routeCoords={routeCoords}
          routeVisible={routeVisible}
          etaText={etaText}
        />

        <div className="top">
          <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
            <div className="pill tiktok-logo-pill" aria-label="PopApp">
              <img
                className="tiktok-logo-img"
                src="/assets/aistudio/Screenshot_2026-12-06_110845_80041141.png"
                alt="PopApp"
              />
            </div>
            {user && (
              <button
                className="pill"
                onClick={handleLogout}
                style={{ fontSize: '11px', padding: '5px 9px', color: 'var(--mut)' }}
                aria-label="Log out"
              >
                Log out
              </button>
            )}
          </div>
          <div style={{ display: 'flex', gap: '6px' }}>
            {user && activeRole === 'public' && (
              <button
                className="pill"
                id="bell"
                onClick={() => {
                  setTab('al');
                  setOverlay(null);
                }}
                aria-label="Notifications"
              >
                🔔
                {alertCount > 0 && (
                  <span className="badge" id="bb">
                    {alertCount}
                  </span>
                )}
              </button>
            )}
            <button
              className="pill"
              id="admin-btn"
              onClick={handleOpenAdminHeader}
              style={
                activeRole === 'admin'
                  ? { background: 'var(--acc)', color: 'var(--onacc)' }
                  : { color: 'var(--acc)' }
              }
              aria-label="Admin dashboard"
            >
              Admin
            </button>
            <button className="pill" id="role" onClick={handleCycleRole}>
              {user
                ? activeRole === 'admin'
                  ? 'Public'
                  : ROLE_LABELS[activeRole]
                : 'Sign up'}
            </button>
          </div>
        </div>

        {user && activeRole !== 'admin' && (
          <LiveChat
            items={liveChatItems}
            currentUserId={user.id}
            onSend={sendLiveChat}
            onEdit={editLiveChat}
            onDelete={deleteLiveChat}
            onOpenProfile={(item) => void openLiveChatAuthorProfile(item)}
            avatarVersions={avatarVersions}
          />
        )}

        <div id="toast" className={toastOn ? 'on' : ''}>
          {toastMsg}
        </div>
      </div>

      <div id="sheet" ref={sheetRef}>
        <div className="grab" />

        {!user && !ageVerified && (
          <div className="alert-card warn" style={{ marginTop: '2px' }}>
            <span
              className="badge-tag"
              style={{ background: '#FE2C55', color: '#FFFFFF', border: '1px solid rgba(255,255,255,0.35)' }}
            >
              18+ ADULTS ONLY
            </span>
            <h1 style={{ marginTop: '10px' }}>Age Disclaimer</h1>
            <p className="mut" style={{ marginTop: '6px', color: 'var(--ink)', lineHeight: 1.5 }}>
              This app is strictly for adults and is <b>not for under 18 years</b>. If you are over
              18 years, you can proceed to sign up or log in.
            </p>
            {under18Blocked && (
              <div
                className="alert-card warn"
                style={{ color: 'var(--warn)' }}
              >
                Access restricted. You must be over 18 years of age to enter or use this platform.
              </div>
            )}
            <button
              type="button"
              className="btn"
              style={{ marginTop: '12px' }}
              onClick={() => {
                setAgeVerified(true);
                setUnder18Blocked(false);
              }}
            >
              I am over 18 years — Proceed
            </button>
            <button
              type="button"
              className="btn ghost"
              onClick={() => setUnder18Blocked(true)}
            >
              I am under 18 years
            </button>
          </div>
        )}

        {!user && ageVerified && (
          <>
            <div className="dash-header" style={{ alignItems: 'center', marginBottom: '10px' }}>
              <div>
                <div className="dash-kicker">Welcome · 18+ Verified</div>
                <h1 style={{ margin: 0 }}>
                  Pop<span style={{ color: 'var(--acc)' }}>App</span>
                </h1>
                <div className="mut">Find a service near you, or offer yours.</div>
              </div>
            </div>
            <div className="seg">
              <button
                className={suRole === 'public' ? 'on' : ''}
                onClick={() => setSuRole('public')}
              >
                I need a service
              </button>
              <button
                className={suRole === 'provider' ? 'on' : ''}
                onClick={() => setSuRole('provider')}
              >
                I offer a service
              </button>
              {!suLogin && (
                <button
                  className={suRole === 'agency' ? 'on' : ''}
                  onClick={() => setSuRole('agency')}
                >
                  Agency
                </button>
              )}
            </div>
            <div className="form-section">
              <input
                id="un"
                className="pop-input"
                style={{ marginTop: 0 }}
                placeholder="Username"
                autoComplete="username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
              />
              <input
                id="pw"
                className="pop-input"
                type="password"
                placeholder="Password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleAuthSubmit();
                }}
              />
              <button className="btn" style={{ marginTop: '12px' }} onClick={handleAuthSubmit}>
                {suLogin ? 'Log in' : 'Create account'}
              </button>
            </div>
            <div className="mut" style={{ textAlign: 'center', marginTop: '10px' }}>
              {suLogin ? 'New here?' : 'Already have an account?'}{' '}
              <button
                className="chip"
                style={{ border: 0, background: 'transparent', color: 'var(--acc)', padding: '4px 8px', minHeight: '28px' }}
                onClick={() => setSuLogin(!suLogin)}
              >
                {suLogin ? 'Create account' : 'Log in'}
              </button>
            </div>
          </>
        )}

        {user && activeRole === 'public' && tab === 'act' && (
          <>
            <div className="dash-header">
              <div>
                <div className="dash-kicker">Orders &amp; History</div>
                <h1 style={{ margin: 0 }}>Activity</h1>
              </div>
              <span className="section-count">{activity.length}</span>
            </div>
            {activity.length ? (
              <div className="list-group">
                {activity.map((t) => (
                  <div className="row" key={t.id}>
                    <UserAvatar
                      url={resolveAvatarUrl(t.avatarUrl, t.providerUserId, avatarVersions)}
                      initials={t.i}
                    />
                    <div className="grow">
                      <b>{t.p}</b>
                      <div className="mut tabular">
                        {new Date(t.d).toLocaleDateString()} · {t.s} · {'★'.repeat(t.r)}
                      </div>
                    </div>
                    <b className="tabular">KES {t.f.toLocaleString()}</b>
                  </div>
                ))}
              </div>
            ) : (
              <div className="card">
                <div className="mut">No orders yet. Pick someone nearby and order a service.</div>
              </div>
            )}
          </>
        )}

        {user && activeRole === 'public' && tab === 'wal' && (
          <>
            <div className="dash-header">
              <div>
                <div className="dash-kicker">Private Account</div>
                <h1 style={{ margin: 0 }}>My Coin Wallet</h1>
              </div>
            </div>
            <div className="stat-card">
              <div className="mut">Private coin balance (1 Coin = KES 1)</div>
              <div className="big" style={{ fontSize: '28px', marginTop: '4px' }}>
                🪙 {(user.coinBalance ?? 0).toLocaleString()} Coins
              </div>
              <div className="mut" style={{ marginTop: '6px' }}>
                Deposit via M-Pesa for admin approval, then reward service providers with coins.
              </div>
            </div>
            <button
              className="btn"
              onClick={() => {
                setDepositAmount('100');
                setDepositModalOpen(true);
              }}
            >
              Deposit Coins (M-Pesa)
            </button>

            {myCoinTransfers.length > 0 && (
              <>
                <div className="section-head">
                  <h2>Rewards sent</h2>
                  <span className="section-count">{myCoinTransfers.length}</span>
                </div>
                <div className="list-group">
                  {myCoinTransfers.map((ct) => (
                    <div className="row" key={ct.id}>
                      <div className="grow">
                        <b>Rewarded {ct.toProviderName}</b>
                        <div className="mut tabular">
                          {ct.message ? `${ct.message} · ` : ''}
                          {new Date(ct.createdAt).toLocaleString()}
                        </div>
                      </div>
                      <b className="tabular" style={{ color: 'var(--acc)' }}>-{ct.coins} Coins</b>
                    </div>
                  ))}
                </div>
              </>
            )}

            {myDeposits.length > 0 && (
              <>
                <div className="section-head">
                  <h2>Deposit history</h2>
                  <span className="section-count">{myDeposits.length}</span>
                </div>
                <div className="list-group">
                  {myDeposits.map((dep) => (
                    <div className="row" key={dep.id}>
                      <div className="grow">
                        <b className="mono">{dep.c}</b>
                        <div className="mut tabular">{dep.t}</div>
                      </div>
                      <div style={{ textAlign: 'right' }}>
                        <b className="tabular">{dep.amount} Coins (KES {dep.amount})</b>
                        <div
                          className="mut"
                          style={{
                            fontWeight: 700,
                            textTransform: 'capitalize',
                            color:
                              dep.status === 'approved'
                                ? 'var(--ok)'
                                : dep.status === 'rejected'
                                  ? 'var(--warn)'
                                  : 'var(--mut)',
                          }}
                        >
                          {dep.status}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </>
            )}
          </>
        )}

        {user && activeRole === 'public' && tab === 'al' && (
          <>
            <div className="dash-header">
              <div>
                <div className="dash-kicker">Updates &amp; Messages</div>
                <h1 style={{ margin: 0 }}>Notifications</h1>
                <div className="mut">
                  Newcomer alerts, provider marketing promos, direct offers &amp; chats
                </div>
              </div>
            </div>
            {recentChats.length > 0 && (
              <>
                <div className="section-head">
                  <h2>Recent chats</h2>
                  <span className="section-count">{recentChats.length}</span>
                </div>
                <div className="list-group">
                  {recentChats.map((rc) => {
                    const targetProv = providers.find((p) => p.id === rc.providerId);
                    return (
                      <div className="row" key={`rc-${rc.providerId}`}>
                        <UserAvatar
                          url={resolveAvatarUrl(rc.avatarUrl, rc.providerUserId, avatarVersions)}
                          initials={rc.providerInitials}
                        />
                        <div className="grow">
                          <b>💬 {rc.providerName}</b>
                          <div className="mut" style={{ fontFamily: EMOJI_FONT_STACK }}>
                            {rc.lastMessage}
                          </div>
                        </div>
                        {targetProv && (
                          <button
                            type="button"
                            className="chip on"
                            onClick={() => handleOpenProviderChatModal(targetProv)}
                          >
                            Reply
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </>
            )}
            {incomingOffers.length > 0 && (
              <>
                <div className="section-head">
                  <h2>Direct offers</h2>
                  <span className="section-count">{incomingOffers.length}</span>
                </div>
                <div className="list-group">
                  {incomingOffers.map((off) => (
                    <div className="row" key={off.id}>
                      <UserAvatar
                        url={resolveAvatarUrl(off.provider_avatar_url, off.provider_user_id, avatarVersions)}
                        initials={off.provider_initials}
                      />
                      <div className="grow">
                        <b>
                          {off.provider_name} offered {off.service_name}
                        </b>
                        <div className="mut">{off.message}</div>
                      </div>
                      <b className="tabular">KES {off.price}</b>
                    </div>
                  ))}
                </div>
              </>
            )}
            {publicAlerts.length ? (
              <>
                <div className="section-head">
                  <h2>Alerts feed</h2>
                  <span className="section-count">{publicAlerts.length}</span>
                </div>
                <div className="list-group">
                  {publicAlerts.map((a) => {
                    const matchedProvIdx = a.provider_id
                      ? providers.findIndex((p) => p.id === a.provider_id)
                      : -1;
                    const matchedProv = matchedProvIdx >= 0 ? providers[matchedProvIdx] : null;
                    return (
                      <div className="row" key={a.id} style={{ alignItems: 'flex-start' }}>
                        <UserAvatar
                          url={resolveAvatarUrl(a.provider_avatar_url, a.provider_user_id, avatarVersions)}
                          initials={a.provider_initials}
                        />
                        <div className="grow">
                          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                            {a.alert_type === 'newcomer' && (
                              <span
                                className="badge-tag"
                                style={{ background: '#25F4EE', color: '#010101', fontSize: '10px' }}
                              >
                                NEW PROVIDER
                              </span>
                            )}
                            {a.alert_type === 'marketing' && (
                              <span
                                className="badge-tag"
                                style={{ background: '#FE2C55', color: '#FFFFFF', fontSize: '10px' }}
                              >
                                PROMO ALERT
                              </span>
                            )}
                            <b>{a.provider_name}</b>
                          </div>
                          <div style={{ marginTop: '3px', fontSize: '13.5px', lineHeight: 1.4 }}>{a.message}</div>
                          <div className="mut tabular" style={{ marginTop: '3px' }}>
                            {a.time_label}
                          </div>
                          {matchedProv && (
                            <div className="chips" style={{ marginTop: '8px' }}>
                              <button
                                type="button"
                                className="chip"
                                style={{ minHeight: '32px', padding: '4px 10px' }}
                                onClick={() => {
                                  setSelectedIndex(matchedProvIdx);
                                  setTab('home');
                                  setOverlay(null);
                                  setStage('profile');
                                }}
                              >
                                View profile
                              </button>
                              {matchedProv.subscribed && (
                                <button
                                  type="button"
                                  className="chip on"
                                  style={{ minHeight: '32px', padding: '4px 10px' }}
                                  onClick={() => handleOpenProviderChatModal(matchedProv)}
                                >
                                  💬 Chat
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </>
            ) : incomingOffers.length === 0 && recentChats.length === 0 ? (
              <div className="card">
                <div className="mut">
                  No alerts yet. New service providers and marketing promos will appear here automatically.
                </div>
              </div>
            ) : null}
          </>
        )}

        {user && activeRole === 'public' && tab === 'home' && overlay === 'chat' && currentProvider && (
          <>
            <div className="modal-head">
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0 }}>
                <button className="chip" style={{ minHeight: '32px', padding: '4px 10px' }} onClick={() => setOverlay(null)}>
                  ‹
                </button>
                <UserAvatar
                  url={resolveAvatarUrl(currentProvider.avatarUrl, currentProvider.userId, avatarVersions)}
                  initials={currentProvider.i}
                />
                <div style={{ minWidth: 0 }}>
                  <b>{currentProvider.n}</b>
                  <div className="tabular" style={{ fontSize: '12px', color: 'var(--ok)' }}>
                    {currentProvider.d} m away
                  </div>
                </div>
              </div>
            </div>
            {!currentProvider.subscribed ? (
              <div className="alert-card warn" style={{ color: 'var(--warn)' }}>
                This provider&apos;s subscription expired. Chat is unavailable until they renew.
              </div>
            ) : (
              <>
                <div style={{ display: 'flex', flexDirection: 'column', padding: '4px 0' }}>
                  {msgs.map((m, idx) => (
                    <div key={idx} className={`bub${m[0] === 'u' ? ' me' : ''}`}>
                      {m[1]}
                    </div>
                  ))}
                </div>
                <div style={{ display: 'flex', gap: '8px', alignItems: 'center', marginTop: '10px' }}>
                  <input
                    ref={msgInputRef}
                    id="msg"
                    className="pop-input"
                    style={{ marginTop: 0, flex: 1, fontFamily: EMOJI_FONT_STACK }}
                    placeholder="Message"
                    value={msgDraft}
                    onChange={(e) => setMsgDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') handleSendChat();
                    }}
                  />
                  <EmojiToggleButton
                    size={34}
                    open={directEmojiTarget === 'overlay'}
                    buttonRef={directEmojiBtnRef}
                    onToggle={() => setDirectEmojiTarget((v) => (v === 'overlay' ? null : 'overlay'))}
                  />
                  <button
                    className="btn"
                    style={{ width: '48px', marginTop: 0, fontSize: '20px' }}
                    aria-label="Send"
                    onClick={handleSendChat}
                  >
                    ↑
                  </button>
                </div>
              </>
            )}
          </>
        )}

        {user && activeRole === 'public' && tab === 'home' && overlay === 'contact' && currentProvider && (
          <>
            {!currentProvider.subscribed ? (
              <>
                <div className="alert-card warn">
                  <div className="dash-kicker">Contact locked</div>
                  <p className="mut" style={{ color: 'var(--warn)', margin: '6px 0 0' }}>
                    Provider subscription expired. Phone number, call, and WhatsApp are hidden until
                    they renew.
                  </p>
                </div>
                <button
                  className="btn ghost"
                  style={{ border: 0, color: 'var(--mut)' }}
                  onClick={() => setOverlay(null)}
                >
                  Close
                </button>
              </>
            ) : (
              <>
                <div className="card" style={{ textAlign: 'center' }}>
                  <div className="dash-kicker">{currentProvider.n}&apos;s number</div>
                  <div className="tabular" style={{ fontSize: '26px', fontWeight: 800, margin: '8px 0 2px' }}>
                    {currentProvider.ph}
                  </div>
                </div>
                <button
                  className="btn"
                  onClick={() => toast(`Calling ${currentProvider.n.split(' ')[0]}…`)}
                >
                  Call now
                </button>
                <button className="btn ghost" onClick={() => toast('Opening WhatsApp…')}>
                  WhatsApp
                </button>
                <button
                  className="btn ghost"
                  style={{ border: 0, color: 'var(--mut)' }}
                  onClick={() => setOverlay(null)}
                >
                  Close
                </button>
              </>
            )}
          </>
        )}

        {user && activeRole === 'public' && tab === 'home' && overlay === 'reward' && currentProvider && (
          <>
            <div className="modal-head">
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0 }}>
                <button className="chip" style={{ minHeight: '32px', padding: '4px 10px' }} onClick={() => setOverlay(null)}>
                  ‹
                </button>
                <UserAvatar
                  url={resolveAvatarUrl(currentProvider.avatarUrl, currentProvider.userId, avatarVersions)}
                  initials={currentProvider.i}
                />
                <div className="grow">
                  <b>Reward {currentProvider.n}</b>
                  <div className="mut">1 Coin = KES 1 · Instant credit to provider</div>
                </div>
              </div>
            </div>

            <div className="stat-card">
              <div className="mut">Your private coin wallet</div>
              <div className="big" style={{ fontSize: '24px' }}>
                🪙 {(user.coinBalance ?? 0).toLocaleString()} Coins
              </div>
            </div>

            {(user.coinBalance ?? 0) <= 0 ? (
              <div className="alert-card warn">
                <b style={{ color: 'var(--warn)' }}>No coins in your wallet</b>
                <div className="mut" style={{ marginTop: '4px' }}>
                  You cannot reward a service provider without coins. Deposit money via M-Pesa in
                  your Wallet and wait for admin approval.
                </div>
                <button
                  className="btn sm"
                  style={{ marginTop: '10px' }}
                  onClick={() => {
                    setOverlay(null);
                    setStage('home');
                    setTab('wal');
                  }}
                >
                  Go to Wallet &amp; Deposit
                </button>
              </div>
            ) : (
              <>
                <div className="mut" style={{ marginTop: '12px', fontWeight: 600 }}>
                  Click a coin amount to reward:
                </div>
                <div className="chips">
                  {[10, 20, 50, 100, 250, 500].map((amt) => {
                    const disabled = amt > (user.coinBalance ?? 0);
                    return (
                      <button
                        key={amt}
                        type="button"
                        disabled={disabled}
                        className={`chip${Number(rewardCoins) === amt ? ' on' : ''}`}
                        style={disabled ? { opacity: 0.4, cursor: 'not-allowed' } : undefined}
                        onClick={() => setRewardCoins(String(amt))}
                      >
                        🪙 {amt}
                      </button>
                    );
                  })}
                </div>
                <input
                  className="pop-input tabular"
                  type="number"
                  inputMode="numeric"
                  placeholder="Custom coin amount"
                  value={rewardCoins}
                  onChange={(e) => setRewardCoins(e.target.value)}
                />
                <input
                  className="pop-input"
                  placeholder="Optional gift note"
                  value={rewardMessage}
                  onChange={(e) => setRewardMessage(e.target.value)}
                />
                <button
                  className="btn"
                  disabled={
                    !Number(rewardCoins) ||
                    Number(rewardCoins) < 1 ||
                    Number(rewardCoins) > (user.coinBalance ?? 0)
                  }
                  style={
                    !Number(rewardCoins) ||
                    Number(rewardCoins) < 1 ||
                    Number(rewardCoins) > (user.coinBalance ?? 0)
                      ? { opacity: 0.5 }
                      : undefined
                  }
                  onClick={handleSendReward}
                >
                  Send {Math.max(0, Math.floor(Number(rewardCoins) || 0))} Coins
                </button>
              </>
            )}
          </>
        )}

        {user && activeRole === 'public' && tab === 'home' && overlay === 'live_show' && currentProvider && (
          <>
            <div className="modal-head">
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0 }}>
                <button className="chip" style={{ minHeight: '32px', padding: '4px 10px' }} onClick={() => setOverlay(null)}>
                  ‹
                </button>
                <UserAvatar
                  url={resolveAvatarUrl(currentProvider.avatarUrl, currentProvider.userId, avatarVersions)}
                  initials={currentProvider.i}
                />
                <div className="grow">
                  <b>{currentProvider.n} · Live Cum Show</b>
                  <div className="mut">50 Coins / min · Private external video link</div>
                </div>
              </div>
            </div>

            <div className="stat-card">
              <div className="mut">Your private coin wallet</div>
              <div className="big" style={{ fontSize: '24px' }}>
                🪙 {(user.coinBalance ?? 0).toLocaleString()} Coins
              </div>
            </div>

            {currentProvider.liveShowUnlocked &&
            currentProvider.liveShowExpiresAt &&
            currentProvider.liveShowExpiresAt > showClockNow &&
            isSafeExternalHttpUrl(currentProvider.liveShowUrl) ? (
              <>
                <div className="alert-card ok">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <b style={{ color: 'var(--ok)' }}>Live Show Link Unlocked</b>
                    <span className="mut mono">
                      {(() => {
                        const sec = Math.max(
                          0,
                          Math.ceil((currentProvider.liveShowExpiresAt - showClockNow) / 1000)
                        );
                        const mm = Math.floor(sec / 60);
                        const ss = String(sec % 60).padStart(2, '0');
                        return `${mm}:${ss} left`;
                      })()}
                    </span>
                  </div>
                  <div
                    className="mut"
                    style={{ marginTop: '6px', wordBreak: 'break-all', color: 'var(--ink)' }}
                  >
                    {currentProvider.liveShowUrl}
                  </div>
                </div>
                <a
                  className="btn"
                  href={currentProvider.liveShowUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  style={{ textDecoration: 'none' }}
                >
                  Watch Live Show / Video ↗
                </a>
                {(user.coinBalance ?? 0) < 50 ? (
                  <div className="alert-card warn">
                    <b style={{ color: 'var(--warn)' }}>
                      {(user.coinBalance ?? 0) <= 0
                        ? 'Wallet is 0 Coins'
                        : 'Need 50 Coins to add +1 min'}
                    </b>
                    <div className="mut" style={{ marginTop: '4px' }}>
                      Top up or deposit funds in your Wallet to add more viewing minutes.
                    </div>
                    <button
                      className="btn sm"
                      style={{ marginTop: '8px' }}
                      onClick={() => {
                        setOverlay(null);
                        setStage('home');
                        setTab('wal');
                      }}
                    >
                      Go to Wallet &amp; Deposit
                    </button>
                  </div>
                ) : (
                  <button
                    className="btn ghost sm"
                    style={{ marginTop: '8px' }}
                    onClick={() => handlePayLiveShow(1)}
                  >
                    Pay 50 Coins (+1 min)
                  </button>
                )}
              </>
            ) : (
              <>
                <div className="mut" style={{ marginTop: '12px' }}>
                  Rate: <b>50 Coins per minute</b> (deducted from your private wallet). Choose minutes
                  to unlock the external video link:
                </div>
                <div className="chips">
                  {[1, 2, 5].map((mins) => (
                    <button
                      key={mins}
                      type="button"
                      className={`chip${liveShowMinutes === mins ? ' on' : ''}`}
                      onClick={() => setLiveShowMinutes(mins)}
                    >
                      {mins} min · {mins * 50} Coins
                    </button>
                  ))}
                </div>
                {(user.coinBalance ?? 0) < liveShowMinutes * 50 ? (
                  <div className="alert-card warn">
                    <b style={{ color: 'var(--warn)' }}>
                      Need {liveShowMinutes * 50} Coins in your wallet
                    </b>
                    <div className="mut" style={{ marginTop: '4px' }}>
                      You currently have {user.coinBalance ?? 0} Coins. Deposit via M-Pesa in your
                      Wallet first.
                    </div>
                    <button
                      className="btn sm"
                      style={{ marginTop: '10px' }}
                      onClick={() => {
                        setOverlay(null);
                        setStage('home');
                        setTab('wal');
                      }}
                    >
                      Go to Wallet &amp; Deposit
                    </button>
                  </div>
                ) : (
                  <button
                    className="btn"
                    onClick={() => handlePayLiveShow(liveShowMinutes)}
                  >
                    Pay {liveShowMinutes * 50} Coins &amp; Show Link
                  </button>
                )}
              </>
            )}
          </>
        )}

        {user && activeRole === 'public' && tab === 'home' && !overlay && stage === 'home' && (
          <>
            <div className="dash-header" style={{ flexDirection: 'column', gap: '10px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', width: '100%', gap: '10px' }}>
                <div className="grow">
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                    <h1 style={{ margin: 0 }}>Nearby</h1>
                    <StarSummaryBadge count={user.starCount ?? 0} />
                  </div>
                  <div className="mut">Service providers within 100 m</div>
                </div>
                <button className="chip" onClick={() => setAgencyListOpen(true)} title="Agency directory">
                  🏢 Agency ({agencies.length})
                </button>
              </div>
              <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', width: '100%' }}>
                <button
                  className={`chip${publicSettingsOpen ? ' on' : ''}`}
                  onClick={() => setPublicSettingsOpen((v) => !v)}
                  title="Show or hide map & privacy settings"
                >
                  ⚙️ Settings
                </button>
                <button
                  className={`chip${user.discreet || user.invisible ? ' on' : ''}`}
                  onClick={() => handleSavePublicSettings({ appearOnMap: Boolean(user.discreet || user.invisible) })}
                  title="Choose to appear on the map or stay discreet"
                >
                  {user.discreet || user.invisible ? '🕵️ Discreet' : '👁 On Map'}
                </button>
                <button
                  className={`chip${user.locationOn ? ' on' : ''}`}
                  onClick={() => handleToggleLocation(!user.locationOn)}
                >
                  {user.locationOn ? '📍 Location On' : '📍 Location Off'}
                </button>
              </div>
            </div>

            {publicSettingsOpen && (
              <>
                {renderProfilePhotoSection()}
                <div className="form-section" style={{ marginTop: 0, marginBottom: '10px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <div className="form-section-title" style={{ marginBottom: 0 }}>My map &amp; privacy settings</div>
                    <span className="section-count">100 m pairing</span>
                  </div>
                  {mapStatus?.eligible && (
                    <div
                      className="mut"
                      style={{
                        marginTop: '8px',
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: '8px',
                      }}
                    >
                      <span>
                        Public map pin:{' '}
                        {mapStatus.active
                          ? `active until ${new Date(mapStatus.expiresAt || 0).toLocaleDateString()}`
                          : 'expired. Renew to appear on the map again'}
                      </span>
                      <button type="button" className="chip" onClick={handleRenewMap}>
                        Renew{mapStatus.renewCost ? ` (${mapStatus.renewCost})` : ''}
                      </button>
                    </div>
                  )}
                  <div className="chips">
                    <button
                      type="button"
                      className={`chip${!user.discreet && !user.invisible ? ' on' : ''}`}
                      onClick={() => handleSavePublicSettings({ appearOnMap: true })}
                    >
                      Appear on map
                    </button>
                    <button
                      type="button"
                      className={`chip${user.discreet || user.invisible ? ' on' : ''}`}
                      onClick={() => handleSavePublicSettings({ discreet: true })}
                    >
                      Be discreet
                    </button>
                    <button
                      type="button"
                      className={`chip${user.revealPhone ? ' on' : ''}`}
                      onClick={() =>
                        handleSavePublicSettings({
                          revealPhone: !user.revealPhone,
                          phone: publicPhoneDraft,
                        })
                      }
                    >
                      {user.revealPhone ? '📞 Phone revealed' : '🔒 Hide phone'}
                    </button>
                  </div>
                  <input
                    className="pop-input"
                    style={{ marginTop: '10px' }}
                    placeholder="Service you want (e.g. Massage, Barber, Braids)"
                    value={publicWantedServiceDraft}
                    onChange={(e) => setPublicWantedServiceDraft(e.target.value)}
                  />
                  <div style={{ display: 'flex', gap: '8px', marginTop: '8px', alignItems: 'center' }}>
                    <input
                      className="pop-input tabular"
                      type="number"
                      inputMode="numeric"
                      style={{ marginTop: 0, flex: 1 }}
                      placeholder="Proposed price (KES)"
                      value={publicProposedPriceDraft}
                      onChange={(e) => setPublicProposedPriceDraft(e.target.value)}
                    />
                    <input
                      className="pop-input tabular"
                      type="tel"
                      style={{ marginTop: 0, flex: 1.3 }}
                      placeholder="Phone (optional, e.g. +254 7...)"
                      value={publicPhoneDraft}
                      onChange={(e) => setPublicPhoneDraft(e.target.value)}
                    />
                  </div>
                  <button
                    type="button"
                    className="btn sm"
                    style={{ marginTop: '10px' }}
                    onClick={handleSaveAndShowProviders}
                  >
                    Save &amp; view service providers
                  </button>
                </div>
              </>
            )}

            {geoError && (
              <div className="alert-card warn">
                <b style={{ color: 'var(--warn)' }}>Location needed</b>
                <div className="mut" style={{ marginTop: '4px' }}>
                  {geoError}
                </div>
              </div>
            )}

            {(user.discreet || user.invisible) && (
              <div className="alert-card ok" style={{ padding: '9px 12px', marginTop: '8px' }}>
                <div className="mut" style={{ color: 'var(--ok)' }}>
                  Discreet mode is on — you are hidden from providers&apos; maps, while still seeing providers within 100 m.
                </div>
              </div>
            )}

            {!user.locationOn ? (
              <div className="card" style={{ marginTop: '10px' }}>
                <b>Switch on phone location</b>
                <p className="mut" style={{ margin: '6px 0 0' }}>
                  Turn on phone location so the system automatically pairs you with service providers
                  within a 100 m radius on the map and list below.
                </p>
                <button className="btn" onClick={() => handleToggleLocation(true)}>
                  Switch on phone location
                </button>
              </div>
            ) : (
              <>
                <input
                  className="pop-input"
                  style={{ marginTop: '4px' }}
                  placeholder="Search a service, e.g. barber"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
                <div id="pl" className="list-group" style={{ marginTop: '10px' }}>
                  {filteredProviders.map((p) => {
                    const idx = providers.findIndex((x) => x.id === p.id);
                    return (
                      <button key={p.id} className="row" onClick={() => handlePickProvider(idx)}>
                        <UserAvatar
                          url={resolveAvatarUrl(p.avatarUrl, p.userId, avatarVersions)}
                          initials={p.i}
                        />
                        <div className="grow">
                          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                            <span className={`pop-role-chip ${p.kind === 'agency' ? 'ag' : 'sp'}`}>
                              {p.kind === 'agency' ? 'AG' : 'SP'}
                            </span>
                            <b>{p.n}</b>
                          </div>
                          <div className="mut tabular">
                            {p.t} · {p.d} m away · {p.photoCount} photos
                          </div>
                          {(p.vipBadge || p.bdsmBadge || (p.hasLiveShow && p.subscribed)) && (
                            <div className="corner-badges" style={{ justifyContent: 'flex-start', marginTop: '4px' }}>
                              {p.vipBadge && <span className="badge-tag badge-vip">VIP</span>}
                              {p.bdsmBadge && <span className="badge-tag badge-bdsm">BDSM</span>}
                              {p.hasLiveShow && p.subscribed && (
                                <span className="badge-tag badge-live-show">● LIVE CUM SHOW</span>
                              )}
                            </div>
                          )}
                        </div>
                        <div style={{ textAlign: 'right', flexShrink: 0 }}>
                          <div className="price">KES {p.sv[0]?.[1] ?? 500}</div>
                          <div
                            className="mut"
                            style={{ fontWeight: 700, color: p.subscribed && p.live ? 'var(--ok)' : 'var(--warn)' }}
                          >
                            {!p.subscribed ? 'Expired' : p.live ? 'Live' : 'Offline'}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                  {filteredAgencies.map((a) => {
                    const agPhoto = resolveAvatarUrl(a.avatarUrl, a.userId, avatarVersions) || a.thumbnail;
                    return (
                    <button key={`ag-${a.id}`} className="row" onClick={() => setAgencyProfileId(a.id)}>
                      {agPhoto ? (
                        <img
                          src={agPhoto}
                          alt={a.name}
                          loading="lazy"
                          style={{ width: '42px', height: '42px', objectFit: 'cover', borderRadius: '50%', flexShrink: 0, border: '1px solid rgba(255,255,255,0.1)' }}
                        />
                      ) : (
                        <div className="av" style={{ background: '#2563EB', color: '#FFFFFF' }}>
                          {a.name.slice(0, 2).toUpperCase()}
                        </div>
                      )}
                      <div className="grow">
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                          <span className="pop-role-chip ag">AG</span>
                          <b>{a.name}</b>
                          <span
                            className="badge-tag"
                            style={{ background: '#2563EB', color: '#FFFFFF', border: '1px solid rgba(255,255,255,0.35)' }}
                          >
                            ● Agency
                          </span>
                        </div>
                        <div className="mut">
                          {a.address ? `${a.address}, ` : ''}
                          {a.city}, {a.country}
                        </div>
                        <div className="mut" style={{ marginTop: '2px' }}>
                          {a.description.slice(0, 70)}
                          {a.description.length > 70 ? '…' : ''}
                        </div>
                      </div>
                      <div style={{ textAlign: 'right', flexShrink: 0 }}>
                        <div className="mut tabular" style={{ color: '#60A5FA', fontWeight: 700 }}>
                          📞 {a.phone}
                        </div>
                        <div className="mut">Profile ›</div>
                      </div>
                    </button>
                    );
                  })}
                  {filteredProviders.length === 0 && filteredAgencies.length === 0 && (
                    <div className="mut" style={{ padding: '12px 2px', textAlign: 'center' }}>
                      No one matches. Try another service.
                    </div>
                  )}
                </div>
              </>
            )}

            {agencies.length > 0 && (
              <div style={{ marginTop: '14px' }}>
                <div className="section-head" style={{ marginTop: '4px' }}>
                  <h2>Agency</h2>
                  <button type="button" className="chip" style={{ minHeight: '30px', padding: '4px 10px' }} onClick={() => setAgencyListOpen(true)}>
                    View all ({agencies.length})
                  </button>
                </div>
                {agencies.map((a) => (
                  <div key={a.id} className="card" style={{ marginTop: '8px' }}>
                    <button
                      type="button"
                      style={{
                        display: 'flex',
                        gap: '12px',
                        width: '100%',
                        textAlign: 'left',
                        background: 'transparent',
                        border: 0,
                        color: 'inherit',
                        padding: 0,
                        cursor: 'pointer',
                      }}
                      onClick={() => setAgencyProfileId(a.id)}
                    >
                      {a.thumbnail && (
                        <img
                          src={a.thumbnail}
                          alt={a.name}
                          loading="lazy"
                          style={{
                            width: '56px',
                            height: '56px',
                            objectFit: 'cover',
                            borderRadius: '12px',
                            flexShrink: 0,
                            border: '1px solid rgba(255,255,255,0.1)',
                          }}
                        />
                      )}
                      <span style={{ minWidth: 0 }}>
                        <b>{a.name}</b>
                        <span className="mut" style={{ display: 'block' }}>
                          {a.address ? `${a.address}, ` : ''}
                          {a.city}, {a.country}
                        </span>
                        <span style={{ display: 'block', fontSize: '12.5px', marginTop: '3px', color: 'rgba(255,255,255,0.86)' }}>
                          {a.description.slice(0, 90)}
                          {a.description.length > 90 ? '…' : ''}
                        </span>
                        <span className="mut tabular" style={{ display: 'block', marginTop: '3px' }}>
                          📞 {a.phone}
                        </span>
                      </span>
                    </button>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '8px', marginTop: '10px' }}>
                      <a
                        className="btn sm"
                        href={`tel:${a.phone.replace(/[^\d+]/g, '')}`}
                        style={{ textDecoration: 'none', marginTop: 0 }}
                      >
                        📞 Call
                      </a>
                      <a
                        className="btn ghost sm"
                        href={`https://wa.me/${a.whatsapp.replace(/\D/g, '')}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        style={{ textDecoration: 'none', marginTop: 0 }}
                      >
                        💬 WhatsApp
                      </a>
                      <button
                        type="button"
                        className="btn ghost sm"
                        style={{ marginTop: 0 }}
                        onClick={() => handleOpenAgencyChat(a)}
                      >
                        ✉️ Chat
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </>
        )}

        {user &&
          activeRole === 'public' &&
          tab === 'home' &&
          !overlay &&
          stage === 'profile' &&
          currentProvider && (
            <>
              <div className="modal-head">
                <button className="chip" style={{ minHeight: '32px', padding: '4px 12px' }} onClick={() => setStage('home')}>
                  ‹ Back
                </button>
                {(currentProvider.vipBadge ||
                  currentProvider.bdsmBadge ||
                  (currentProvider.hasLiveShow && currentProvider.subscribed)) && (
                  <div className="corner-badges">
                    {currentProvider.vipBadge && <span className="badge-tag badge-vip">VIP</span>}
                    {currentProvider.bdsmBadge && <span className="badge-tag badge-bdsm">BDSM</span>}
                    {currentProvider.hasLiveShow && currentProvider.subscribed && (
                      <button
                        type="button"
                        className="badge-tag badge-live-show"
                        onClick={() => {
                          setLiveShowMinutes(1);
                          setOverlay('live_show');
                        }}
                      >
                        ● LIVE CUM SHOW
                      </button>
                    )}
                  </div>
                )}
              </div>
              <div style={{ textAlign: 'center' }}>
                <UserAvatar
                  url={resolveAvatarUrl(currentProvider.avatarUrl, currentProvider.userId, avatarVersions)}
                  initials={currentProvider.i}
                  className="av big"
                />
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px', flexWrap: 'wrap' }}>
                  <span className="pop-role-chip sp">SP</span>
                  <h1 style={{ margin: 0 }}>{currentProvider.n}</h1>
                </div>
                <div style={{ display: 'flex', justifyContent: 'center', margin: '6px 0' }}>
                  <StarButton
                    count={currentProvider.starCount ?? 0}
                    starred={starredAccountIds.includes(providerAccountKey(currentProvider.id))}
                    disabled={Boolean(myProviderProfile && myProviderProfile.id === currentProvider.id)}
                    onClick={() => handleToggleStar(providerAccountKey(currentProvider.id))}
                  />
                </div>
                <div className="mut tabular">
                  {currentProvider.t} · {currentProvider.d} m away ·{' '}
                  <span style={{ fontWeight: 700, color: currentProvider.subscribed && currentProvider.live ? 'var(--ok)' : 'var(--warn)' }}>
                    {!currentProvider.subscribed
                      ? 'Subscription expired'
                      : currentProvider.live
                        ? 'Live now'
                        : 'Offline'}
                  </span>
                </div>
                <div className="mut" style={{ marginTop: '4px' }}>
                  {[
                    currentProvider.age ? `Age ${currentProvider.age}` : null,
                    typeof currentProvider.weightKg === 'number' && currentProvider.weightKg > 0
                      ? `Weight: ${currentProvider.weightKg} kg`
                      : null,
                    currentProvider.tribeOrRace || null,
                    currentProvider.gender,
                    currentProvider.sexualOrientation,
                    currentProvider.county,
                    currentProvider.serviceMode,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </div>
                <div className="mut" style={{ marginTop: '3px' }}>
                  Cities/Estates:{' '}
                  {currentProvider.citiesEstates?.length
                    ? currentProvider.citiesEstates.join(', ')
                    : currentProvider.city || currentProvider.location}
                </div>
                <p style={{ margin: '10px auto', maxWidth: '320px', lineHeight: 1.5, fontSize: '13.5px', color: 'rgba(255,255,255,0.9)' }}>
                  {currentProvider.about || currentProvider.bio}
                </p>
              </div>

              {currentProvider.photos.length > 0 && (
                <div className="card" style={{ marginTop: '10px' }}>
                  <div className="dash-kicker">Photos ({currentProvider.photos.length})</div>
                  <div className="photo-grid">
                    {currentProvider.photos.map((phItem) => (
                      <div className="photo-tile" key={phItem.id}>
                        <img src={phItem.url} alt={phItem.caption || currentProvider.t} />
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="grid">
                <div className="stat-card">
                  <div className="mut">Followers</div>
                  <div className="big">{currentProvider.f}</div>
                </div>
                <div className="stat-card">
                  <div className="mut">Likes</div>
                  <div className="big">♥ {currentProvider.l}</div>
                </div>
              </div>
              <div className="grid">
                <button
                  className="btn ghost sm"
                  style={
                    followedIds.includes(currentProvider.id)
                      ? { background: 'var(--acc)', color: 'var(--onacc)', borderColor: 'var(--acc)' }
                      : { color: 'var(--acc)', borderColor: 'var(--acc)' }
                  }
                  onClick={() => handleToggleFollow(currentProvider.id)}
                >
                  {followedIds.includes(currentProvider.id) ? 'Following' : '+ Follow'}
                </button>
                <button
                  className="btn ghost sm"
                  onClick={() => handleToggleLike(currentProvider.id)}
                >
                  {likedIds.includes(currentProvider.id) ? 'Liked' : 'Like'}
                </button>
              </div>

              {currentProvider.sv.length > 0 && (
                <div className="card" style={{ marginTop: '10px' }}>
                  <div className="dash-kicker" style={{ marginBottom: '6px' }}>
                    SERVICES &amp; PRICES (PAY PROVIDER DIRECTLY)
                  </div>
                  {(currentProvider.outcallPrice || currentProvider.incallPrice) && (
                    <div
                      className="tabular"
                      style={{
                        display: 'flex',
                        gap: '12px',
                        padding: '4px 0 8px',
                        borderBottom: '1px solid rgba(255,255,255,0.07)',
                        marginBottom: '6px',
                        fontSize: '13px',
                      }}
                    >
                      {(currentProvider.serviceMode === 'Outcall' ||
                        currentProvider.serviceMode === 'Both') &&
                        currentProvider.outcallPrice && (
                          <span>
                            Outcall: <b>KES {currentProvider.outcallPrice.toLocaleString()}</b>
                          </span>
                        )}
                      {(currentProvider.serviceMode === 'Incall' ||
                        currentProvider.serviceMode === 'Both') &&
                        currentProvider.incallPrice && (
                          <span>
                            Incall: <b>KES {currentProvider.incallPrice.toLocaleString()}</b>
                          </span>
                        )}
                    </div>
                  )}
                  {currentProvider.sv.map((sItem) => (
                    <div
                      key={sItem[0]}
                      style={{ display: 'flex', justifyContent: 'space-between', padding: '5px 0', fontSize: '13.5px' }}
                    >
                      <span>{sItem[0]}</span>
                      <b className="tabular">KES {sItem[1].toLocaleString()}</b>
                    </div>
                  ))}
                </div>
              )}

              {!currentProvider.subscribed ? (
                <div
                  className="alert-card warn"
                  style={{ color: 'var(--warn)', textAlign: 'center' }}
                >
                  Subscription expired. Contact, WhatsApp, and chat are unavailable until the
                  provider renews.
                </div>
              ) : (
                <div className="grid">
                  <button
                    className="btn sm"
                    style={{ flex: 2, marginTop: 0 }}
                    onClick={() => {
                      setServiceIndex(0);
                      setMode(currentProvider.serviceMode === 'Incall' ? 'incall' : 'outcall');
                      setStage('order');
                    }}
                  >
                    Order
                  </button>
                  <button className="btn ghost sm" style={{ marginTop: 0 }} onClick={handleOpenChat}>
                    Chat
                  </button>
                  <button
                    className="btn ghost sm"
                    style={{ marginTop: 0 }}
                    onClick={() => setOverlay('contact')}
                  >
                    Call
                  </button>
                </div>
              )}

              <button
                className="btn ghost sm"
                style={{ borderColor: 'rgba(254, 44, 85, 0.5)', color: 'var(--acc)', marginTop: '10px' }}
                onClick={() => setOverlay('reward')}
              >
                🎁 Reward this service provider
              </button>

              <div className="chips" style={{ justifyContent: 'center', marginTop: '10px' }}>
                <button
                  className="chip"
                  style={{ border: 0, background: 'transparent', color: 'var(--mut)' }}
                  onClick={() => handleFlagProvider(currentProvider.id, 'block')}
                >
                  Block
                </button>
                <button
                  className="chip"
                  style={{ border: 0, background: 'transparent', color: 'var(--mut)' }}
                  onClick={() => handleFlagProvider(currentProvider.id, 'report')}
                >
                  Report
                </button>
              </div>
            </>
          )}

        {user &&
          activeRole === 'public' &&
          tab === 'home' &&
          !overlay &&
          stage === 'order' &&
          currentProvider && (
            <>
              <div className="modal-head">
                <button className="chip" style={{ minHeight: '32px', padding: '4px 12px' }} onClick={() => setStage('profile')}>
                  ‹ Back
                </button>
                <div className="dash-kicker" style={{ margin: 0 }}>Confirm Order</div>
              </div>
              <div className="row" style={{ border: 0, padding: '2px 0 8px' }}>
                <UserAvatar
                  url={resolveAvatarUrl(currentProvider.avatarUrl, currentProvider.userId, avatarVersions)}
                  initials={currentProvider.i}
                />
                <div className="grow">
                  <b>{currentProvider.n}</b>
                  <div className="mut tabular">
                    {currentProvider.t} · {currentProvider.d} m away
                  </div>
                </div>
              </div>
              {currentProvider.sv.map((x, i) => (
                <button
                  key={x[0]}
                  className={`ride${i === serviceIndex ? ' sel' : ''}`}
                  onClick={() => setServiceIndex(i)}
                >
                  <div className="grow">
                    <b>{x[0]}</b>
                  </div>
                  <div className="price">KES {x[1].toLocaleString()}</div>
                </button>
              ))}
              <div className="chips" style={{ marginTop: '10px' }}>
                {(currentProvider.serviceMode === 'Outcall' ||
                  currentProvider.serviceMode === 'Both' ||
                  currentProvider.serviceMode !== 'Incall') && (
                  <button
                    className={`chip${mode === 'outcall' ? ' on' : ''}`}
                    onClick={() => setMode('outcall')}
                  >
                    Outcall
                    {currentProvider.outcallPrice ? ` · KES ${currentProvider.outcallPrice}` : ''}
                  </button>
                )}
                {(currentProvider.serviceMode === 'Incall' ||
                  currentProvider.serviceMode === 'Both') && (
                  <button
                    className={`chip${mode === 'incall' ? ' on' : ''}`}
                    onClick={() => setMode('incall')}
                  >
                    Incall
                    {currentProvider.incallPrice ? ` · KES ${currentProvider.incallPrice}` : ''}
                  </button>
                )}
              </div>
              <div className="chips">
                {(['Cash', 'M-Pesa'] as const).map((pMethod) => (
                  <button
                    key={pMethod}
                    className={`chip${pay === pMethod ? ' on' : ''}`}
                    onClick={() => setPay(pMethod)}
                  >
                    {pMethod}
                  </button>
                ))}
              </div>
              <div className="mut" style={{ marginTop: '8px' }}>
                You pay the provider directly outside the platform.
              </div>
              <button className="btn" onClick={handleRequestOrder}>
                Order {currentProvider.n.split(' ')[0]}
              </button>
            </>
          )}

        {user &&
          activeRole === 'public' &&
          tab === 'home' &&
          !overlay &&
          stage === 'search' &&
          currentProvider && (
            <div className="card">
              <div className="dash-kicker">Dispatching Request</div>
              <h2 style={{ marginTop: '4px' }}>Contacting {currentProvider.n.split(' ')[0]}…</h2>
              <p className="mut" style={{ marginTop: '4px' }}>Waiting for them to accept your order.</p>
              <div className="bar">
                <i style={{ width: '100%' }} />
              </div>
              <button className="btn ghost sm" onClick={handleCancelOrEndOrder}>
                Cancel order
              </button>
            </div>
          )}

        {user &&
          activeRole === 'public' &&
          tab === 'home' &&
          !overlay &&
          (stage === 'arrive' || stage === 'serve') &&
          currentProvider && (
            <div className="card">
              <div className="dash-kicker">{stage === 'arrive' ? 'En Route' : 'Active Session'}</div>
              <h2 style={{ marginTop: '4px' }}>
                {stage === 'arrive' ? (
                  <>
                    {mode === 'outcall'
                      ? `${currentProvider.n.split(' ')[0]} is on the way (Outcall) · `
                      : `Head to ${currentProvider.n.split(' ')[0]} (Incall) · `}
                    <span id="eta" className="tabular">{etaText || `${etaMin} min`}</span>
                  </>
                ) : (
                  'Service in progress'
                )}
              </h2>
              <div className="mut tabular" style={{ marginTop: '4px' }}>
                {currentProvider.t} · {selectedServiceName} ({mode === 'incall' ? 'Incall' : 'Outcall'}) · KES{' '}
                {selectedPrice} · pay the provider directly
              </div>
              {stage === 'arrive' && (
                <div className="mut" style={{ fontSize: '11px', marginTop: '2px' }}>
                  Turn-by-turn street route preview coming soon
                </div>
              )}
              <div className="bar">
                <i id="tb" style={{ width: stage === 'serve' ? `${serveProgress}%` : '0%' }} />
              </div>
              <div className="grid">
                <button className="btn ghost sm" onClick={handleOpenChat}>
                  Chat
                </button>
                <button className="btn ghost sm" onClick={() => setOverlay('contact')}>
                  Call
                </button>
                <button
                  className="btn ghost sm"
                  style={{ color: 'var(--warn)', borderColor: 'rgba(254, 44, 85, 0.35)' }}
                  onClick={handleCancelOrEndOrder}
                >
                  {stage === 'arrive' ? 'Cancel' : 'End'}
                </button>
              </div>
            </div>
          )}

        {user &&
          activeRole === 'public' &&
          tab === 'home' &&
          !overlay &&
          stage === 'done' &&
          currentProvider && (
            <div className="card">
              <div className="dash-kicker" style={{ textAlign: 'center' }}>Receipt &amp; Rating</div>
              <h1 style={{ textAlign: 'center', marginTop: '4px' }}>All done</h1>
              <div className="mut" style={{ textAlign: 'center' }}>
                {currentProvider.n} · {selectedServiceName}
              </div>
              <div
                className="tabular"
                style={{
                  textAlign: 'center',
                  fontSize: '30px',
                  fontWeight: 800,
                  margin: '10px 0 4px',
                }}
              >
                KES {selectedPrice + tip}
              </div>
              <div className="mut" style={{ textAlign: 'center' }}>
                Pay {currentProvider.n.split(' ')[0]} directly · {pay}
              </div>
              <div className="stars">
                {[1, 2, 3, 4, 5].map((i) => (
                  <button
                    key={i}
                    className={i <= rate ? 'on' : ''}
                    aria-label={`${i} stars`}
                    onClick={() => setRate(i)}
                  >
                    ★
                  </button>
                ))}
              </div>
              <div className="chips" style={{ justifyContent: 'center' }}>
                {[0, 20, 50, 100].map((tAmt) => (
                  <button
                    key={tAmt}
                    className={`chip${tip === tAmt ? ' on' : ''}`}
                    onClick={() => setTip(tAmt)}
                  >
                    {tAmt ? `+KES ${tAmt}` : 'No tip'}
                  </button>
                ))}
              </div>
              <button className="btn" style={{ marginTop: '14px' }} onClick={handleSaveJob}>
                Done
              </button>
            </div>
          )}

        {activeRole === 'provider' && (!myProviderProfile || editingProviderProfile) && (
          <>
            <div className="dash-header">
              <div className="grow">
                <div className="dash-kicker">
                  {editingProviderProfile ? 'Edit Profile' : 'Provider Onboarding'}
                </div>
                <h1 style={{ margin: 0 }}>
                  {editingProviderProfile ? 'Update your profile' : 'Set up your profile'}
                </h1>
                <div className="mut">
                  {editingProviderProfile
                    ? 'Update your details, Weight (KG), and services below.'
                    : 'Fill what you want and click Save profile & go to Wallet directly (no blocking).'}
                </div>
              </div>
              {editingProviderProfile && (
                <button
                  type="button"
                  className="chip"
                  onClick={() => setEditingProviderProfile(false)}
                >
                  Cancel
                </button>
              )}
            </div>

            {renderProfilePhotoSection()}

            <div className="form-section" style={{ marginTop: 0 }}>
              <div className="form-section-title">Basic Identity</div>
              <input
                id="pn"
                className="pop-input"
                style={{ marginTop: '4px' }}
                placeholder="Nickname or real name"
                value={pn}
                onChange={(e) => setPn(e.target.value)}
              />
              <div className="grid" style={{ marginTop: '8px' }}>
                <input
                  id="provider-age"
                  className="pop-input tabular"
                  style={{ marginTop: 0 }}
                  type="number"
                  inputMode="numeric"
                  min={18}
                  max={99}
                  placeholder="Age (18+)"
                  value={providerAge}
                  onChange={(e) => setProviderAge(e.target.value)}
                />
                <input
                  id="provider-weight"
                  className="pop-input tabular"
                  style={{ marginTop: 0 }}
                  type="number"
                  inputMode="decimal"
                  min={1}
                  max={500}
                  step="0.1"
                  placeholder="Weight (KG)"
                  value={providerWeight}
                  onChange={(e) => setProviderWeight(e.target.value)}
                />
              </div>
              <input
                id="provider-tribe-race"
                className="pop-input"
                style={{ marginTop: '8px' }}
                maxLength={60}
                placeholder="Tribe or race (e.g. Kikuyu, Mixed)"
                value={providerTribeOrRace}
                onChange={(e) => setProviderTribeOrRace(e.target.value)}
              />
              <textarea
                id="about"
                className="pop-textarea"
                maxLength={500}
                placeholder="About me (500 characters max)"
                value={about}
                onChange={(e) => setAbout(e.target.value.slice(0, 500))}
              />
              <div className="mut tabular" style={{ textAlign: 'right', fontSize: '11px', marginTop: '3px' }}>
                {about.length}/500
              </div>
              <div className="grid" style={{ marginTop: '6px' }}>
                <select
                  id="gender"
                  className="pop-select"
                  style={{ marginTop: 0 }}
                  aria-label="Gender"
                  value={gender}
                  onChange={(e) => setGender(e.target.value)}
                >
                  {GENDER_OPTIONS.map((gOpt) => (
                    <option key={gOpt} value={gOpt}>
                      Gender: {gOpt}
                    </option>
                  ))}
                </select>
                <select
                  id="orientation"
                  className="pop-select"
                  style={{ marginTop: 0 }}
                  aria-label="Sexual orientation"
                  value={sexualOrientation}
                  onChange={(e) => setSexualOrientation(e.target.value)}
                >
                  {ORIENTATION_OPTIONS.map((oOpt) => (
                    <option key={oOpt} value={oOpt}>
                      Orientation: {oOpt}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="form-section">
              <div className="form-section-title">Location &amp; Coverage</div>
              <select
                id="county"
                className="pop-select"
                style={{ marginTop: '4px' }}
                aria-label="County"
                value={county}
                onChange={(e) => setCounty(e.target.value)}
              >
                {KENYA_COUNTIES.map((cOpt) => (
                  <option key={cOpt} value={cOpt}>
                    County: {cOpt}
                  </option>
                ))}
              </select>
              <div className="mut" style={{ marginTop: '10px' }}>
                Cities/Estates where you can find me (add multiple separated by commas or tap below)
              </div>
              <input
                id="city"
                className="pop-input"
                style={{ marginTop: '6px' }}
                placeholder="Cities/Estates where you can find me (e.g. Westlands, Kilimani, Kasarani)"
                value={city}
                onChange={(e) => setCity(e.target.value)}
              />
              <div className="chips">
                {ESTATE_SUGGESTIONS.map((est) => {
                  const selected = city
                    .split(/[,;\n]+/)
                    .map((s) => s.trim().toLowerCase())
                    .includes(est.toLowerCase());
                  return (
                    <button
                      key={est}
                      type="button"
                      className={`chip${selected ? ' on' : ''}`}
                      onClick={() => setCity((prev) => toggleEstateInString(prev, est))}
                    >
                      {selected ? `✓ ${est}` : `+ ${est}`}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="form-section">
              <div className="form-section-title">Services, Pricing &amp; Contact</div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', marginTop: '4px' }}>
                {servicesList.map((svcRow, idx) => (
                  <div key={idx} style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
                    <input
                      className="pop-input"
                      style={{ marginTop: 0, flex: 1.5 }}
                      maxLength={40}
                      placeholder="Service name (e.g. Massage)"
                      value={svcRow.name}
                      onChange={(e) =>
                        setServicesList((prev) =>
                          prev.map((item, i) => (i === idx ? { ...item, name: e.target.value } : item))
                        )
                      }
                    />
                    <input
                      className="pop-input tabular"
                      style={{ marginTop: 0, flex: 1 }}
                      type="number"
                      inputMode="decimal"
                      min={1}
                      max={1000000}
                      step="any"
                      placeholder="Price (KES)"
                      value={svcRow.price}
                      onChange={(e) =>
                        setServicesList((prev) =>
                          prev.map((item, i) => (i === idx ? { ...item, price: e.target.value } : item))
                        )
                      }
                    />
                    {servicesList.length > 1 && (
                      <button
                        type="button"
                        className="chip"
                        style={{ minHeight: '46px', padding: '0 10px' }}
                        aria-label={`Remove service ${idx + 1}`}
                        onClick={() =>
                          setServicesList((prev) => prev.filter((_, i) => i !== idx))
                        }
                      >
                        🗑
                      </button>
                    )}
                  </div>
                ))}
              </div>
              <button
                type="button"
                className="btn ghost sm"
                style={{ marginTop: '8px', opacity: servicesList.length >= 10 ? 0.5 : 1 }}
                disabled={servicesList.length >= 10}
                onClick={() => {
                  if (servicesList.length < 10) {
                    setServicesList((prev) => [...prev, { name: '', price: '' }]);
                  }
                }}
              >
                + Add Service
              </button>
              {servicesList.length >= 10 && (
                <div className="mut" style={{ marginTop: '4px' }}>
                  Maximum 10 services
                </div>
              )}
              <div className="chips">
                {(['Outcall', 'Incall', 'Both'] as const).map((mOpt) => (
                  <button
                    key={mOpt}
                    type="button"
                    className={`chip${pm === mOpt ? ' on' : ''}`}
                    onClick={() => setPm(mOpt)}
                  >
                    {mOpt}
                  </button>
                ))}
              </div>
              {(pm === 'Incall' || pm === 'Both') && (
                <input
                  id="incall-price"
                  className="pop-input tabular"
                  type="number"
                  inputMode="numeric"
                  placeholder="Incall price (KES)"
                  value={incallPrice}
                  onChange={(e) => setIncallPrice(e.target.value)}
                />
              )}
              {(pm === 'Outcall' || pm === 'Both') && (
                <input
                  id="outcall-price"
                  className="pop-input tabular"
                  type="number"
                  inputMode="numeric"
                  placeholder="Outcall price (KES)"
                  value={outcallPrice}
                  onChange={(e) => setOutcallPrice(e.target.value)}
                />
              )}
              <input
                id="ph"
                className="pop-input tabular"
                type="tel"
                placeholder="Mobile number"
                value={ph}
                onChange={(e) => setPh(e.target.value)}
              />
              <div className="chips">
                {(['Clients call me', 'Clients WhatsApp me'] as const).map((cOpt) => (
                  <button
                    key={cOpt}
                    type="button"
                    className={`chip${pc === cOpt ? ' on' : ''}`}
                    onClick={() => setPc(cOpt)}
                  >
                    {cOpt}
                  </button>
                ))}
              </div>
            </div>

            <div className="form-section">
              <div className="form-section-title">Optional badges &amp; Live Cum Show</div>
              <div className="mut">
                VIP and BDSM appear in the upper-right corner of your profile if selected.
              </div>
              <div className="chips">
                <button
                  type="button"
                  className={`chip${vipBadge ? ' on' : ''}`}
                  onClick={() => setVipBadge((v) => !v)}
                >
                  {vipBadge ? '✓ VIP badge' : '+ VIP badge'}
                </button>
                <button
                  type="button"
                  className={`chip${bdsmBadge ? ' on' : ''}`}
                  onClick={() => setBdsmBadge((v) => !v)}
                >
                  {bdsmBadge ? '✓ BDSM badge' : '+ BDSM badge'}
                </button>
                <button
                  type="button"
                  className={`chip${liveShowEnabled ? ' on' : ''}`}
                  onClick={() => setLiveShowEnabled((v) => !v)}
                >
                  {liveShowEnabled ? '✓ Live Cum Show (50 Coins/min)' : '+ Live Cum Show'}
                </button>
              </div>
              {liveShowEnabled && (
                <input
                  id="live-show-url"
                  className="pop-input"
                  type="url"
                  placeholder="Paste external live show / video link (https://...)"
                  value={liveShowUrl}
                  onChange={(e) => setLiveShowUrl(e.target.value)}
                />
              )}
            </div>

            {!editingProviderProfile && (
              <div className="form-section">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <div>
                    <div className="form-section-title" style={{ marginBottom: '2px' }}>Upload photos ({setupPhotos.length}/2)</div>
                    <div className="mut">Optional now · Min 1, max 2 photos</div>
                  </div>
                  <button
                    type="button"
                    className="chip on"
                    disabled={setupPhotos.length >= 2}
                    style={setupPhotos.length >= 2 ? { opacity: 0.45 } : undefined}
                    onClick={() => setupPhotoInputRef.current?.click()}
                  >
                    + Upload
                  </button>
                  <input
                    ref={setupPhotoInputRef}
                    type="file"
                    multiple
                    accept="image/png,image/jpeg,image/webp"
                    style={{ display: 'none' }}
                    onChange={handleAddSetupPhoto}
                  />
                </div>
                {setupPhotos.length > 0 && (
                  <div className="photo-grid">
                    {setupPhotos.map((phItem, idx) => (
                      <div className="photo-tile" key={idx}>
                        <img src={phItem.dataUrl} alt={`Upload ${idx + 1}`} />
                        <button
                          type="button"
                          className="photo-del"
                          aria-label="Remove photo"
                          onClick={() => handleRemoveSetupPhoto(idx)}
                        >
                          ×
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            <button className="btn" style={{ marginTop: '12px' }} onClick={handleSaveProfile}>
              {editingProviderProfile ? 'Save changes' : 'Save profile & go to Wallet'}
            </button>
            {!editingProviderProfile && (
              <button
                className="btn ghost"
                style={{ marginTop: '8px' }}
                onClick={() => setAgencyFormMode('register')}
              >
                🏢 Register Agency instead
              </button>
            )}
          </>
        )}

        {user && tab === 'home' && !editingProviderProfile && agencyOwnerPanel && agencyOwnerPanel}

        {user &&
          activeRole === 'provider' &&
          myProviderProfile &&
          myProviderProfile.kind !== 'agency' &&
          !editingProviderProfile &&
          tab === 'home' &&
          !providerExpired &&
          overlay === 'cust_chat' &&
          selectedCustomer && (
            <>
              <div className="modal-head">
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0 }}>
                  <button className="chip" style={{ minHeight: '32px', padding: '4px 10px' }} onClick={() => setOverlay(null)}>
                    ‹
                  </button>
                  <UserAvatar
                    url={resolveAvatarUrl(selectedCustomer.avatarUrl, selectedCustomer.userId || selectedCustomer.id, avatarVersions)}
                    initials={selectedCustomer.initials}
                  />
                  <div style={{ minWidth: 0 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                      <span className="pop-role-chip pu">PU</span>
                      <b>{selectedCustomer.name}</b>
                    </div>
                    <div className="tabular" style={{ fontSize: '12px', color: 'var(--ok)' }}>
                      {selectedCustomer.distanceM} m away
                    </div>
                  </div>
                </div>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', padding: '4px 0' }}>
                {msgs.map((m, idx) => (
                  <div key={idx} className={`bub${m[0] === 'p' ? ' me' : ''}`}>
                    {m[1]}
                  </div>
                ))}
              </div>
              <div style={{ display: 'flex', gap: '8px', alignItems: 'center', marginTop: '10px' }}>
                <input
                  ref={msgInputRef}
                  className="pop-input"
                  style={{ marginTop: 0, flex: 1, fontFamily: EMOJI_FONT_STACK }}
                  placeholder="Message customer"
                  value={msgDraft}
                  onChange={(e) => setMsgDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleSendCustomerChat();
                  }}
                />
                <EmojiToggleButton
                  size={34}
                  open={directEmojiTarget === 'overlay'}
                  buttonRef={directEmojiBtnRef}
                  onToggle={() => setDirectEmojiTarget((v) => (v === 'overlay' ? null : 'overlay'))}
                />
                <button
                  className="btn"
                  style={{ width: '48px', marginTop: 0, fontSize: '20px' }}
                  aria-label="Send"
                  onClick={handleSendCustomerChat}
                >
                  ↑
                </button>
              </div>
            </>
          )}

        {user &&
          activeRole === 'provider' &&
          myProviderProfile &&
          myProviderProfile.kind !== 'agency' &&
          !editingProviderProfile &&
          tab === 'home' &&
          !providerExpired &&
          overlay === 'cust_offer' &&
          selectedCustomer && (
            <>
              <div className="modal-head">
                <button className="chip" style={{ minHeight: '32px', padding: '4px 12px' }} onClick={() => setOverlay(null)}>
                  ‹ Back
                </button>
                <div className="dash-kicker" style={{ margin: 0 }}>Direct Offer</div>
              </div>
              <h2>Offer service to {selectedCustomer.name}</h2>
              <div className="mut" style={{ marginBottom: '6px' }}>Select a service to send directly</div>
              {myProviderProfile.sv.map((sItem, i) => (
                <button
                  key={sItem[0]}
                  className={`ride${i === offerSvcIdx ? ' sel' : ''}`}
                  onClick={() => setOfferSvcIdx(i)}
                >
                  <div className="grow">
                    <b>{sItem[0]}</b>
                  </div>
                  <div className="price">KES {sItem[1].toLocaleString()}</div>
                </button>
              ))}
              <input
                className="pop-input"
                placeholder="Optional message to customer"
                value={offerDraftMsg}
                onChange={(e) => setOfferDraftMsg(e.target.value)}
              />
              <button className="btn" onClick={handleSendServiceOffer}>
                Send offer
              </button>
            </>
          )}

        {user &&
          activeRole === 'provider' &&
          myProviderProfile &&
          myProviderProfile.kind !== 'agency' &&
          !editingProviderProfile &&
          tab === 'home' &&
          !providerExpired &&
          !overlay && (
            <>
              <div className="dash-header" style={{ flexDirection: 'column', gap: '10px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', width: '100%', gap: '10px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0, flex: 1 }}>
                    <UserAvatar
                      url={resolveAvatarUrl(myProviderProfile.avatarUrl, user.id, avatarVersions)}
                      initials={myProviderProfile.i}
                    />
                    <div className="grow">
                      <div className="dash-kicker">Service Provider</div>
                      <div className="big" style={{ fontSize: '22px', lineHeight: 1.15 }}>
                        HABARI, {providerFirstName}.
                      </div>
                      <div className="mut tabular" style={{ marginTop: '3px' }}>
                        {nearbyCustomers.length} nearby customer
                        {nearbyCustomers.length === 1 ? '' : 's'} · {providerDash.requests.length} new
                        request{providerDash.requests.length === 1 ? '' : 's'}
                      </div>
                    </div>
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', alignItems: 'flex-end', flexShrink: 0 }}>
                    {(myProviderProfile.vipBadge ||
                      myProviderProfile.bdsmBadge ||
                      myProviderProfile.hasLiveShow) && (
                      <div className="corner-badges">
                        {myProviderProfile.vipBadge && <span className="badge-tag badge-vip">VIP</span>}
                        {myProviderProfile.bdsmBadge && <span className="badge-tag badge-bdsm">BDSM</span>}
                        {myProviderProfile.hasLiveShow && (
                          <span className="badge-tag badge-live-show">● LIVE CUM SHOW</span>
                        )}
                      </div>
                    )}
                    <StarSummaryBadge count={myProviderProfile.starCount ?? 0} />
                  </div>
                </div>
                <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', width: '100%' }}>
                  <button
                    className={`chip${providerDash.live ? ' on' : ''}`}
                    onClick={handleToggleLive}
                  >
                    {providerDash.live ? '● Live' : '○ Offline'}
                  </button>
                  <button
                    className={`chip${user.invisible ? ' on' : ''}`}
                    onClick={() => handleToggleInvisible(!user.invisible)}
                  >
                    {user.invisible ? '🕵️ Invisible On' : '🕵️ Invisible'}
                  </button>
                  <button
                    className={`chip${user.locationOn ? ' on' : ''}`}
                    onClick={() => handleToggleLocation(!user.locationOn)}
                  >
                    {user.locationOn ? '📍 Location On' : '📍 Location Off'}
                  </button>
                  <button
                    type="button"
                    className="chip"
                    onClick={openEditProviderProfile}
                  >
                    ✏️ Edit profile
                  </button>
                </div>
              </div>

              {renderProfilePhotoSection()}

              {geoError && (
                <div className="alert-card warn">
                  <b style={{ color: 'var(--warn)' }}>Location needed</b>
                  <div className="mut" style={{ marginTop: '4px' }}>
                    {geoError}
                  </div>
                </div>
              )}

              {user.invisible && (
                <div className="alert-card ok" style={{ padding: '9px 12px', marginTop: '8px' }}>
                  <div className="mut" style={{ color: 'var(--ok)' }}>
                    Invisible mode is on — your location is not stored or shown to others.
                  </div>
                </div>
              )}

              {!user.locationOn && (
                <div className="alert-card warn">
                  <b>Mobile location is off</b>
                  <p className="mut" style={{ margin: '4px 0 0' }}>
                    Turn on mobile location to see nearby public customers and appear on the map.
                  </p>
                  <button className="btn sm" style={{ marginTop: '10px' }} onClick={() => handleToggleLocation(true)}>
                    Turn on mobile location
                  </button>
                </div>
              )}

              {providerDash.blacklisted && (
                <div className="alert-card warn">
                  <b style={{ color: 'var(--warn)' }}>Account blacklisted by Admin</b>
                  <div className="mut" style={{ marginTop: '4px' }}>
                    Your profile is blocked and hidden from public users until Admin removes you from
                    the blacklist.
                  </div>
                </div>
              )}

              {/* Badges, Live Cum Show Link & Operating Cities/Estates */}
              <div className="form-section">
                <div className="form-section-title">Badges, Live Cum Show &amp; Cities/Estates</div>
                <div className="mut">
                  Optional badges appear on your profile upper-right corner. Live Cum Show earns 30
                  Coins/min (20 Coins Admin fee).
                </div>
                <div className="chips">
                  <button
                    type="button"
                    className={`chip${editVipBadge ? ' on' : ''}`}
                    onClick={() => setEditVipBadge((v) => !v)}
                  >
                    {editVipBadge ? '✓ VIP' : '+ VIP'}
                  </button>
                  <button
                    type="button"
                    className={`chip${editBdsmBadge ? ' on' : ''}`}
                    onClick={() => setEditBdsmBadge((v) => !v)}
                  >
                    {editBdsmBadge ? '✓ BDSM' : '+ BDSM'}
                  </button>
                  <button
                    type="button"
                    className={`chip${editLiveShowEnabled ? ' on' : ''}`}
                    onClick={() => setEditLiveShowEnabled((v) => !v)}
                  >
                    {editLiveShowEnabled ? '✓ Live Cum Show' : '+ Live Cum Show'}
                  </button>
                </div>
                {editLiveShowEnabled && (
                  <input
                    className="pop-input"
                    type="url"
                    placeholder="External live show / video link (https://...)"
                    value={editLiveShowUrl}
                    onChange={(e) => setEditLiveShowUrl(e.target.value)}
                  />
                )}
                <input
                  className="pop-input"
                  placeholder="Cities/Estates where you can find me (comma separated)"
                  value={editCitiesText}
                  onChange={(e) => setEditCitiesText(e.target.value)}
                />
                <button
                  type="button"
                  className="btn ghost sm"
                  style={{ marginTop: '10px' }}
                  onClick={handleSaveProviderBadges}
                >
                  Save badges &amp; estates
                </button>
              </div>

              {/* Marketing Alert Broadcaster to Public Users */}
              <div className="form-section">
                <div className="form-section-title">Marketing Alert (Notify Public Users)</div>
                <div className="mut">
                  Post a notification alert asking available public users to come for a service.
                </div>
                <div className="chips">
                  {[
                    'Available now — come for a service!',
                    'Special discount today — book me!',
                    'Outcall & Incall open nearby!',
                  ].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      className="chip"
                      style={{ minHeight: '30px', padding: '4px 10px', fontSize: '11.5px' }}
                      onClick={() => setMarketingDraft(preset)}
                    >
                      {preset}
                    </button>
                  ))}
                </div>
                <input
                  className="pop-input"
                  maxLength={180}
                  placeholder="Write promo alert (e.g. Free today in Westlands, come for a service!)"
                  value={marketingDraft}
                  onChange={(e) => setMarketingDraft(e.target.value)}
                />
                <button
                  type="button"
                  className="btn sm"
                  style={{ marginTop: '10px' }}
                  onClick={handleSendMarketingAlert}
                >
                  Post Marketing Alert
                </button>
              </div>

              {providerDash.subscribed && !providerDash.posted && (
                <div className="alert-card ok">
                  <b style={{ color: 'var(--ok)' }}>Final Step: POST to Map &amp; Provider List</b>
                  <div className="mut" style={{ marginTop: '4px' }}>
                    Your subscription is active! Click POST so public users within 100 m see you on
                    the map, watch you move live, and order you.
                  </div>
                  <button className="btn sm" style={{ marginTop: '10px' }} onClick={handlePostToMap}>
                    POST
                  </button>
                </div>
              )}

              {/* Photo Portfolio (min 1, max 2) */}
              <div className="card" style={{ marginTop: '10px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <div>
                    <div className="dash-kicker">Portfolio</div>
                    <b>Your photos ({myProviderProfile.photoCount}/2)</b>
                    <div className="mut">
                      {myProviderProfile.photoCount}/2 uploaded (min 1, max 2 photos)
                    </div>
                  </div>
                  <button
                    className="chip on"
                    disabled={myProviderProfile.photoCount >= 2}
                    style={myProviderProfile.photoCount >= 2 ? { opacity: 0.45 } : undefined}
                    onClick={() => photoInputRef.current?.click()}
                  >
                    + Upload
                  </button>
                  <input
                    ref={photoInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    style={{ display: 'none' }}
                    onChange={handleUploadPhotoFile}
                  />
                </div>
                {myProviderProfile.photos.length > 0 && (
                  <div className="photo-grid">
                    {myProviderProfile.photos.map((phItem) => (
                      <div className="photo-tile" key={phItem.id}>
                        <img src={phItem.url} alt={phItem.caption || 'Work'} />
                        <button
                          className="photo-del"
                          aria-label="Remove photo"
                          onClick={() => handleDeletePhoto(phItem.id)}
                        >
                          ×
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Nearby Public Customers */}
              {user.locationOn && (
                <>
                  <div className="section-head">
                    <h2>Nearby customers</h2>
                    <span className="section-count">{nearbyCustomers.length}</span>
                  </div>
                  {nearbyCustomers.length ? (
                    <div className="list-group">
                      {nearbyCustomers.map((c) => (
                        <div className="row" key={c.id}>
                          <UserAvatar
                            url={resolveAvatarUrl(c.avatarUrl, c.userId || c.id, avatarVersions)}
                            initials={c.initials}
                          />
                          <div className="grow">
                            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                              <span className="pop-role-chip pu">PU</span>
                              <b>{c.name}</b>
                            </div>
                            <div className="mut tabular">
                              {c.distanceM} m away
                              {c.wantedService ? ` · Wants: ${c.wantedService}` : ''}
                              {c.proposedPrice ? ` · KES ${c.proposedPrice}` : ''}
                              {c.revealPhone && c.phone ? ` · 📞 ${c.phone}` : ' · Phone hidden'}
                            </div>
                          </div>
                          <div style={{ display: 'flex', gap: '6px', flexShrink: 0 }}>
                            <button
                              className="chip"
                              style={{ minHeight: '32px', padding: '4px 10px' }}
                              onClick={() => handleOpenCustomerChat(c)}
                            >
                              Chat
                            </button>
                            <button
                              className="chip on"
                              style={{ minHeight: '32px', padding: '4px 10px' }}
                              onClick={() => {
                                setSelectedCustomer(c);
                                setOfferSvcIdx(0);
                                setOverlay('cust_offer');
                              }}
                            >
                              Offer
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="card">
                      <div className="mut">No public customers with location on nearby.</div>
                    </div>
                  )}
                </>
              )}

              <div className="card" style={{ marginTop: '14px' }}>
                <div className="dash-kicker">Performance</div>
                <div className="mut">Earned this week (paid outside platform)</div>
                <div className="big" style={{ fontSize: '26px', marginTop: '2px' }}>
                  KES {providerDash.earnings.toLocaleString()}
                </div>
                <div className="wk">
                  {[50, 70, 45, 80, 60, 90, 40].map((h, i) => (
                    <div key={i}>
                      <i style={{ height: `${h * 0.5}px` }} />
                      {'MTWTFSS'[i]}
                    </div>
                  ))}
                </div>
              </div>
              <div className="grid">
                <div className="stat-card">
                  <div className="mut">Jobs</div>
                  <div className="big">{providerDash.jobs}</div>
                </div>
                <div className="stat-card">
                  <div className="mut">Rating</div>
                  <div className="big">{providerDash.rating.toFixed(1)}</div>
                </div>
                <div className="stat-card">
                  <div className="mut">Plan</div>
                  <div className="big">{providerDash.daysLeft}d</div>
                </div>
              </div>

              <div className="section-head">
                <h2>New requests</h2>
                <span className="section-count">{providerDash.requests.length}</span>
              </div>
              {providerDash.requests.length ? (
                <div className="list-group">
                  {providerDash.requests.map((q) => (
                    <div className="row" key={q.id}>
                      <div className="av">{q.i}</div>
                      <div className="grow">
                        <b>{q.n}</b>
                        <div className="mut tabular">
                          {q.s} · {q.d}
                          {q.clientPhone ? ` · 📞 ${q.clientPhone}` : ''}
                        </div>
                      </div>
                      <b className="tabular">KES {q.p}</b>
                      <button
                        className="btn sm"
                        style={{ width: 'auto', padding: '0 14px', minHeight: '34px', height: '34px' }}
                        onClick={() => handleAcceptRequest(q)}
                      >
                        Accept
                      </button>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="card">
                  <div className="mut">No new requests. Stay live to be found.</div>
                </div>
              )}
            </>
          )}

        {user && activeRole === 'provider' && myProviderProfile && tab === 'wal' && (
          <>
            {providerExpired && agencyOwnerPanel}
            <div className="dash-header" style={providerExpired ? { marginTop: '14px' } : undefined}>
              <div>
                <div className="dash-kicker">Private Account</div>
                <h1 style={{ margin: 0 }}>My wallet</h1>
              </div>
            </div>
            {providerDash.blacklisted && (
              <div className="alert-card warn" style={{ marginTop: 0, marginBottom: '10px' }}>
                <b style={{ color: 'var(--warn)' }}>Account blacklisted by Admin</b>
                <div className="mut" style={{ marginTop: '4px' }}>
                  You are currently hidden from public users until Admin unblocks your profile.
                </div>
              </div>
            )}
            {providerExpired && (
              <div className="alert-card warn" style={{ marginTop: 0, marginBottom: '10px' }}>
                <b style={{ color: 'var(--warn)' }}>Subscription required / expired</b>
                <div className="mut" style={{ marginTop: '4px' }}>
                  Only Wallet and Alerts are accessible until you subscribe (KES {subCost}/mo). Public
                  customers cannot see your contact or chat with you.
                </div>
              </div>
            )}
            <div className="stat-card">
              <div className="mut">Private wallet balance (1 Coin = KES 1)</div>
              <div className="big" style={{ fontSize: '26px', marginTop: '4px' }}>
                KES {providerDash.balance.toLocaleString()} · 🪙 {providerDash.balance.toLocaleString()} Coins
              </div>
              <div
                className="mut"
                style={{ marginTop: '4px', fontWeight: 600, color: providerDash.subscribed ? 'var(--ok)' : 'var(--warn)' }}
              >
                {providerDash.subscribed
                  ? `Subscription active · ${providerDash.daysLeft} days left`
                  : 'Subscription inactive — deposit or collect client coins to subscribe'}
              </div>
            </div>
            <div
              className="card"
              style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '10px' }}
            >
              <span className="mut" style={{ fontWeight: 600 }}>Monthly subscription</span>
              <b className="tabular">KES {subCost} ({subCost} Coins)</b>
            </div>
            <p className="mut" style={{ marginTop: '10px' }}>
              Deposit via manual M-Pesa or receive coin gifts from clients. Coins credit your
              wallet automatically (1 Coin = KES 1) and can pay subscriptions or be withdrawn into cash.
            </p>
            {(providerDash.balance ?? 0) < subCost && (
              <div className="alert-card warn">
                <b style={{ color: 'var(--warn)' }}>
                  {(providerDash.balance ?? 0) <= 0
                    ? 'Wallet is 0 Coins — Deposit required'
                    : `Need ${subCost} Coins (have ${providerDash.balance})`}
                </b>
                <div className="mut" style={{ marginTop: '4px' }}>
                  You cannot subscribe when your wallet has insufficient funds. Please deposit at
                  least KES {subCost} in your wallet to proceed.
                </div>
              </div>
            )}
            <div className="grid">
              <button
                className="btn ghost sm"
                onClick={() => {
                  setDepositAmount(String(subCost));
                  setDepositModalOpen(true);
                }}
              >
                Deposit
              </button>
              <button
                className="btn sm"
                style={{ opacity: providerDash.balance >= subCost ? 1 : 0.5 }}
                onClick={handleSubscribe}
              >
                {providerDash.subscribed ? `Renew (${subCost})` : `Subscribe (${subCost})`}
              </button>
            </div>
            <button
              className="btn ghost sm"
              style={{ marginTop: '8px', opacity: providerDash.balance >= 50 ? 1 : 0.5 }}
              onClick={() => {
                setWithdrawPhone(myProviderProfile.ph || '');
                setWithdrawAmount(String(Math.min(250, Math.max(50, providerDash.balance || 50))));
                setWithdrawModalOpen(true);
              }}
            >
              Withdraw coins to cash (M-Pesa)
            </button>

            {providerDash.subscribed && (
              <div
                className={`alert-card ${providerDash.posted ? 'ok' : 'info'}`}
                style={{ marginTop: '12px' }}
              >
                <b style={{ color: providerDash.posted ? 'var(--ok)' : 'var(--acc)' }}>
                  {providerDash.posted
                    ? 'Posted on Service Provider List & Map ✓'
                    : 'Last Step: POST to Service Provider List & Map'}
                </b>
                <div className="mut" style={{ marginTop: '4px' }}>
                  {isAgencyOwner
                    ? providerDash.posted
                      ? 'Your agency is posted and appears on the service provider list (Agency category) and map as a blue dot.'
                      : 'Subscription is paid! Click the POST icon now so your agency goes directly to the service provider list and map as a blue dot.'
                    : providerDash.posted
                      ? 'You are live on the map and service provider list. Public users within 100 m see you move and can order you.'
                      : 'Subscription is paid! Click POST now to appear on the map and the service provider list below the map.'}
                </div>
                <button
                  type="button"
                  className="btn sm"
                  style={{ marginTop: '10px' }}
                  onClick={handlePostToMap}
                >
                  <span aria-hidden="true">📤</span>{' '}
                  {isAgencyOwner
                    ? providerDash.posted
                      ? 'POST ✓'
                      : 'POST'
                    : providerDash.posted
                      ? 'POST (Refresh Live Location)'
                      : 'POST'}
                </button>
              </div>
            )}

            {myCoinTransfers.length > 0 && (
              <>
                <div className="section-head">
                  <h2>Coin gifts received</h2>
                  <span className="section-count">{myCoinTransfers.length}</span>
                </div>
                <div className="list-group">
                  {myCoinTransfers.map((ct) => (
                    <div className="row" key={ct.id}>
                      <div className="grow">
                        <b>From {ct.fromName}</b>
                        <div className="mut tabular">
                          {ct.message ? `${ct.message} · ` : ''}
                          {new Date(ct.createdAt).toLocaleString()}
                        </div>
                      </div>
                      <b className="tabular" style={{ color: 'var(--ok)' }}>+{ct.coins} Coins</b>
                    </div>
                  ))}
                </div>
              </>
            )}

            {myWithdrawals.length > 0 && (
              <>
                <div className="section-head">
                  <h2>Cash withdrawals</h2>
                  <span className="section-count">{myWithdrawals.length}</span>
                </div>
                <div className="list-group">
                  {myWithdrawals.map((wd) => (
                    <div className="row" key={wd.id}>
                      <div className="grow">
                        <b className="tabular">M-Pesa {wd.phone}</b>
                        <div className="mut tabular">{wd.t}</div>
                      </div>
                      <div style={{ textAlign: 'right' }}>
                        <b className="tabular">KES {wd.amount}</b>
                        <div
                          className="mut"
                          style={{ fontWeight: 700, textTransform: 'capitalize', color: wd.status === 'paid' ? 'var(--ok)' : 'var(--mut)' }}
                        >
                          {wd.status}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </>
            )}

            {myDeposits.length > 0 && (
              <>
                <div className="section-head">
                  <h2>Deposit history</h2>
                  <span className="section-count">{myDeposits.length}</span>
                </div>
                <div className="list-group">
                  {myDeposits.map((dep) => (
                    <div className="row" key={dep.id}>
                      <div className="grow">
                        <b className="mono">{dep.c}</b>
                        <div className="mut tabular">{dep.t}</div>
                      </div>
                      <div style={{ textAlign: 'right' }}>
                        <b className="tabular">KES {dep.amount}</b>
                        <div
                          className="mut"
                          style={{
                            fontWeight: 700,
                            textTransform: 'capitalize',
                            color:
                              dep.status === 'approved'
                                ? 'var(--ok)'
                                : dep.status === 'rejected'
                                  ? 'var(--warn)'
                                  : 'var(--mut)',
                          }}
                        >
                          {dep.status}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </>
            )}
          </>
        )}

        {user && activeRole === 'provider' && myProviderProfile && tab === 'notif' && (
          <>
            <div className="dash-header">
              <div className="grow">
                <div className="dash-kicker">Inbox &amp; Billing</div>
                <h1 style={{ margin: 0 }}>Alerts</h1>
                <div className="mut">Payment approvals &amp; subscription updates</div>
              </div>
              {unreadNotifCount > 0 && (
                <button className="chip" onClick={handleMarkNotificationsRead}>
                  Mark read
                </button>
              )}
            </div>
            {notifications.length ? (
              <div className="list-group">
                {notifications.map((n) => {
                  const telHref = sanitizeTelHref(n.customerPhone);
                  return (
                    <div className="row" key={n.id} style={{ alignItems: 'flex-start' }}>
                      <div className="grow">
                        <b>
                          {!n.is_read && <span style={{ color: 'var(--acc)' }}>● </span>}
                          {n.title}
                        </b>
                        <div className="mut" style={{ marginTop: '3px' }}>
                          {n.body}
                        </div>
                        <div className="mut tabular" style={{ fontSize: '11px', marginTop: '3px' }}>
                          {new Date(n.created_at).toLocaleString()}
                        </div>
                        {(telHref || n.customerUserId) && (
                          <div className="chips" style={{ marginTop: '8px' }}>
                            {telHref && (
                              <a
                                href={telHref}
                                className="chip on"
                                style={{
                                  textDecoration: 'none',
                                  minHeight: '32px',
                                  padding: '4px 12px',
                                }}
                              >
                                📞 Call {n.customerPhone}
                              </a>
                            )}
                            {n.customerUserId && (
                              <button
                                type="button"
                                className="chip"
                                style={{ minHeight: '32px', padding: '4px 12px' }}
                                onClick={() =>
                                  handleOpenCustomerChat({
                                    id: n.customerUserId!,
                                    name: n.customerName || 'Public User',
                                    initials: n.customerInitials || 'PU',
                                    distanceM: n.distanceM ?? 0,
                                    lat: n.lat ?? userLat,
                                    lng: n.lng ?? userLng,
                                    revealPhone: Boolean(n.customerPhone),
                                    phone: n.customerPhone || null,
                                    wantedService: n.wantedService || '',
                                    proposedPrice:
                                      typeof n.proposedPrice === 'number' ? n.proposedPrice : null,
                                  })
                                }
                              >
                                💬 Chat
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="card">
                <div className="mut">No notifications yet.</div>
              </div>
            )}
          </>
        )}

        {user && activeRole === 'admin' && !adminStatus.unlocked && (
          <div className="form-section" style={{ marginTop: '2px' }}>
            <div className="dash-kicker">Restricted Console</div>
            <h1 style={{ margin: '2px 0 4px' }}>{adminStatus.configured ? 'Admin access' : 'Claim admin access'}</h1>
            <div className="mut">
              {adminStatus.configured
                ? 'Enter the admin passcode to authenticate and approve M-Pesa deposits.'
                : 'Set a server admin passcode to unlock deposit approvals.'}
            </div>
            <input
              className="pop-input"
              style={{ marginTop: '12px' }}
              type="password"
              placeholder={
                adminStatus.configured ? 'Admin passcode' : 'Choose admin passcode (4+ chars)'
              }
              value={adminPasscode}
              onChange={(e) => setAdminPasscode(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleAdminUnlock();
              }}
            />
            <button className="btn" style={{ marginTop: '12px' }} onClick={handleAdminUnlock}>
              {adminStatus.configured ? 'Unlock deposits' : 'Set passcode & open'}
            </button>
          </div>
        )}

        {user && activeRole === 'admin' && adminStatus.unlocked && (
          <>
            <div className="dash-header" style={{ marginBottom: '8px' }}>
              <div>
                <div className="dash-kicker">Control Center</div>
                <h1 style={{ margin: 0 }}>Admin dashboard</h1>
              </div>
              <span className="badge-tag" style={{ background: 'rgba(37,244,238,0.12)', color: 'var(--ok)', border: '1px solid rgba(37,244,238,0.35)' }}>
                UNLOCKED
              </span>
            </div>
            <div className="seg" role="tablist" aria-label="Admin sections">
              <button
                type="button"
                className={adminSubTab === 'providers' ? 'on' : ''}
                onClick={() => setAdminSubTab('providers')}
              >
                Providers ({adminStats.pendingProviders})
              </button>
              <button
                type="button"
                className={adminSubTab === 'public' ? 'on' : ''}
                onClick={() => setAdminSubTab('public')}
              >
                Public ({adminStats.pendingPublic})
              </button>
              <button
                type="button"
                className={adminSubTab === 'banking' ? 'on' : ''}
                onClick={() => setAdminSubTab('banking')}
              >
                Banking
              </button>
            </div>

            {adminSubTab === 'providers' && (
              <>
                <div className="grid">
                  <div className="stat-card">
                    <div className="mut">Provider pending</div>
                    <div className="big">{adminStats.pendingProviders}</div>
                  </div>
                  <div className="stat-card">
                    <div className="mut">Active</div>
                    <div className="big" style={{ color: 'var(--ok)' }}>{adminStats.active}</div>
                  </div>
                </div>
                <div className="grid">
                  <div className="stat-card">
                    <div className="mut">Blacklisted</div>
                    <div className="big" style={{ color: 'var(--warn)' }}>
                      {adminStats.blacklisted}
                    </div>
                  </div>
                  <div className="stat-card">
                    <div className="mut">Expired / Inactive</div>
                    <div className="big">{adminStats.suspended}</div>
                  </div>
                </div>

                <div className="section-head">
                  <h2>Service provider deposit approvals</h2>
                  <span className="section-count">{adminProviderDeposits.length}</span>
                </div>
                {adminProviderDeposits.length ? (
                  <div className="list-group">
                    {adminProviderDeposits.map((d) => (
                      <div className="row" style={{ flexWrap: 'wrap' }} key={d.id}>
                        <div className="grow">
                          <b>{d.n}</b>
                          <div className="mut tabular">
                            Provider wallet · <span className="mono">{d.c}</span> · {d.t}
                          </div>
                        </div>
                        <b className="tabular">KES {d.amount}</b>
                        <div className="row-actions">
                          <button className="btn sm" onClick={() => handleResolveDeposit(d.id, true)}>
                            Approve
                          </button>
                          <button
                            className="btn ghost sm"
                            onClick={() => handleResolveDeposit(d.id, false)}
                          >
                            Decline
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="card">
                    <div className="mut">No pending service provider deposits.</div>
                  </div>
                )}

                {adminWithdrawals.length > 0 && (
                  <>
                    <div className="section-head">
                      <h2>Cash withdrawals</h2>
                      <span className="section-count">{adminWithdrawals.length}</span>
                    </div>
                    <div className="list-group">
                      {adminWithdrawals.map((wd) => (
                        <div className="row" key={wd.id}>
                          <div className="grow">
                            <b>{wd.providerName}</b>
                            <div className="mut tabular">
                              {wd.phone} · {wd.t}
                            </div>
                          </div>
                          <b className="tabular">KES {wd.amount}</b>
                          <button
                            className="chip on"
                            onClick={() => handleCompleteWithdrawal(wd.id)}
                          >
                            Mark paid
                          </button>
                        </div>
                      ))}
                    </div>
                  </>
                )}

                {adminProviders.length > 0 && (
                  <>
                    <div className="section-head">
                      <h2>Service providers</h2>
                      <span className="section-count">{adminProviders.length}</span>
                    </div>
                    <div className="list-group">
                      {adminProviders.map((ap) => (
                        <div className="row" style={{ flexWrap: 'wrap' }} key={ap.id}>
                          <div className="grow">
                            <b>
                              {ap.n}{' '}
                              {ap.blacklisted && (
                                <span style={{ color: 'var(--warn)', fontSize: '12px' }}>
                                  (Blacklisted)
                                </span>
                              )}
                            </b>
                            <div className="mut tabular">
                              {ap.t} · Wallet KES {ap.balance.toLocaleString()} · {ap.photoCount} photos
                            </div>
                          </div>
                          <div style={{ display: 'flex', gap: '6px' }}>
                            {ap.blacklisted ? (
                              <button
                                className="chip"
                                style={{ color: 'var(--ok)', borderColor: 'var(--ok)' }}
                                onClick={() => handleToggleBlacklistProvider(ap.id, false)}
                              >
                                Unblock
                              </button>
                            ) : (
                              <button
                                className="chip"
                                style={{ color: 'var(--warn)', borderColor: 'var(--warn)' }}
                                onClick={() => handleToggleBlacklistProvider(ap.id, true)}
                              >
                                Blacklist
                              </button>
                            )}
                            {!ap.blacklisted && ap.subscribed && (
                              <button
                                className="chip"
                                style={{ color: 'var(--mut)', borderColor: 'var(--line)' }}
                                onClick={() => handleExpireProvider(ap.id)}
                              >
                                Expire
                              </button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  </>
                )}
              </>
            )}

            {adminSubTab === 'public' && (
              <>
                <div className="grid">
                  <div className="stat-card">
                    <div className="mut">Public coin pending</div>
                    <div className="big">{adminStats.pendingPublic}</div>
                  </div>
                  <div className="stat-card">
                    <div className="mut">Public wallets</div>
                    <div className="big">{adminPublicUsers.length}</div>
                  </div>
                </div>

                <div className="section-head">
                  <h2>Public user deposit approvals</h2>
                  <span className="section-count">{adminPublicDeposits.length}</span>
                </div>
                {adminPublicDeposits.length ? (
                  <div className="list-group">
                    {adminPublicDeposits.map((d) => (
                      <div className="row" style={{ flexWrap: 'wrap' }} key={d.id}>
                        <div className="grow">
                          <b>{d.n}</b>
                          <div className="mut tabular">
                            Public coins (1 Coin = KES 1) · <span className="mono">{d.c}</span> · {d.t}
                          </div>
                        </div>
                        <b className="tabular">
                          {d.amount} Coins (KES {d.amount})
                        </b>
                        <div className="row-actions">
                          <button className="btn sm" onClick={() => handleResolveDeposit(d.id, true)}>
                            Approve
                          </button>
                          <button
                            className="btn ghost sm"
                            onClick={() => handleResolveDeposit(d.id, false)}
                          >
                            Decline
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="card">
                    <div className="mut">No pending public user coin deposits.</div>
                  </div>
                )}

                <div className="section-head">
                  <h2>Public user coin wallets</h2>
                  <span className="section-count">{adminPublicUsers.length}</span>
                </div>
                {adminPublicUsers.length ? (
                  <div className="list-group">
                    {adminPublicUsers.map((pu) => (
                      <div className="row" key={pu.id}>
                        <div className="grow">
                          <b>
                            {pu.name}{' '}
                            {pu.isGuest && (
                              <span className="mut" style={{ fontWeight: 500 }}>
                                (Guest)
                              </span>
                            )}
                          </b>
                          <div className="mut">
                            {pu.locationOn ? 'Location ON' : 'Location OFF'}
                          </div>
                        </div>
                        <b className="tabular">🪙 {pu.coinBalance} Coins</b>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="card">
                    <div className="mut">No public user wallets yet.</div>
                  </div>
                )}
              </>
            )}

            {adminSubTab === 'banking' && (
              <>
                <div className="stat-card" style={{ marginTop: '10px' }}>
                  <div className="mut">Admin private wallet (Private show revenues · 20 Coins/min)</div>
                  <div className="big" style={{ color: 'var(--ok)', fontSize: '22px' }}>
                    🪙 {(adminBanking.adminWalletCoins ?? 0).toLocaleString()} Coins (KES{' '}
                    {(adminBanking.adminWalletCoins ?? 0).toLocaleString()})
                  </div>
                </div>

                <div className="card" style={{ marginTop: '10px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px' }}>
                    <div>
                      <div className="mut">Active fiscal year · {adminBanking.activeYear}</div>
                      <div className="big" style={{ color: 'var(--ok)', fontSize: '22px' }}>
                        KES {adminBanking.yearTotal.toLocaleString()}
                      </div>
                    </div>
                    <button
                      type="button"
                      className="chip on"
                      onClick={handleCloseFiscalYear}
                    >
                      Close {adminBanking.activeYear} & Archive
                    </button>
                  </div>
                </div>

                <div className="grid">
                  <div className="stat-card">
                    <div className="mut">Per Day (Today)</div>
                    <div className="big">KES {adminBanking.todayTotal.toLocaleString()}</div>
                  </div>
                  <div className="stat-card">
                    <div className="mut">Per Month</div>
                    <div className="big">KES {adminBanking.monthTotal.toLocaleString()}</div>
                  </div>
                </div>

                <div className="grid">
                  <div className="stat-card">
                    <div className="mut">Per Year ({adminBanking.activeYear})</div>
                    <div className="big">KES {adminBanking.yearTotal.toLocaleString()}</div>
                  </div>
                  <div className="stat-card">
                    <div className="mut">All-Time Revenue</div>
                    <div className="big">KES {adminBanking.allTimeTotal.toLocaleString()}</div>
                  </div>
                </div>

                <div className="card" style={{ marginTop: '10px' }}>
                  <div className="dash-kicker" style={{ marginBottom: '4px' }}>Revenue breakdown ({adminBanking.activeYear})</div>
                  <div className="row" style={{ padding: '8px 0' }}>
                    <span className="grow">Provider wallet deposits</span>
                    <b className="tabular">KES {adminBanking.providerDepositsTotal.toLocaleString()}</b>
                  </div>
                  <div className="row" style={{ padding: '8px 0' }}>
                    <span className="grow">Public coin deposits</span>
                    <b className="tabular">KES {adminBanking.publicCoinDepositsTotal.toLocaleString()}</b>
                  </div>
                  <div className="row" style={{ padding: '8px 0' }}>
                    <span className="grow">Private show revenues (20 Coins/min)</span>
                    <b className="tabular">KES {(adminBanking.liveShowRevenueTotal ?? 0).toLocaleString()}</b>
                  </div>
                  <div className="row" style={{ padding: '8px 0' }}>
                    <span className="grow mut">Subscriptions earned (wallet debits)</span>
                    <b className="mut tabular">KES {adminBanking.subscriptionsTotal.toLocaleString()}</b>
                  </div>
                </div>

                <div className="section-head">
                  <h2>Monthly revenue ({adminBanking.activeYear})</h2>
                </div>
                {adminBanking.monthlyBreakdown.some((m) => m.total > 0) ? (
                  <div className="card">
                    <div className="wk" style={{ height: '72px' }}>
                      {(() => {
                        const maxVal = Math.max(
                          1,
                          ...adminBanking.monthlyBreakdown.map((m) => m.total)
                        );
                        return adminBanking.monthlyBreakdown.map((m) => (
                          <div key={m.month} title={`${m.month}: KES ${m.total}`}>
                            <i
                              style={{
                                height: `${Math.max(m.total > 0 ? 8 : 2, Math.round((m.total / maxVal) * 44))}px`,
                                opacity: m.total > 0 ? (m.isCurrent ? 1 : 0.72) : 0.2,
                              }}
                            />
                            <span style={{ color: m.isCurrent ? 'var(--ink)' : undefined }}>
                              {m.month}
                            </span>
                          </div>
                        ));
                      })()}
                    </div>
                  </div>
                ) : (
                  <div className="card">
                    <div className="mut">No cash deposits recorded in {adminBanking.activeYear} yet.</div>
                  </div>
                )}

                <div className="section-head">
                  <h2>Recent ledger ({adminBanking.activeYear})</h2>
                  <span className="section-count">{adminBanking.recentEntries.length}</span>
                </div>
                {adminBanking.recentEntries.length ? (
                  <div className="list-group">
                    {adminBanking.recentEntries.map((entry) => (
                      <div className="row" key={entry.id}>
                        <div className="grow">
                          <b>{entry.label}</b>
                          <div className="mut tabular">
                            <span className="mono">{entry.code}</span> · {new Date(entry.createdAt).toLocaleDateString()}
                          </div>
                        </div>
                        <b className="tabular" style={{ color: entry.source === 'subscription' ? 'var(--mut)' : 'var(--ok)' }}>
                          {entry.source === 'subscription' ? 'SUB ' : '+'}KES {entry.amount.toLocaleString()}
                        </b>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="card">
                    <div className="mut">No entries recorded yet for {adminBanking.activeYear}.</div>
                  </div>
                )}

                <div className="section-head">
                  <h2>Archived years (Archive)</h2>
                  <span className="section-count">{adminBanking.archivedYears.length}</span>
                </div>
                {adminBanking.archivedYears.length ? (
                  adminBanking.archivedYears.map((arch) => (
                    <div className="card" style={{ marginTop: '8px' }} key={`${arch.year}-${arch.closedAt}`}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <b>{arch.archiveLabel}</b>
                        <b className="tabular" style={{ color: 'var(--ok)' }}>
                          KES {arch.totalRevenue.toLocaleString()}
                        </b>
                      </div>
                      <div className="mut tabular" style={{ marginTop: '5px' }}>
                        Providers: KES {arch.providerDepositsTotal.toLocaleString()} · Public: KES{' '}
                        {arch.publicCoinDepositsTotal.toLocaleString()} · Shows: KES{' '}
                        {(arch.liveShowRevenueTotal ?? 0).toLocaleString()} · Subs: KES{' '}
                        {arch.subscriptionsTotal.toLocaleString()}
                      </div>
                      <div className="mut tabular" style={{ marginTop: '3px' }}>
                        {arch.entryCount} entries · Closed {new Date(arch.closedAt).toLocaleDateString()}
                      </div>
                    </div>
                  ))
                ) : (
                  <div className="card">
                    <div className="mut">No archived years yet. Closing a year moves it here and opens the next year.</div>
                  </div>
                )}
              </>
            )}
            <AgencyAdminPanel
              agencies={adminAgencies}
              audit={adminAgencyAudit}
              revenue={adminAgencyRevenue}
              apiFetch={apiFetch}
              toast={toast}
              onChanged={() => {
                fetchAdminDashboard();
                refreshBootstrap();
              }}
            />
          </>
        )}
      </div>

      {/* Manual M-Pesa Deposit Popup Modal */}
      {depositModalOpen && (
        <div className="pop-modal-backdrop" role="dialog" aria-modal="true" aria-label="Manual M-Pesa deposit">
          <div className="pop-modal">
            <div className="modal-head">
              <div>
                <div className="dash-kicker">Wallet Funding</div>
                <h2 style={{ margin: 0 }}>
                  {activeRole === 'public' ? 'Deposit Coins (1 Coin = KES 1)' : 'Manual M-Pesa deposit'}
                </h2>
              </div>
              <button
                type="button"
                className="chip"
                style={{ minHeight: '32px', padding: '4px 10px' }}
                onClick={() => setDepositModalOpen(false)}
                aria-label="Close deposit modal"
              >
                ×
              </button>
            </div>
            <div className="mut">
              Pay manually via M-Pesa, then enter your transaction code and amount paid for admin
              verification.
            </div>
            <input
              id="mp"
              className="pop-input mono"
              placeholder="M-Pesa code (e.g. RC41X8K2LM)"
              value={mpesaCode}
              onChange={(e) => setMpesaCode(e.target.value)}
            />
            <input
              id="mp-amt"
              className="pop-input tabular"
              type="number"
              inputMode="numeric"
              placeholder="Amount paid (KES)"
              value={depositAmount}
              onChange={(e) => setDepositAmount(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleFinishDeposit();
              }}
            />
            <div className="grid" style={{ marginTop: '12px' }}>
              <button
                className="btn ghost sm"
                onClick={() => setDepositModalOpen(false)}
              >
                Cancel
              </button>
              <button className="btn sm" onClick={handleFinishDeposit}>
                Finish
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Provider Cash Withdrawal Popup Modal */}
      {withdrawModalOpen && (
        <div className="pop-modal-backdrop" role="dialog" aria-modal="true" aria-label="Cash withdrawal">
          <div className="pop-modal">
            <div className="modal-head">
              <div>
                <div className="dash-kicker">Payout Request</div>
                <h2 style={{ margin: 0 }}>Withdraw coins to cash</h2>
              </div>
              <button
                type="button"
                className="chip"
                style={{ minHeight: '32px', padding: '4px 10px' }}
                onClick={() => setWithdrawModalOpen(false)}
                aria-label="Close withdrawal modal"
              >
                ×
              </button>
            </div>
            <div className="mut tabular">
              Available: KES {providerDash.balance.toLocaleString()} ({providerDash.balance.toLocaleString()} Coins · 1 Coin = KES 1)
            </div>
            <input
              className="pop-input tabular"
              type="tel"
              placeholder="M-Pesa phone number"
              value={withdrawPhone}
              onChange={(e) => setWithdrawPhone(e.target.value)}
            />
            <input
              className="pop-input tabular"
              type="number"
              inputMode="numeric"
              placeholder="Amount to withdraw (KES)"
              value={withdrawAmount}
              onChange={(e) => setWithdrawAmount(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleWithdrawCash();
              }}
            />
            <div className="grid" style={{ marginTop: '12px' }}>
              <button
                className="btn ghost sm"
                onClick={() => setWithdrawModalOpen(false)}
              >
                Cancel
              </button>
              <button className="btn sm" onClick={handleWithdrawCash}>
                Withdraw
              </button>
            </div>
          </div>
        </div>
      )}

      {agencyListOpen && (
        <AgencyList
          agencies={agencies.map((a) => ({
            ...a,
            avatarUrl: resolveAvatarUrl(a.avatarUrl, a.userId, avatarVersions),
          }))}
          onClose={() => setAgencyListOpen(false)}
          onOpen={(id) => {
            setAgencyListOpen(false);
            setAgencyProfileId(id);
          }}
          onChat={(a) => handleOpenAgencyChat(a)}
        />
      )}
      {activeAgencyView && (
        <AgencyCardModal
          agency={activeAgencyView}
          starred={starredAccountIds.includes(providerAccountKey(activeAgencyView.id))}
          isSelf={myProviderProfile?.id === activeAgencyView.id}
          onToggleStar={(a) => handleToggleStar(providerAccountKey(a.id))}
          onClose={() => {
            setAgencyViewId(null);
            setAgencyProfileFallback(null);
          }}
          onChat={(a) => handleOpenAgencyChat(a)}
          onVisitProfile={(a) => {
            setAgencyViewId(null);
            setAgencyProfileId(a.id);
          }}
        />
      )}
      {activeAgencyProfile && (
        <AgencyProfileModal
          agency={activeAgencyProfile}
          starred={starredAccountIds.includes(providerAccountKey(activeAgencyProfile.id))}
          isSelf={myProviderProfile?.id === activeAgencyProfile.id}
          onToggleStar={(a) => handleToggleStar(providerAccountKey(a.id))}
          onBack={() => {
            const id = activeAgencyProfile.id;
            setAgencyProfileId(null);
            setAgencyViewId(id);
          }}
          onClose={() => {
            setAgencyProfileId(null);
            setAgencyProfileFallback(null);
          }}
          onChat={(a) => handleOpenAgencyChat(a)}
        />
      )}
      {agencyFormMode && (
        <AgencyForm
          mode={agencyFormMode}
          initial={
            agencyFormMode === 'edit' && myProviderProfile?.agency
              ? { id: myProviderProfile.id, name: myProviderProfile.n, ...myProviderProfile.agency }
              : null
          }
          apiFetch={apiFetch}
          toast={toast}
          onClose={() => setAgencyFormMode(null)}
          onSaved={async (res) => {
            const r = res as { token?: string; user?: UserSession };
            setAgencyFormMode(null);
            if (r.token && r.user) {
              tokenRef.current = r.token;
              setToken(r.token);
              setUser(r.user);
              setTab('home');
              await refreshBootstrap(r.token);
            } else {
              await refreshBootstrap();
            }
          }}
        />
      )}

      {/* Red Service Provider Map Pin Summary Card Modal */}
      {pinModalProvider && (
        <div
          className="pop-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Service provider summary"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setPinModalProviderId(null);
              setPinModalFallbackProvider(null);
            }
          }}
        >
          <div className="pop-modal">
            <div className="modal-head">
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <span className={`pop-role-chip ${pinModalProvider.kind === 'agency' ? 'ag' : 'sp'}`}>
                  {pinModalProvider.kind === 'agency' ? 'AG' : 'SP'}
                </span>
                <span
                  className="badge-tag"
                  style={{
                    background: pinModalProvider.kind === 'agency' ? '#2563EB' : '#FE2C55',
                    color: '#FFFFFF',
                    border: '1px solid rgba(255,255,255,0.35)',
                  }}
                >
                  {pinModalProvider.kind === 'agency' ? '● Agency' : '● Service Provider'}
                </span>
                {pinModalProvider.id > 0 && (
                  <StarButton
                    count={pinModalProvider.starCount ?? 0}
                    starred={starredAccountIds.includes(providerAccountKey(pinModalProvider.id))}
                    disabled={Boolean(myProviderProfile && myProviderProfile.id === pinModalProvider.id)}
                    onClick={() => handleToggleStar(providerAccountKey(pinModalProvider.id))}
                  />
                )}
              </div>
              <button
                type="button"
                className="chip"
                style={{ minHeight: '32px', padding: '4px 10px' }}
                onClick={() => {
                  setPinModalProviderId(null);
                  setPinModalFallbackProvider(null);
                }}
                aria-label="Close provider card"
              >
                ×
              </button>
            </div>

            <div className="row" style={{ border: 0, padding: '2px 0 6px' }}>
              <UserAvatar
                url={resolveAvatarUrl(pinModalProvider.avatarUrl, pinModalProvider.userId, avatarVersions)}
                initials={pinModalProvider.i}
                style={{ background: pinModalProvider.kind === 'agency' ? '#2563EB' : '#FE2C55', color: '#FFFFFF' }}
              />
              <div className="grow">
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                  <span className={`pop-role-chip ${pinModalProvider.kind === 'agency' ? 'ag' : 'sp'}`}>
                    {pinModalProvider.kind === 'agency' ? 'AG' : 'SP'}
                  </span>
                  <b style={{ fontSize: '17px' }}>{pinModalProvider.n}</b>
                </div>
                <div className="mut tabular">
                  {pinModalProvider.t} · {pinModalProvider.d} m away
                </div>
                {(pinModalProvider.age ||
                  (typeof pinModalProvider.weightKg === 'number' && pinModalProvider.weightKg > 0) ||
                  pinModalProvider.tribeOrRace ||
                  pinModalProvider.gender) && (
                  <div className="mut">
                    {[
                      pinModalProvider.age ? `Age ${pinModalProvider.age}` : null,
                      typeof pinModalProvider.weightKg === 'number' && pinModalProvider.weightKg > 0
                        ? `Weight: ${pinModalProvider.weightKg} kg`
                        : null,
                      pinModalProvider.tribeOrRace || null,
                      pinModalProvider.gender || null,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </div>
                )}
              </div>
              {(pinModalProvider.vipBadge ||
                pinModalProvider.bdsmBadge ||
                (pinModalProvider.hasLiveShow && pinModalProvider.subscribed)) && (
                <div className="corner-badges">
                  {pinModalProvider.vipBadge && <span className="badge-tag badge-vip">VIP</span>}
                  {pinModalProvider.bdsmBadge && <span className="badge-tag badge-bdsm">BDSM</span>}
                  {pinModalProvider.hasLiveShow && pinModalProvider.subscribed && (
                    <span className="badge-tag badge-live-show">● LIVE CUM SHOW</span>
                  )}
                </div>
              )}
            </div>

            {pinModalProvider.photos && pinModalProvider.photos.length > 0 ? (
              <div className="pin-summary-photos">
                {pinModalProvider.photos.slice(0, 2).map((phItem) => (
                  <div className="pin-summary-photo" key={phItem.id}>
                    <img src={phItem.url} alt={phItem.caption || pinModalProvider.n} />
                  </div>
                ))}
              </div>
            ) : (
              <div className="card" style={{ marginTop: '8px', textAlign: 'center' }}>
                <div className="mut">No photo uploaded yet</div>
              </div>
            )}

            {pinModalProvider.sv.length > 0 && (
              <div className="card" style={{ marginTop: '10px' }}>
                <div className="dash-kicker" style={{ marginBottom: '6px' }}>
                  SERVICES &amp; PRICES (PAY PROVIDER DIRECTLY)
                </div>
                {(pinModalProvider.outcallPrice !== null || pinModalProvider.incallPrice !== null) && (
                  <div
                    className="tabular"
                    style={{
                      display: 'flex',
                      gap: '12px',
                      padding: '4px 0 8px',
                      borderBottom: '1px solid rgba(255,255,255,0.07)',
                      marginBottom: '6px',
                      fontSize: '13px',
                    }}
                  >
                    {pinModalProvider.serviceMode}
                    {pinModalProvider.outcallPrice !== null
                      ? ` · Outcall: KES ${pinModalProvider.outcallPrice.toLocaleString()}`
                      : ''}
                    {pinModalProvider.incallPrice !== null
                      ? ` · Incall: KES ${pinModalProvider.incallPrice.toLocaleString()}`
                      : ''}
                  </div>
                )}
                <div style={{ display: 'flex', flexDirection: 'column', gap: '5px' }}>
                  {pinModalProvider.sv.map((svc) => (
                    <div
                      key={svc[0]}
                      style={{ display: 'flex', justifyContent: 'space-between', fontSize: '13px' }}
                    >
                      <span>{svc[0]}</span>
                      <b className="tabular">KES {svc[1].toLocaleString()}</b>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="card" style={{ marginTop: '8px' }}>
              <div className="dash-kicker">Contact</div>
              <div className="mut tabular" style={{ marginTop: '3px', color: pinModalProvider.subscribed ? 'var(--ink)' : 'var(--warn)' }}>
                {pinModalProvider.subscribed
                  ? pinModalProvider.ph
                    ? `${pinModalProvider.ph} · ${pinModalProvider.contactPref}`
                    : pinModalProvider.contactPref
                  : 'Subscription expired — contact locked'}
              </div>
            </div>

            <div className="grid" style={{ marginTop: '12px' }}>
              <button
                type="button"
                className="btn ghost sm"
                onClick={() => {
                  setPinModalProviderId(null);
                  setPinModalFallbackProvider(null);
                }}
              >
                Close
              </button>
              {activeRole === 'public' && providers.some((p) => p.id === pinModalProvider.id) && (
                <button
                  type="button"
                  className="btn sm"
                  onClick={() => {
                    const idx = providers.findIndex((p) => p.id === pinModalProvider.id);
                    if (idx >= 0) setSelectedIndex(idx);
                    setPinModalProviderId(null);
                    setPinModalFallbackProvider(null);
                    setTab('home');
                    setOverlay(null);
                    setStage('profile');
                  }}
                >
                  Visit provider profile
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Yellow Public User Map Pin Modal */}
      {pinModalCustomer && (
        <div
          className="pop-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Public user details"
          onClick={(e) => {
            if (e.target === e.currentTarget) setPinModalCustomer(null);
          }}
        >
          <div className="pop-modal">
            <div className="modal-head">
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <span className="pop-role-chip pu">PU</span>
                <span
                  className="badge-tag"
                  style={{ background: '#FACC15', color: '#010101', border: '1px solid rgba(255,255,255,0.45)' }}
                >
                  ● Public User
                </span>
                <StarButton
                  count={pinModalCustomer.starCount ?? 0}
                  starred={starredAccountIds.includes(publicAccountKey(pinModalCustomer.id))}
                  disabled={pinModalCustomer.id === user?.id}
                  onClick={() => handleToggleStar(publicAccountKey(pinModalCustomer.id))}
                />
              </div>
              <button
                type="button"
                className="chip"
                style={{ minHeight: '32px', padding: '4px 10px' }}
                onClick={() => setPinModalCustomer(null)}
                aria-label="Close public user card"
              >
                ×
              </button>
            </div>

            {(() => {
              const custAvatar = resolveAvatarUrl(
                pinModalCustomer.avatarUrl,
                pinModalCustomer.userId || pinModalCustomer.id,
                avatarVersions
              );
              return (
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '2px 0 6px' }}>
                  <UserAvatar url={custAvatar} initials={pinModalCustomer.initials} />
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                      <span className="pop-role-chip pu">PU</span>
                      <b style={{ fontSize: '18px' }}>{pinModalCustomer.name}</b>
                    </div>
                    <div className="mut tabular">
                      {pinModalCustomer.distanceM === 0
                        ? 'Your location on the map'
                        : `${pinModalCustomer.distanceM} m away`}
                    </div>
                  </div>
                </div>
              );
            })()}

            <div className="card" style={{ marginTop: '8px' }}>
              <div className="dash-kicker">Service wanted</div>
              <div style={{ marginTop: '3px', fontSize: '13.5px', color: 'var(--ink)' }}>
                {pinModalCustomer.wantedService?.trim()
                  ? pinModalCustomer.wantedService
                  : 'Not specified yet'}
              </div>
            </div>

            <div className="grid" style={{ marginTop: '8px' }}>
              <div className="card">
                <div className="dash-kicker">Proposed price</div>
                <div className="tabular" style={{ marginTop: '3px', fontSize: '13.5px', fontWeight: 700, color: 'var(--ink)' }}>
                  {pinModalCustomer.proposedPrice
                    ? `KES ${pinModalCustomer.proposedPrice.toLocaleString()}`
                    : 'Not specified'}
                </div>
              </div>
              <div className="card">
                <div className="dash-kicker">Phone number</div>
                <div className="mut tabular" style={{ marginTop: '3px', color: pinModalCustomer.revealPhone && pinModalCustomer.phone ? 'var(--ink)' : undefined }}>
                  {pinModalCustomer.revealPhone && pinModalCustomer.phone
                    ? `📞 ${pinModalCustomer.phone}`
                    : 'Hidden by user'}
                </div>
              </div>
            </div>

            {activeRole === 'provider' && pinModalCustomer.id !== user?.id ? (
              <div className="grid" style={{ marginTop: '12px' }}>
                <button
                  type="button"
                  className="btn ghost sm"
                  onClick={() => {
                    const target = pinModalCustomer;
                    setPinModalCustomer(null);
                    handleOpenCustomerChat(target);
                  }}
                >
                  Chat
                </button>
                <button
                  type="button"
                  className="btn sm"
                  onClick={() => {
                    const target = pinModalCustomer;
                    setSelectedCustomer(target);
                    setPinModalCustomer(null);
                    setTab('home');
                    setOverlay('cust_offer');
                  }}
                >
                  Send offer
                </button>
              </div>
            ) : (
              <button
                type="button"
                className="btn sm"
                style={{ marginTop: '12px' }}
                onClick={() => setPinModalCustomer(null)}
              >
                Close
              </button>
            )}
          </div>
        </div>
      )}

      {/* Text Chat Modal (Service Provider <-> Public User) */}
      {(chatModalCustomer || chatModalProvider) && (
        <div
          className="pop-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Text chat modal"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setChatModalCustomer(null);
              setChatModalProvider(null);
            }
          }}
        >
          <div className="pop-modal" style={{ display: 'flex', flexDirection: 'column', maxHeight: '82%' }}>
            <div className="modal-head" style={{ marginBottom: '6px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
                <span
                  className="badge-tag"
                  style={
                    chatModalCustomer
                      ? { background: '#FACC15', color: '#010101', border: '1px solid rgba(255,255,255,0.45)' }
                      : chatModalProvider?.kind === 'agency'
                        ? { background: '#2563EB', color: '#FFFFFF', border: '1px solid rgba(255,255,255,0.35)' }
                        : { background: '#FE2C55', color: '#FFFFFF', border: '1px solid rgba(255,255,255,0.35)' }
                  }
                >
                  {chatModalCustomer
                    ? '● Public User'
                    : chatModalProvider?.kind === 'agency'
                      ? '● Agency'
                      : '● Service Provider'}
                </span>
                <b style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {chatModalCustomer ? chatModalCustomer.name : chatModalProvider?.n}
                </b>
              </div>
              <button
                type="button"
                className="chip"
                style={{ minHeight: '32px', padding: '4px 10px' }}
                onClick={() => {
                  setChatModalCustomer(null);
                  setChatModalProvider(null);
                }}
                aria-label="Close chat modal"
              >
                ×
              </button>
            </div>

            <div className="mut tabular" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
              <span>
                {chatModalCustomer
                  ? `${chatModalCustomer.distanceM} m away${
                      chatModalCustomer.wantedService ? ` · ${chatModalCustomer.wantedService}` : ''
                    }`
                  : chatModalProvider?.kind === 'agency'
                    ? `${chatModalProvider.location ? `${chatModalProvider.location}, ` : ''}${chatModalProvider.city || 'Agency'}`
                    : `${chatModalProvider?.d ?? 0} m away · ${chatModalProvider?.t || ''}`}
              </span>
              {chatModalCustomer && sanitizeTelHref(chatModalCustomer.phone) && (
                <a
                  href={sanitizeTelHref(chatModalCustomer.phone)!}
                  className="chip on"
                  style={{
                    textDecoration: 'none',
                    minHeight: '28px',
                    padding: '2px 10px',
                    fontSize: '12px',
                  }}
                >
                  📞 Call {chatModalCustomer.phone}
                </a>
              )}
              {!chatModalCustomer && chatModalProvider?.kind === 'agency' && sanitizeTelHref(chatModalProvider.ph) && (
                <a
                  href={sanitizeTelHref(chatModalProvider.ph)!}
                  className="chip on"
                  style={{
                    textDecoration: 'none',
                    minHeight: '28px',
                    padding: '2px 10px',
                    fontSize: '12px',
                  }}
                >
                  📞 Call {chatModalProvider.ph}
                </a>
              )}
            </div>

            <div
              ref={modalChatListRef}
              style={{
                display: 'flex',
                flexDirection: 'column',
                marginTop: '10px',
                padding: '10px',
                borderRadius: '14px',
                background: 'rgba(255,255,255,0.03)',
                border: '1px solid rgba(255,255,255,0.08)',
                minHeight: '150px',
                maxHeight: '250px',
                overflowY: 'auto',
              }}
            >
              {modalChatMsgs.length ? (
                modalChatMsgs.map((m, idx) => {
                  const isMe = chatModalCustomer ? m[0] === 'p' : m[0] === 'u';
                  return (
                    <div key={idx} className={`bub${isMe ? ' me' : ''}`}>
                      {m[1]}
                    </div>
                  );
                })
              ) : (
                <div className="mut" style={{ textAlign: 'center', margin: 'auto 0' }}>
                  Start the conversation below.
                </div>
              )}
            </div>

            <div style={{ display: 'flex', gap: '8px', marginTop: '10px', alignItems: 'center' }}>
              <input
                ref={modalChatInputRef}
                className="pop-input"
                style={{ marginTop: 0, flex: 1, fontFamily: EMOJI_FONT_STACK }}
                placeholder={
                  chatModalCustomer
                    ? `Message ${chatModalCustomer.name}...`
                    : `Message ${chatModalProvider?.n || 'provider'}...`
                }
                value={modalChatDraft}
                onChange={(e) => setModalChatDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleSendModalChat();
                }}
              />
              <EmojiToggleButton
                size={34}
                open={directEmojiTarget === 'modal'}
                buttonRef={modalEmojiBtnRef}
                onToggle={() => setDirectEmojiTarget((v) => (v === 'modal' ? null : 'modal'))}
              />
              <button
                type="button"
                className="btn"
                style={{ width: '48px', marginTop: 0, fontSize: '20px' }}
                aria-label="Send chat message"
                onClick={handleSendModalChat}
              >
                ↑
              </button>
            </div>
          </div>
        </div>
      )}

      <EmojiPopover
        open={directEmojiTarget !== null}
        anchored
        triggerRef={directEmojiTarget === 'modal' ? modalEmojiBtnRef : directEmojiBtnRef}
        onSelect={handleSelectDirectEmoji}
        onClose={() => setDirectEmojiTarget(null)}
      />

      {navTabs.length > 0 && (
        <nav className="pop-nav" id="nav">
          {navTabs.map(([tKey, label]) => (
            <button
              key={tKey}
              className={tab === tKey ? 'on' : ''}
              onClick={() => {
                setTab(tKey);
                setOverlay(null);
              }}
            >
              {label}
            </button>
          ))}
        </nav>
      )}
    </div>
  );
}
