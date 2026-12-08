import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from 'react';

export const EMOJI_FONT_STACK =
  '"Plus Jakarta Sans", Inter, system-ui, -apple-system, "Segoe UI", "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif';

export interface EmojiCategory {
  id: string;
  label: string;
  icon: string;
  emojis: string[];
}

export const EMOJI_CATEGORIES: EmojiCategory[] = [
  {
    id: 'smileys',
    label: 'Smileys',
    icon: '😀',
    emojis: [
      '😀', '😃', '😄', '😁', '😆', '😅', '😂', '🤣', '🙂', '😉',
      '😊', '😇', '😎', '🤗', '🤔', '😮', '😴', '😋', '🥳',
    ],
  },
  {
    id: 'greetings',
    label: 'Greetings',
    icon: '👋',
    emojis: ['👋', '🤝', '🙏', '✋', '🤙', '🌞', '🌙', '💐', '🎉', '🎂'],
  },
  {
    id: 'hearts',
    label: 'Love & hearts',
    icon: '❤️',
    emojis: [
      '❤️', '🧡', '💛', '💚', '💙', '💜', '🖤', '🤍', '💕', '💖',
      '💗', '💘', '💝', '💓', '💞', '😍', '🥰', '🤩',
    ],
  },
  {
    id: 'kisses',
    label: 'Kisses',
    icon: '😘',
    emojis: ['😘', '😗', '😙', '😚', '💋', '😽'],
  },
  {
    id: 'reactions',
    label: 'Reactions',
    icon: '👍',
    emojis: ['👍', '👎', '👏', '🙌', '👌', '✌️', '🤞', '💪', '🔥', '💯', '✅', '❌'],
  },
  {
    id: 'sad',
    label: 'Sad',
    icon: '😢',
    emojis: ['😢', '😭', '😔', '😞', '😟', '😕', '🥺', '😩', '💔', '😿'],
  },
  {
    id: 'moving',
    label: 'Moving',
    icon: '🚗',
    emojis: ['🚶', '🚶‍♀️', '🏃', '🏃‍♀️', '🚗', '🚕', '🚙', '🚌', '🏍️', '🛵', '🚲', '🚦', '📍', '🏠'],
  },
];

type GraphemeSegmenterLike = {
  segment(input: string): Iterable<{ segment: string }>;
};

let cachedSegmenter: GraphemeSegmenterLike | null | undefined;

function getGraphemeSegmenter(): GraphemeSegmenterLike | null {
  if (cachedSegmenter !== undefined) return cachedSegmenter;
  try {
    const IntlWithSeg = Intl as unknown as {
      Segmenter?: new (
        locales?: string | string[],
        options?: { granularity: 'grapheme' | 'word' | 'sentence' }
      ) => GraphemeSegmenterLike;
    };
    cachedSegmenter =
      typeof IntlWithSeg?.Segmenter === 'function'
        ? new IntlWithSeg.Segmenter(undefined, { granularity: 'grapheme' })
        : null;
  } catch {
    cachedSegmenter = null;
  }
  return cachedSegmenter;
}

export function countGraphemes(text: string): number {
  if (!text) return 0;
  const segmenter = getGraphemeSegmenter();
  if (!segmenter) return Array.from(text).length;
  let count = 0;
  for (const _seg of segmenter.segment(text)) {
    count += 1;
  }
  return count;
}

export function insertEmojiAtCaret(
  inputEl: HTMLInputElement | null,
  currentValue: string,
  emoji: string
): { nextValue: string; nextCaret: number } {
  const start =
    inputEl && typeof inputEl.selectionStart === 'number'
      ? inputEl.selectionStart
      : currentValue.length;
  const end =
    inputEl && typeof inputEl.selectionEnd === 'number'
      ? inputEl.selectionEnd
      : start;
  const nextValue = currentValue.slice(0, start) + emoji + currentValue.slice(end);
  const nextCaret = start + emoji.length;
  return { nextValue, nextCaret };
}

export function restoreCaret(inputEl: HTMLInputElement | null, caretPos: number): void {
  if (!inputEl) return;
  window.requestAnimationFrame(() => {
    try {
      inputEl.focus();
      inputEl.setSelectionRange(caretPos, caretPos);
    } catch {
      /* ignore focus errors */
    }
  });
}

export function EmojiToggleButton({
  open,
  onToggle,
  buttonRef,
  size = 26,
  title = 'Add emoji',
}: {
  open: boolean;
  onToggle: () => void;
  buttonRef?: RefObject<HTMLButtonElement | null>;
  size?: number;
  title?: string;
}) {
  return (
    <button
      ref={buttonRef}
      type="button"
      aria-label="Add emoji"
      aria-expanded={open}
      title={title}
      onMouseDown={(e) => {
        // Keep focus & caret selection intact in the chat input
        e.preventDefault();
      }}
      onClick={(e) => {
        e.stopPropagation();
        onToggle();
      }}
      style={{
        width: `${size}px`,
        height: `${size}px`,
        minWidth: `${size}px`,
        borderRadius: '50%',
        border: `1px solid ${open ? '#25F4EE' : 'rgba(255,255,255,0.16)'}`,
        background: open ? 'rgba(37,244,238,0.24)' : 'rgba(0,0,0,0.52)',
        color: '#fff',
        fontSize: size <= 24 ? '12px' : '14px',
        lineHeight: 1,
        padding: 0,
        cursor: 'pointer',
        flexShrink: 0,
        display: 'inline-grid',
        placeItems: 'center',
        fontFamily: EMOJI_FONT_STACK,
      }}
    >
      😊
    </button>
  );
}

