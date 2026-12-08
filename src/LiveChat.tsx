import { Pencil, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import {
  EMOJI_FONT_STACK,
  EmojiPopover,
  EmojiToggleButton,
  countGraphemes,
  insertEmojiAtCaret,
  restoreCaret,
} from './EmojiPicker';

export type ChatKind = 'comment' | 'question' | 'gift' | 'like' | 'follow' | 'join';
export type RoleCode = 'SP' | 'AG' | 'PU';

export interface ChatItem {
  id: number;
  clientId?: string;
  at: number;
  editedAt?: number;
  kind: ChatKind;
  userId?: string;
  role?: RoleCode;
  avatarUrl?: string | null;
  name: string;
  text?: string;
  target?: string;
  amount?: number;
}

type WinMode = 'normal' | 'minimized' | 'maximized';

const MAX_RENDERED = 40;
const MAX_CHARS = 100;

const COMMENT_PALETTE: { bg: string; fg: string }[] = [
  { bg: 'rgba(190, 24, 60, 0.9)', fg: '#FFFFFF' },   // Crimson
  { bg: 'rgba(37, 244, 238, 0.92)', fg: '#0B0F17' }, // TikTok Cyan
  { bg: 'rgba(109, 40, 217, 0.9)', fg: '#FFFFFF' },  // Violet
  { bg: 'rgba(29, 78, 216, 0.9)', fg: '#FFFFFF' },   // Blue
  { bg: 'rgba(245, 158, 11, 0.94)', fg: '#0B0F17' }, // Amber
  { bg: 'rgba(4, 120, 87, 0.9)', fg: '#FFFFFF' },    // Emerald
  { bg: 'rgba(157, 23, 77, 0.9)', fg: '#FFFFFF' },   // Magenta
];

function cardStyleFor(item: ChatItem): { bg: string; fg: string } {
  if (item.kind !== 'comment' && item.kind !== 'question') {
    return { bg: 'rgba(0,0,0,0.46)', fg: '#FFFFFF' };
  }
  const key = item.userId || item.name || 'anon';
  let h = 0;
  for (let i = 0; i < key.length; i++) {
    h = ((h << 5) - h + key.charCodeAt(i)) | 0;
  }
  return COMMENT_PALETTE[Math.abs(h) % COMMENT_PALETTE.length];
}

function normalizeRoleCode(role?: string): RoleCode {
  if (role === 'AG') return 'AG';
  if (role === 'SP') return 'SP';
  return 'PU';
}

function RoleTag({ role }: { role?: string }) {
  const code = normalizeRoleCode(role);
  return (
    <span
      className={`pop-role-chip ${code.toLowerCase()}`}
      style={{ marginRight: '4px', verticalAlign: 'middle' }}
    >
      {code}
    </span>
  );
}

function ChatAvatar({
  src,
  name,
  fg,
}: {
  src?: string | null;
  name: string;
  fg: string;
}) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  if (src && !failed) {
    return (
      <img
        src={src}
        alt=""
        loading="lazy"
        onError={() => setFailed(true)}
        style={{
          width: '18px',
          height: '18px',
          borderRadius: '50%',
          objectFit: 'cover',
          flexShrink: 0,
          border: '1px solid rgba(255,255,255,0.28)',
          display: 'block',
        }}
      />
    );
  }

  const initial = (name || '?').trim().slice(0, 1).toUpperCase() || '?';
  return (
    <span
      aria-hidden="true"
      style={{
        width: '18px',
        height: '18px',
        borderRadius: '50%',
        background: fg === '#0B0F17' ? 'rgba(11,15,23,0.16)' : 'rgba(255,255,255,0.2)',
        color: fg,
        fontSize: '9.5px',
        fontWeight: 800,
        display: 'inline-grid',
        placeItems: 'center',
        flexShrink: 0,
      }}
    >
      {initial}
    </span>
  );
}

