import { Pencil, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

export type ChatKind = 'comment' | 'question' | 'gift' | 'like' | 'follow' | 'join';

export interface ChatItem {
  id: number;
  clientId?: string;
  at: number;
  editedAt?: number;
  kind: ChatKind;
  userId?: string;
  avatarUrl?: string | null;
  name: string;
  text?: string;
  target?: string;
  amount?: number;
}

const MAX_RENDERED = 40;
const MAX_CHARS = 100;
const EDIT_WINDOW_MS = 60_000;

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
            <b>{item.name}</b> sent {item.amount} Coins to {item.target}
          </>
        ),
      };
    case 'like':
      return {
        icon: '❤️',
        body: (
          <>
            <b>{item.name}</b> liked {item.target}
          </>
        ),
      };
    case 'follow':
      return {
        icon: '➕',
        body: (
          <>
            <b>{item.name}</b> started following {item.target}
          </>
        ),
      };
    case 'join':
      return {
        icon: '👋',
        body: (
          <>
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
  const [open, setOpen] = useState(true);
  const [text, setText] = useState('');
  const [question, setQuestion] = useState(false);
  const [hasNew, setHasNew] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const listRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const atBottomRef = useRef(true);
  const lastTopKeyRef = useRef<string | null>(null);
  const lastSendRef = useRef<{ text: string; at: number }>({ text: '', at: 0 });

  const shown = items.slice(-MAX_RENDERED);
  const charCount = Array.from(text).length;

  const hasEditableOwn =
    open &&
    Boolean(currentUserId) &&
    shown.some(
      (it) =>
        it.userId === currentUserId &&
        (it.kind === 'comment' || it.kind === 'question') &&
        nowMs - it.at <= EDIT_WINDOW_MS
    );

  useEffect(() => {
    if (!hasEditableOwn) return;
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, [hasEditableOwn]);

  useEffect(() => {
    if (editingId === null) return;
    const target = items.find((x) => x.id === editingId);
    if (!target || nowMs - target.at > EDIT_WINDOW_MS) {
      setEditingId(null);
      setText('');
    }
  }, [items, editingId, nowMs]);

  useEffect(() => {
    const el = listRef.current;
    const lastItem = shown.length ? shown[shown.length - 1] : null;
    const latestKey = lastItem ? lastItem.clientId ?? String(lastItem.id) : null;
    const isNewItem = latestKey !== null && latestKey !== lastTopKeyRef.current;
    lastTopKeyRef.current = latestKey;

    if (!el || !open) return;
    if (atBottomRef.current) {
      el.scrollTop = el.scrollHeight;
      setHasNew(false);
    } else if (isNewItem) {
      setHasNew(true);
    }
  }, [shown, open]);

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
    setNowMs(Date.now());
    setEditingId(it.id);
    setText(it.text || '');
    setQuestion(it.kind === 'question');
    window.setTimeout(() => inputRef.current?.focus(), 0);
  };

  const cancelEdit = () => {
    setEditingId(null);
    setText('');
  };

  const send = () => {
    const t = text.replace(/\s+/g, ' ').trim();
    if (!t || Array.from(t).length > MAX_CHARS) return;

    if (editingId !== null && onEdit) {
      const targetId = editingId;
      setEditingId(null);
      setText('');
      void onEdit(targetId, t, question).catch(() => undefined);
      return;
    }

    const now = Date.now();
    if (lastSendRef.current.text === t && now - lastSendRef.current.at < 120) return;
    lastSendRef.current = { text: t, at: now };
    setText('');
    atBottomRef.current = true;
    setHasNew(false);
    void onSend(t, question).catch(() => undefined);
  };

  return (
    <div
      aria-label="Live chat"
      style={{
        position: 'absolute',
        left: '10px',
        bottom: '56px',
        width: 'min(52%, 230px)',
        zIndex: 6,
        pointerEvents: 'none',
        display: 'flex',
        flexDirection: 'column',
        gap: '4px',
      }}
    >
      <style>{`
        @keyframes lcIn{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:translateY(0)}}
        .lc-scroll::-webkit-scrollbar{width:3px}
        .lc-scroll::-webkit-scrollbar-thumb{background:rgba(255,255,255,0.28);border-radius:999px}
        .lc-avatar-btn:hover{transform:scale(1.1);filter:brightness(1.08)}
        .lc-act-btn:hover{opacity:1 !important}
      `}</style>
      {open && (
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
            maxHeight: '108px',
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
            const isOwn = Boolean(currentUserId && it.userId === currentUserId && isChatPost && it.id > 0);
            const canEdit = isOwn && nowMs - it.at <= EDIT_WINDOW_MS;
            const isBeingEdited = editingId !== null && editingId === it.id;

            return (
              <div
                key={it.clientId ?? it.id}
                style={{
                  marginTop: idx === 0 ? 'auto' : undefined,
                  animation: 'lcIn 0.14s cubic-bezier(0.22, 1, 0.36, 1)',
                  background: palette.bg,
                  color: palette.fg,
                  fontSize: '11.5px',
                  lineHeight: 1.3,
                  padding: '3px 7px',
                  borderRadius: '10px',
                  borderLeft: d.accent ? `2px solid ${d.accent}` : '2px solid transparent',
                  outline: isBeingEdited ? '1.5px solid #25F4EE' : undefined,
                  wordBreak: 'break-word',
                  display: 'flex',
                  alignItems: 'flex-start',
                  gap: '5px',
                }}
              >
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
                {isOwn && (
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
                    {canEdit && onEdit && (
                      <button
                        type="button"
                        className="lc-act-btn"
                        aria-label="Edit message"
                        title="Edit & repost (within 1 min)"
                        onClick={() => startEdit(it)}
                        style={{
                          border: 0,
                          background: 'transparent',
                          color: palette.fg,
                          opacity: 0.78,
                          padding: '1px',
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
                          void onDelete(it.id);
                        }}
                        style={{
                          border: 0,
                          background: 'transparent',
                          color: palette.fg,
                          opacity: 0.78,
                          padding: '1px',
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
              </div>
            );
          })}
        </div>
      )}
      {open && hasNew && (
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
      {open && editingId !== null && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '6px',
            background: 'rgba(13,15,23,0.88)',
            border: '1px solid rgba(37,244,238,0.45)',
            color: '#25F4EE',
            fontSize: '10px',
            fontWeight: 700,
            padding: '2px 8px',
            borderRadius: '8px',
            pointerEvents: 'auto',
          }}
        >
          <span>✎ Editing message</span>
          <button
            type="button"
            onClick={cancelEdit}
            style={{
              border: 0,
              background: 'transparent',
              color: '#FFFFFF',
              fontSize: '10px',
              fontWeight: 700,
              cursor: 'pointer',
              padding: 0,
            }}
          >
            Cancel
          </button>
        </div>
      )}
      <div style={{ display: 'flex', gap: '4px', pointerEvents: 'auto', alignItems: 'center' }}>
        <button
          type="button"
          aria-label={open ? 'Hide live chat' : 'Show live chat'}
          onClick={() => setOpen((v) => !v)}
          style={{
            width: '26px',
            height: '26px',
            borderRadius: '50%',
            border: '1px solid rgba(255,255,255,0.16)',
            background: 'rgba(0,0,0,0.52)',
            color: '#fff',
            fontSize: '12px',
            padding: 0,
            cursor: 'pointer',
            flexShrink: 0,
          }}
        >
          💬
        </button>
        {open && (
          <>
            <input
              ref={inputRef}
              value={text}
              maxLength={MAX_CHARS}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') send();
                if (e.key === 'Escape' && editingId !== null) cancelEdit();
              }}
              placeholder={
                editingId !== null
                  ? 'Edit & repost…'
                  : question
                    ? 'Ask a question…'
                    : 'Say something…'
              }
              aria-label="Live chat message"
              style={{
                flex: 1,
                minWidth: 0,
                height: '28px',
                borderRadius: '14px',
                border: `1px solid ${editingId !== null ? '#25F4EE' : 'rgba(255,255,255,0.16)'}`,
                background: 'rgba(0,0,0,0.52)',
                color: '#fff',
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
              aria-label={editingId !== null ? 'Repost edited message' : 'Send'}
              title={editingId !== null ? 'Repost edited message' : 'Send'}
              disabled={!text.trim() || charCount > MAX_CHARS}
              onClick={send}
              style={{
                width: '26px',
                height: '26px',
                borderRadius: '50%',
                border: 'none',
                background: editingId !== null ? '#25F4EE' : '#FE2C55',
                color: editingId !== null ? '#0B0F17' : '#fff',
                fontSize: '13px',
                padding: 0,
                cursor: 'pointer',
                flexShrink: 0,
                opacity: !text.trim() || charCount > MAX_CHARS ? 0.5 : 1,
              }}
            >
              {editingId !== null ? '✓' : '➤'}
            </button>
          </>
        )}
      </div>
    </div>
  );
}