export function EmojiPopover({
  open,
  onSelect,
  onClose,
  triggerRef,
  anchored = false,
  inlineStyle,
}: {
  open: boolean;
  onSelect: (emoji: string) => void;
  onClose: () => void;
  triggerRef?: RefObject<HTMLButtonElement | null>;
  anchored?: boolean;
  inlineStyle?: CSSProperties;
}) {
  const [catId, setCatId] = useState<string>(EMOJI_CATEGORIES[0].id);
  const popRef = useRef<HTMLDivElement | null>(null);
  const [fixedPos, setFixedPos] = useState<{ left: number; top: number; width: number } | null>(null);

  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (ev: PointerEvent | MouseEvent | TouchEvent) => {
      const target = ev.target as Node | null;
      if (!target) return;
      if (popRef.current?.contains(target)) return;
      if (triggerRef?.current?.contains(target)) return;
      onClose();
    };

    const handleKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.stopPropagation();
        onClose();
      }
    };

    document.addEventListener('pointerdown', handlePointerDown, true);
    document.addEventListener('keydown', handleKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown, true);
      document.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [open, onClose, triggerRef]);

  useLayoutEffect(() => {
    if (!open || !anchored) {
      setFixedPos(null);
      return;
    }

    const updatePosition = () => {
      const btn = triggerRef?.current;
      if (!btn) return;
      const rect = btn.getBoundingClientRect();
      const vw = window.innerWidth || 360;
      const vh = window.innerHeight || 640;
      const popWidth = Math.min(240, Math.max(200, vw - 24));
      const popHeight = 160;
      let left = rect.right - popWidth;
      if (left < 12) left = 12;
      if (left + popWidth > vw - 12) left = vw - 12 - popWidth;
      let top = rect.top - popHeight - 6;
      if (top < 12) {
        top = Math.min(vh - popHeight - 12, rect.bottom + 6);
      }
      setFixedPos({ left, top: Math.max(12, top), width: popWidth });
    };

    updatePosition();
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition, true);
    return () => {
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
    };
  }, [open, anchored, triggerRef]);

  if (!open) return null;

  const activeCategory = EMOJI_CATEGORIES.find((c) => c.id === catId) || EMOJI_CATEGORIES[0];

  const baseStyle: CSSProperties = anchored
    ? {
        position: 'fixed',
        left: fixedPos ? `${fixedPos.left}px` : '12px',
        top: fixedPos ? `${fixedPos.top}px` : '12px',
        width: fixedPos ? `${fixedPos.width}px` : '240px',
        zIndex: 80,
      }
    : {
        position: 'absolute',
        zIndex: 12,
        ...inlineStyle,
      };

  return (
    <div
      ref={popRef}
      role="dialog"
      aria-label="Emoji picker"
      onMouseDown={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
      onClick={(e) => e.stopPropagation()}
      style={{
        ...baseStyle,
        maxWidth: '240px',
        maxHeight: '160px',
        borderRadius: '12px',
        border: '1px solid rgba(255,255,255,0.18)',
        background: 'rgba(13,15,23,0.96)',
        backdropFilter: 'blur(10px)',
        boxShadow: '0 8px 24px rgba(0,0,0,0.55)',
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
        pointerEvents: 'auto',
        fontFamily: EMOJI_FONT_STACK,
      }}
    >
      <div
        role="tablist"
        aria-label="Emoji categories"
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '2px',
          padding: '4px 5px',
          borderBottom: '1px solid rgba(255,255,255,0.12)',
          flexShrink: 0,
        }}
      >
        {EMOJI_CATEGORIES.map((c) => {
          const active = c.id === activeCategory.id;
          return (
            <button
              key={c.id}
              type="button"
              role="tab"
              aria-selected={active}
              aria-label={c.label}
              title={c.label}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => setCatId(c.id)}
              style={{
                flex: 1,
                minWidth: '26px',
                height: '26px',
                border: 0,
                borderRadius: '7px',
                background: active ? 'rgba(37,244,238,0.22)' : 'transparent',
                color: '#fff',
                fontSize: '14px',
                lineHeight: 1,
                padding: 0,
                cursor: 'pointer',
                display: 'inline-grid',
                placeItems: 'center',
                fontFamily: EMOJI_FONT_STACK,
              }}
            >
              {c.icon}
            </button>
          );
        })}
      </div>

      <div
        role="grid"
        aria-label={activeCategory.label}
        className="lc-scroll"
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(6, minmax(0, 1fr))',
          gap: '2px',
          padding: '5px',
          overflowY: 'auto',
          flex: 1,
          minHeight: 0,
          scrollbarWidth: 'thin',
          scrollbarColor: 'rgba(255,255,255,0.28) transparent',
        }}
      >
        {activeCategory.emojis.map((emoji) => (
          <button
            key={`${activeCategory.id}-${emoji}`}
            type="button"
            aria-label={`Insert ${emoji}`}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onSelect(emoji)}
            style={{
              minWidth: '32px',
              minHeight: '32px',
              height: '32px',
              border: 0,
              borderRadius: '8px',
              background: 'transparent',
              fontSize: '18px',
              lineHeight: 1,
              padding: 0,
              cursor: 'pointer',
              display: 'inline-grid',
              placeItems: 'center',
              fontFamily: EMOJI_FONT_STACK,
            }}
          >
            {emoji}
          </button>
        ))}
      </div>
    </div>
  );
}
