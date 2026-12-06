import { useEffect, useRef, useState } from 'react';

export type ChatKind = 'comment' | 'question' | 'gift' | 'like' | 'follow' | 'join';

export interface ChatItem {
  id: number;
  at: number;
  kind: ChatKind;
  name: string;
  text?: string;
  target?: string;
  amount?: number;
}

const VISIBLE = 4;

function describe(item: ChatItem): { icon: string; body: React.ReactNode; accent?: string } {
  switch (item.kind) {
    case 'comment':
      return {
        icon: '',
        body: (
          <>
            <b>{item.name}</b> {item.text}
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
  onSend,
}: {
  items: ChatItem[];
  onSend: (text: string, isQuestion: boolean) => Promise<void>;
}) {
  const [open, setOpen] = useState(true);
  const [text, setText] = useState('');
  const [question, setQuestion] = useState(false);
  const [busy, setBusy] = useState(false);
  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = listRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [items, open]);

  const send = async () => {
    const t = text.trim();
    if (!t || busy) return;
    setBusy(true);
    try {
      await onSend(t, question);
      setText('');
    } catch {
      /* the error toast is shown by the caller; keep the text so the user can retry */
    } finally {
      setBusy(false);
    }
  };

  const shown = items.slice(-VISIBLE);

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
      <style>{`@keyframes lcIn{from{opacity:0;transform:translateY(12px)}to{opacity:1;transform:translateY(0)}}`}</style>
      {open && (
        <div
          ref={listRef}
          role="log"
          aria-live="polite"
          style={{
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'flex-end',
            gap: '3px',
            maxHeight: '96px',
            overflow: 'hidden',
            WebkitMaskImage: 'linear-gradient(to bottom, transparent 0, #000 35%)',
            maskImage: 'linear-gradient(to bottom, transparent 0, #000 35%)',
          }}
        >
          {shown.map((it) => {
            const d = describe(it);
            return (
              <div
                key={it.id}
                style={{
                  animation: 'lcIn 0.28s ease-out',
                  background: 'rgba(0,0,0,0.46)',
                  color: '#fff',
                  fontSize: '11.5px',
                  lineHeight: 1.3,
                  padding: '3px 8px',
                  borderRadius: '10px',
                  borderLeft: d.accent ? `2px solid ${d.accent}` : '2px solid transparent',
                  wordBreak: 'break-word',
                }}
              >
                {d.icon && (
                  <span style={{ marginRight: '4px', color: d.accent, fontWeight: 800 }}>{d.icon}</span>
                )}
                <span style={{ opacity: it.kind === 'comment' || it.kind === 'question' ? 1 : 0.9 }}>{d.body}</span>
              </div>
            );
          })}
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
              value={text}
              maxLength={200}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void send();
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
                fontSize: '13px',
                padding: '0 9px',
                outline: 'none',
              }}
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
              disabled={busy || !text.trim()}
              onClick={() => void send()}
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
                opacity: busy || !text.trim() ? 0.5 : 1,
              }}
            >
              ➤
            </button>
          </>
        )}
      </div>
    </div>
  );
}