function describe(item: ChatItem): { icon: string; body: React.ReactNode; accent?: string } {
  switch (item.kind) {
    case 'comment':
      return {
        icon: '',
        body: (
          <>
            <RoleTag role={item.role} />
            <b>{item.name}</b> {item.text}
            {item.editedAt ? (
              <span style={{ fontSize: '9.5px', opacity: 0.72 }}> (edited)</span>
            ) : null}
          </>
        ),
      };
    case 'question':
      return {
        icon: 'Q',
        accent: '#25F4EE',
        body: (
          <>
            <RoleTag role={item.role} />
            <b>{item.name}</b> {item.text}
            {item.editedAt ? (
              <span style={{ fontSize: '9.5px', opacity: 0.72 }}> (edited)</span>
            ) : null}
          </>
        ),
      };
    case 'gift':
      return {
        icon: '🎁',
        accent: '#FFC107',
        body: (
          <>
            <RoleTag role={item.role} />
            <b>{item.name}</b> sent {item.amount} Coins to {item.target}
          </>
        ),
      };
    case 'like':
      return {
        icon: '❤️',
        body: (
          <>
            <RoleTag role={item.role} />
            <b>{item.name}</b> liked {item.target}
          </>
        ),
      };
    case 'follow':
      return {
        icon: '➕',
        body: (
          <>
            <RoleTag role={item.role} />
            <b>{item.name}</b> started following {item.target}
          </>
        ),
      };
    case 'join':
      return {
        icon: '👋',
        body: (
          <>
            <RoleTag role={item.role} />
            <b>{item.name}</b> just joined POPAPP
          </>
        ),
      };
  }
}

export function LiveChat({
  items,
  currentUserId,
  onSend,
  onEdit,
  onDelete,
  onOpenProfile,
  avatarVersions,
}: {
  items: ChatItem[];
  currentUserId?: string;
  onSend: (text: string, isQuestion: boolean) => Promise<void>;
  onEdit?: (id: number, text: string, isQuestion: boolean) => Promise<void>;
  onDelete?: (id: number) => Promise<void>;
  onOpenProfile?: (item: ChatItem) => void;
  avatarVersions?: Record<string, number | null>;
}) {
  const [winMode, setWinMode] = useState<WinMode>('normal');
  const [unreadCount, setUnreadCount] = useState(0);
  const [text, setText] = useState('');
  const [question, setQuestion] = useState(false);
  const [hasNew, setHasNew] = useState(false);

  const [editingId, setEditingId] = useState<number | null>(null);
  const [editDraft, setEditDraft] = useState('');
  const [editSaving, setEditSaving] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const [deletingId, setDeletingId] = useState<number | null>(null);
  const [emojiTarget, setEmojiTarget] = useState<null | 'compose' | 'edit'>(null);

  const listRef = useRef<HTMLDivElement | null>(null);
  const composeInputRef = useRef<HTMLInputElement | null>(null);
  const composeEmojiBtnRef = useRef<HTMLButtonElement | null>(null);
  const editInputRef = useRef<HTMLInputElement | null>(null);
  const editEmojiBtnRef = useRef<HTMLButtonElement | null>(null);
  const atBottomRef = useRef(true);
  const lastTopKeyRef = useRef<string | null>(null);
  const lastSeenMinKeyRef = useRef<string | null>(null);
  const lastSendRef = useRef<{ text: string; at: number }>({ text: '', at: 0 });

  const shown = items.slice(-MAX_RENDERED);
  const charCount = countGraphemes(text);

  useEffect(() => {
    if (editingId !== null && !items.some((x) => x.id === editingId)) {
      setEditingId(null);
      setEditDraft('');
      setEmojiTarget((t) => (t === 'edit' ? null : t));
    }
    if (confirmDeleteId !== null && !items.some((x) => x.id === confirmDeleteId)) {
      setConfirmDeleteId(null);
    }
  }, [items, editingId, confirmDeleteId]);

  useEffect(() => {
    if (winMode === 'minimized') {
      setEmojiTarget(null);
    }
  }, [winMode]);

  useEffect(() => {
    const keys = shown.map((it) => it.clientId ?? String(it.id));
    const latestKey = keys.length ? keys[keys.length - 1] : null;
    if (winMode !== 'minimized') {
      setUnreadCount(0);
      lastSeenMinKeyRef.current = latestKey;
      return;
    }
    if (!latestKey) return;
    if (!lastSeenMinKeyRef.current) {
      lastSeenMinKeyRef.current = latestKey;
      return;
    }
    if (lastSeenMinKeyRef.current !== latestKey) {
      const idx = keys.lastIndexOf(lastSeenMinKeyRef.current);
      const added = idx >= 0 ? keys.length - 1 - idx : keys.length;
      if (added > 0) {
        setUnreadCount((c) => c + added);
      }
      lastSeenMinKeyRef.current = latestKey;
    }
  }, [shown, winMode]);

  useEffect(() => {
    const el = listRef.current;
    const lastItem = shown.length ? shown[shown.length - 1] : null;
    const latestKey = lastItem ? lastItem.clientId ?? String(lastItem.id) : null;
    const isNewItem = latestKey !== null && latestKey !== lastTopKeyRef.current;
    lastTopKeyRef.current = latestKey;

    if (!el || winMode === 'minimized') return;
    if (editingId !== null) return;
    if (atBottomRef.current) {
      el.scrollTop = el.scrollHeight;
      setHasNew(false);
    } else if (isNewItem) {
      setHasNew(true);
    }
  }, [shown, winMode, editingId]);

  const handleScroll = () => {
    const el = listRef.current;
    if (!el) return;
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight <= 24;
    atBottomRef.current = nearBottom;
    if (nearBottom) {
      setHasNew(false);
    }
  };

  const jumpToBottom = () => {
    const el = listRef.current;
    if (!el) return;
    atBottomRef.current = true;
    setHasNew(false);
    el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
    el.scrollTop = el.scrollHeight;
  };

  const startEdit = (it: ChatItem) => {
    setConfirmDeleteId(null);
    setEditingId(it.id);
    setEditDraft(it.text || '');
    window.setTimeout(() => {
      const inp = editInputRef.current;
      if (inp) {
        inp.focus();
        const len = inp.value.length;
        inp.setSelectionRange(len, len);
      }
    }, 0);
  };

  const cancelEdit = () => {
    setEditingId(null);
    setEditDraft('');
    setEmojiTarget((t) => (t === 'edit' ? null : t));
  };

  const saveEdit = async (it: ChatItem) => {
    if (!onEdit || editSaving) return;
    const normalizedDraft = editDraft.replace(/[ \t\r\n]+/g, ' ').trim();
    const normalizedOriginal = (it.text || '').replace(/[ \t\r\n]+/g, ' ').trim();
    if (
      !normalizedDraft ||
      countGraphemes(normalizedDraft) > MAX_CHARS ||
      normalizedDraft === normalizedOriginal
    ) {
      return;
    }
    setEditSaving(true);
    try {
      await onEdit(it.id, normalizedDraft, it.kind === 'question');
      setEditingId(null);
      setEditDraft('');
      setEmojiTarget((t) => (t === 'edit' ? null : t));
    } catch {
      /* toast handled by caller */
    } finally {
      setEditSaving(false);
    }
  };

  const confirmDelete = async (id: number) => {
    if (!onDelete || deletingId === id) return;
    setDeletingId(id);
    try {
      await onDelete(id);
      setConfirmDeleteId(null);
    } finally {
      setDeletingId(null);
    }
  };

  const send = () => {
    const t = text.replace(/[ \t\r\n]+/g, ' ').trim();
    if (!t || countGraphemes(t) > MAX_CHARS) return;

    const now = Date.now();
    if (lastSendRef.current.text === t && now - lastSendRef.current.at < 120) return;
    lastSendRef.current = { text: t, at: now };
    setText('');
    setEmojiTarget((prev) => (prev === 'compose' ? null : prev));
    atBottomRef.current = true;
    setHasNew(false);
    void onSend(t, question).catch(() => undefined);
  };

  const handleSelectEmoji = (emoji: string) => {
    if (emojiTarget === 'edit') {
      if (countGraphemes(editDraft) >= MAX_CHARS) return;
      const { nextValue, nextCaret } = insertEmojiAtCaret(editInputRef.current, editDraft, emoji);
      if (countGraphemes(nextValue) > MAX_CHARS) return;
      setEditDraft(nextValue);
      restoreCaret(editInputRef.current, nextCaret);
      return;
    }
    if (emojiTarget === 'compose') {
      if (countGraphemes(text) >= MAX_CHARS) return;
      const { nextValue, nextCaret } = insertEmojiAtCaret(composeInputRef.current, text, emoji);
      if (countGraphemes(nextValue) > MAX_CHARS) return;
      setText(nextValue);
      restoreCaret(composeInputRef.current, nextCaret);
    }
  };

  const isMinimized = winMode === 'minimized';
  const isMaximized = winMode === 'maximized';

  return (
    <div
      aria-label="Live chat"
      style={{
        position: 'absolute',
        left: '10px',
        bottom: '56px',
        width: isMaximized ? 'calc(100% - 62px)' : 'min(52%, 230px)',
        maxHeight: isMinimized
          ? '28px'
          : isMaximized
            ? 'min(70%, calc(100% - 110px))'
            : '176px',
        zIndex: 6,
        pointerEvents: 'none',
        display: 'flex',
        flexDirection: 'column',
        gap: '4px',
        transition: 'width 150ms ease, max-height 150ms ease',
      }}
    >
      <style>{`
        @keyframes lcIn{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:translateY(0)}}
        .lc-scroll::-webkit-scrollbar{width:3px}
        .lc-scroll::-webkit-scrollbar-thumb{background:rgba(255,255,255,0.28);border-radius:999px}
        .lc-avatar-btn:hover{transform:scale(1.1);filter:brightness(1.08)}
        .lc-act-btn:hover{opacity:1 !important}
        .lc-win-btn:hover{background:rgba(255,255,255,0.14) !important;color:#fff !important}
      `}</style>

      {/* Slim Word-style title bar */}
      <div
        role={isMinimized ? 'button' : undefined}
        tabIndex={isMinimized ? 0 : undefined}
        aria-label={isMinimized ? 'Restore live chat' : undefined}
        onClick={() => {
          if (isMinimized) {
            setWinMode('normal');
          }
        }}
        onKeyDown={(e) => {
          if (isMinimized && (e.key === 'Enter' || e.key === ' ')) {
            e.preventDefault();
            setWinMode('normal');
          }
        }}
        onDoubleClick={(e) => {
          if ((e.target as HTMLElement).closest('button.lc-win-btn')) return;
          setWinMode((m) => (m === 'maximized' ? 'normal' : 'maximized'));
        }}
        style={{
          height: '28px',
          minHeight: '28px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '4px',
          padding: '0 2px 0 8px',
          borderRadius: '10px',
          border: '1px solid rgba(255,255,255,0.16)',
          background: 'rgba(13,15,23,0.82)',
          backdropFilter: 'blur(6px)',
          color: '#FFFFFF',
          pointerEvents: 'auto',
          cursor: isMinimized ? 'pointer' : 'default',
          userSelect: 'none',
          flexShrink: 0,
        }}
      >
        <span
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '6px',
            minWidth: 0,
            fontSize: '11px',
            fontWeight: 800,
            letterSpacing: '0.02em',
          }}
        >
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            Live Chat
          </span>
          {isMinimized && unreadCount > 0 && (
            <span
              className="tabular"
              aria-label={`${unreadCount} unread messages`}
              style={{
                background: '#FE2C55',
                color: '#FFFFFF',
                fontSize: '9.5px',
                fontWeight: 800,
                padding: '1px 5px',
                borderRadius: '999px',
                lineHeight: 1.2,
              }}
            >
              {unreadCount > 99 ? '99+' : unreadCount}
            </span>
          )}
        </span>
        <span style={{ display: 'inline-flex', alignItems: 'center', flexShrink: 0 }}>
          <button
            type="button"
            className="lc-win-btn"
            aria-label="Minimize live chat"
            title="Minimize"
            onClick={(e) => {
              e.stopPropagation();
              setWinMode('minimized');
            }}
            style={{
              minWidth: '28px',
              minHeight: '28px',
              border: 0,
              borderRadius: '6px',
              background: 'transparent',
              color: 'rgba(255,255,255,0.84)',
              fontSize: '13px',
              fontWeight: 800,
              lineHeight: 1,
              cursor: 'pointer',
              display: 'inline-grid',
              placeItems: 'center',
              padding: 0,
            }}
          >
            —
          </button>
          <button
            type="button"
            className="lc-win-btn"
            aria-label={isMaximized || isMinimized ? 'Restore live chat' : 'Maximize live chat'}
            title={isMaximized || isMinimized ? 'Restore' : 'Maximize'}
            onClick={(e) => {
              e.stopPropagation();
              setWinMode((m) => (m === 'normal' ? 'maximized' : 'normal'));
            }}
            style={{
              minWidth: '28px',
              minHeight: '28px',
              border: 0,
              borderRadius: '6px',
              background: 'transparent',
              color: 'rgba(255,255,255,0.84)',
              fontSize: '13px',
              fontWeight: 700,
              lineHeight: 1,
              cursor: 'pointer',
              display: 'inline-grid',
              placeItems: 'center',
              padding: 0,
            }}
          >
            {isMaximized || isMinimized ? '❐' : '□'}
          </button>
        </span>
      </div>

      {!isMinimized && (
        <div
          ref={listRef}
          role="log"
          aria-live="polite"
          onScroll={handleScroll}
          className="lc-scroll"
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: '3px',
            flex: isMaximized ? '1 1 auto' : '0 1 auto',
            minHeight: 0,
            maxHeight: isMaximized ? '100%' : '108px',
            overflowY: 'auto',
            pointerEvents: 'auto',
            scrollbarWidth: 'thin',
            scrollbarColor: 'rgba(255,255,255,0.28) transparent',
            paddingRight: '2px',
          }}
        >
          {shown.map((it, idx) => {
            const d = describe(it);
            const palette = cardStyleFor(it);
            const resolvedAvatar =
              it.userId && avatarVersions && it.userId in avatarVersions
                ? avatarVersions[it.userId] !== null
                  ? `/api/avatars/${it.userId}?v=${avatarVersions[it.userId]}`
                  : null
                : it.avatarUrl ?? null;

            const isChatPost = it.kind === 'comment' || it.kind === 'question';
            const isOwn = Boolean(
              currentUserId && it.userId === currentUserId && isChatPost && it.id > 0
            );
            const isBeingEdited = editingId !== null && editingId === it.id;
            const isConfirmingDelete = confirmDeleteId !== null && confirmDeleteId === it.id;

            const normalizedDraft = editDraft.replace(/[ \t\r\n]+/g, ' ').trim();
            const normalizedOrig = (it.text || '').replace(/[ \t\r\n]+/g, ' ').trim();
            const editCount = countGraphemes(editDraft);
            const canSaveEdit =
              !editSaving &&
              normalizedDraft.length > 0 &&
              countGraphemes(normalizedDraft) <= MAX_CHARS &&
              normalizedDraft !== normalizedOrig;

            return (
              <div
                key={it.clientId ?? it.id}
                style={{
                  marginTop: idx === 0 ? 'auto' : undefined,
                  animation: 'lcIn 0.14s cubic-bezier(0.22, 1, 0.36, 1)',
                  background: palette.bg,
                  color: palette.fg,
                  fontFamily: EMOJI_FONT_STACK,
                  fontSize: '11.5px',
                  lineHeight: 1.3,
                  padding: '3px 7px',
                  borderRadius: '10px',
                  borderLeft: d.accent ? `2px solid ${d.accent}` : '2px solid transparent',
                  outline: isBeingEdited ? '1.5px solid #25F4EE' : undefined,
                  wordBreak: 'break-word',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '4px',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'flex-start', gap: '5px' }}>
                  {it.userId && onOpenProfile ? (
                    <button
                      type="button"
                      className="lc-avatar-btn"
                      aria-label={`View ${it.name}'s profile`}
                      title={`View ${it.name}'s profile`}
                      onClick={() => onOpenProfile(it)}
                      style={{
                        border: 0,
                        background: 'transparent',
                        padding: 0,
                        margin: 0,
                        cursor: 'pointer',
                        flexShrink: 0,
                        borderRadius: '50%',
                        display: 'inline-flex',
                        transition: 'transform 0.12s ease',
                      }}
                    >
                      <ChatAvatar src={resolvedAvatar} name={it.name} fg={palette.fg} />
                    </button>
                  ) : (
                    <ChatAvatar src={resolvedAvatar} name={it.name} fg={palette.fg} />
                  )}

                  {isBeingEdited ? (
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '4px', marginBottom: '3px' }}>
                        <RoleTag role={it.role} />
                        <b>{it.name}</b>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '3px' }}>
                        <input
                          ref={editInputRef}
                          type="text"
                          value={editDraft}
                          onChange={(e) => setEditDraft(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              void saveEdit(it);
                            } else if (e.key === 'Escape') {
                              e.preventDefault();
                              cancelEdit();
                            }
                          }}
                          aria-label="Edit chat message"
                          style={{
                            flex: 1,
                            minWidth: 0,
                            height: '24px',
                            borderRadius: '7px',
                            border: '1px solid rgba(255,255,255,0.45)',
                            background: 'rgba(1,1,1,0.55)',
                            color: '#FFFFFF',
                            fontFamily: EMOJI_FONT_STACK,
                            fontSize: '11.5px',
                            padding: '0 6px',
                            outline: 'none',
                          }}
                        />
                        <EmojiToggleButton
                          size={22}
                          open={emojiTarget === 'edit'}
                          buttonRef={editEmojiBtnRef}
                          onToggle={() => setEmojiTarget((v) => (v === 'edit' ? null : 'edit'))}
                        />
                        <span
                          className="tabular"
                          style={{
                            fontSize: '9px',
                            fontWeight: 700,
                            color: editCount >= 90 ? '#FE2C55' : palette.fg,
                            opacity: editCount >= 90 ? 1 : 0.85,
                            flexShrink: 0,
                          }}
                        >
                          {editCount}/{MAX_CHARS}
                        </span>
                        <button
                          type="button"
                          aria-label="Save edited message"
                          title="Save"
                          disabled={!canSaveEdit}
                          onClick={() => void saveEdit(it)}
                          style={{
                            minWidth: '22px',
                            height: '22px',
                            border: 0,
                            borderRadius: '6px',
                            background: canSaveEdit ? '#25F4EE' : 'rgba(255,255,255,0.2)',
                            color: canSaveEdit ? '#0B0F17' : 'rgba(255,255,255,0.55)',
                            fontSize: '12px',
                            fontWeight: 800,
                            cursor: canSaveEdit ? 'pointer' : 'default',
                            padding: '0 4px',
                            flexShrink: 0,
                          }}
                        >
                          ✓
                        </button>
                        <button
                          type="button"
                          aria-label="Cancel editing"
                          title="Cancel"
                          onClick={cancelEdit}
                          style={{
                            minWidth: '22px',
                            height: '22px',
                            border: 0,
                            borderRadius: '6px',
                            background: 'rgba(1,1,1,0.45)',
                            color: '#FFFFFF',
                            fontSize: '11px',
                            fontWeight: 800,
                            cursor: 'pointer',
                            padding: '0 4px',
                            flexShrink: 0,
                          }}
                        >
                          ✕
                        </button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <span style={{ minWidth: 0, flex: 1 }}>
                        {d.icon && (
                          <span
                            style={{
                              marginRight: '4px',
                              color:
                                it.kind === 'question'
                                  ? palette.fg === '#0B0F17'
                                    ? '#0B0F17'
                                    : '#25F4EE'
                                  : d.accent,
                              fontWeight: 800,
                            }}
                          >
                            {d.icon}
                          </span>
                        )}
                        <span style={{ opacity: isChatPost ? 1 : 0.92 }}>{d.body}</span>
                      </span>

                      {isOwn && !isConfirmingDelete && (
                        <span
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '3px',
                            flexShrink: 0,
                            marginLeft: '2px',
                            marginTop: '1px',
                          }}
                        >
                          {onEdit && (
                            <button
                              type="button"
                              className="lc-act-btn"
                              aria-label="Edit message"
                              title="Edit message"
                              onClick={() => startEdit(it)}
                              style={{
                                border: 0,
                                background: 'transparent',
                                color: palette.fg,
                                opacity: 0.82,
                                padding: '2px',
                                cursor: 'pointer',
                                display: 'inline-flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                              }}
                            >
                              <Pencil size={10.5} strokeWidth={2.3} />
                            </button>
                          )}
                          {onDelete && (
                            <button
                              type="button"
                              className="lc-act-btn"
                              aria-label="Delete message"
                              title="Delete message"
                              onClick={() => {
                                if (editingId === it.id) cancelEdit();
                                setConfirmDeleteId(it.id);
                              }}
                              style={{
                                border: 0,
                                background: 'transparent',
                                color: palette.fg,
                                opacity: 0.82,
                                padding: '2px',
                                cursor: 'pointer',
                                display: 'inline-flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                              }}
                            >
                              <Trash2 size={10.5} strokeWidth={2.3} />
                            </button>
                          )}
                        </span>
                      )}
                    </>
                  )}
                </div>

                {isConfirmingDelete && (
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'flex-end',
                      gap: '5px',
                      paddingTop: '2px',
                      borderTop: '1px solid rgba(255,255,255,0.2)',
                      fontSize: '10.5px',
                      fontWeight: 700,
                    }}
                  >
                    <span>Delete?</span>
                    <button
                      type="button"
                      disabled={deletingId === it.id}
                      onClick={() => void confirmDelete(it.id)}
                      style={{
                        border: 0,
                        borderRadius: '6px',
                        background: '#010101',
                        color: '#FE2C55',
                        fontSize: '10.5px',
                        fontWeight: 800,
                        padding: '2px 7px',
                        cursor: 'pointer',
                      }}
                    >
                      Yes
                    </button>
                    <button
                      type="button"
                      disabled={deletingId === it.id}
                      onClick={() => setConfirmDeleteId(null)}
                      style={{
                        border: 0,
                        borderRadius: '6px',
                        background: 'rgba(255,255,255,0.22)',
                        color: palette.fg,
                        fontSize: '10.5px',
                        fontWeight: 800,
                        padding: '2px 7px',
                        cursor: 'pointer',
                      }}
                    >
                      No
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {!isMinimized && hasNew && (
        <div style={{ display: 'flex', justifyContent: 'flex-start', pointerEvents: 'auto' }}>
          <button
            type="button"
            onClick={jumpToBottom}
            style={{
              border: '1px solid rgba(255,255,255,0.22)',
              background: 'rgba(13,15,23,0.88)',
              color: '#25F4EE',
              fontSize: '10.5px',
              fontWeight: 700,
              padding: '2px 8px',
              borderRadius: '999px',
              cursor: 'pointer',
            }}
          >
            ↓ New
          </button>
        </div>
      )}

      {!isMinimized && (
        <EmojiPopover
          open={emojiTarget !== null}
          anchored={emojiTarget === 'edit'}
          triggerRef={emojiTarget === 'edit' ? editEmojiBtnRef : composeEmojiBtnRef}
          inlineStyle={{
            bottom: '34px',
            left: 0,
            width: isMaximized ? 'min(240px, 100%)' : 'min(240px, max(100%, 220px))',
          }}
          onSelect={handleSelectEmoji}
          onClose={() => setEmojiTarget(null)}
        />
      )}

      {!isMinimized && (
        <div style={{ display: 'flex', gap: '4px', pointerEvents: 'auto', alignItems: 'center', flexShrink: 0 }}>
          <input
            ref={composeInputRef}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') send();
            }}
            placeholder={question ? 'Ask a question…' : 'Say something…'}
            aria-label="Live chat message"
            style={{
              flex: 1,
              minWidth: 0,
              height: '28px',
              borderRadius: '14px',
              border: '1px solid rgba(255,255,255,0.16)',
              background: 'rgba(0,0,0,0.52)',
              color: '#fff',
              fontFamily: EMOJI_FONT_STACK,
              fontSize: '13px',
              padding: '0 9px',
              outline: 'none',
            }}
          />
          {text.length > 0 && (
            <span
              className="tabular"
              style={{
                fontSize: '9.5px',
                fontWeight: 700,
                color: charCount >= 90 ? '#FE2C55' : 'rgba(255,255,255,0.55)',
                flexShrink: 0,
              }}
            >
              {charCount}/{MAX_CHARS}
            </span>
          )}
          <EmojiToggleButton
            size={26}
            open={emojiTarget === 'compose'}
            buttonRef={composeEmojiBtnRef}
            onToggle={() => setEmojiTarget((v) => (v === 'compose' ? null : 'compose'))}
          />
          <button
            type="button"
            aria-label="Ask as a question"
            aria-pressed={question}
            onClick={() => setQuestion((v) => !v)}
            style={{
              width: '26px',
              height: '26px',
              borderRadius: '50%',
              border: `1px solid ${question ? '#25F4EE' : 'rgba(255,255,255,0.16)'}`,
              background: question ? 'rgba(37,244,238,0.28)' : 'rgba(0,0,0,0.52)',
              color: '#fff',
              fontSize: '12px',
              fontWeight: 800,
              padding: 0,
              cursor: 'pointer',
              flexShrink: 0,
            }}
          >
            Q
          </button>
          <button
            type="button"
            aria-label="Send"
            title="Send"
            disabled={!text.trim() || charCount > MAX_CHARS}
            onClick={send}
            style={{
              width: '26px',
              height: '26px',
              borderRadius: '50%',
              border: 'none',
              background: '#FE2C55',
              color: '#fff',
              fontSize: '13px',
              padding: 0,
              cursor: 'pointer',
              flexShrink: 0,
              opacity: !text.trim() || charCount > MAX_CHARS ? 0.5 : 1,
            }}
          >
            ➤
          </button>
        </div>
      )}
    </div>
  );
}
