import type React from 'react';

export type StarTierKey = 'none' | 'blue' | 'red' | 'gold' | 'diamond';

export interface StarTier {
  tier: StarTierKey;
  color: string;
  bgColor: string;
  borderColor: string;
  label: string;
}

export function getStarTier(count: number): StarTier {
  const n = Math.max(0, Math.floor(Number(count) || 0));
  if (n <= 0) {
    return {
      tier: 'none',
      color: '#9CA0AB',
      bgColor: 'rgba(156, 160, 171, 0.12)',
      borderColor: 'rgba(156, 160, 171, 0.45)',
      label: 'Unstarred',
    };
  }
  if (n <= 1000) {
    return {
      tier: 'blue',
      color: '#3B82F6',
      bgColor: 'rgba(59, 130, 246, 0.16)',
      borderColor: '#3B82F6',
      label: 'Blue Star',
    };
  }
  if (n <= 10000) {
    return {
      tier: 'red',
      color: '#FE2C55',
      bgColor: 'rgba(254, 44, 85, 0.16)',
      borderColor: '#FE2C55',
      label: 'Red Star',
    };
  }
  if (n <= 100000) {
    return {
      tier: 'gold',
      color: '#FACC15',
      bgColor: 'rgba(250, 204, 21, 0.16)',
      borderColor: '#FACC15',
      label: 'Gold Star',
    };
  }
  return {
    tier: 'diamond',
    color: '#25F4EE',
    bgColor: 'rgba(224, 242, 254, 0.18)',
    borderColor: '#E0F2FE',
    label: 'Diamond Star',
  };
}

export function formatStarCount(count: number): string {
  const n = Math.max(0, Math.floor(Number(count) || 0));
  if (n < 1000) return String(n);
  if (n < 1000000) {
    const tenths = Math.floor(n / 100) / 10;
    return `${tenths % 1 === 0 ? tenths.toFixed(0) : tenths.toFixed(1)}K`;
  }
  const tenths = Math.floor(n / 100000) / 10;
  return `${tenths % 1 === 0 ? tenths.toFixed(0) : tenths.toFixed(1)}M`;
}

export function providerAccountKey(providerId: number): string {
  return `p:${providerId}`;
}

export function publicAccountKey(userId: string): string {
  return `u:${userId}`;
}

export function StarGlyph({
  count,
  filled,
  size = 15,
}: {
  count: number;
  filled: boolean;
  size?: number;
}) {
  const tier = getStarTier(count);
  const strokeColor = filled || tier.tier !== 'none' ? tier.color : '#9CA0AB';
  if (tier.tier === 'diamond') {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        aria-hidden="true"
        style={{
          flexShrink: 0,
          filter: 'drop-shadow(0 0 4px rgba(37,244,238,0.65))',
        }}
      >
        <path
          d="M12 2L15.1 8.1L22 9.1L17 14L18.2 21L12 17.7L5.8 21L7 14L2 9.1L8.9 8.1L12 2Z"
          fill={filled ? '#E0F2FE' : 'none'}
          stroke="#25F4EE"
          strokeWidth="2"
          strokeLinejoin="round"
        />
      </svg>
    );
  }
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" style={{ flexShrink: 0 }}>
      <path
        d="M12 2L15.1 8.1L22 9.1L17 14L18.2 21L12 17.7L5.8 21L7 14L2 9.1L8.9 8.1L12 2Z"
        fill={filled ? tier.color : 'none'}
        stroke={strokeColor}
        strokeWidth="2"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function StarButton({
  count,
  starred,
  disabled,
  onClick,
  style,
}: {
  count: number;
  starred: boolean;
  disabled?: boolean;
  onClick: () => void;
  style?: React.CSSProperties;
}) {
  const tier = getStarTier(count);
  const formatted = formatStarCount(count);
  return (
    <button
      type="button"
      className="chip"
      disabled={disabled}
      onClick={onClick}
      aria-pressed={starred}
      aria-label={starred ? `Remove star (${formatted} stars)` : `Star (${formatted} stars)`}
      title={`${tier.label} · ${count.toLocaleString()} stars`}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: '5px',
        minHeight: '34px',
        padding: '4px 10px',
        borderColor: starred || tier.tier !== 'none' ? tier.borderColor : 'var(--line)',
        background: starred ? tier.bgColor : 'transparent',
        color: tier.tier !== 'none' ? tier.color : 'var(--ink)',
        opacity: disabled ? 0.65 : 1,
        cursor: disabled ? 'default' : 'pointer',
        ...style,
      }}
    >
      <StarGlyph count={count} filled={starred} size={14} />
      <span style={{ fontWeight: 700, fontSize: '12px' }}>{formatted}</span>
    </button>
  );
}

export function StarSummaryBadge({
  count,
  style,
}: {
  count: number;
  style?: React.CSSProperties;
}) {
  const tier = getStarTier(count);
  const formatted = formatStarCount(count);
  return (
    <span
      title={`${tier.label} · ${count.toLocaleString()} stars`}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: '4px',
        padding: '3px 9px',
        borderRadius: '999px',
        border: `1px solid ${tier.borderColor}`,
        background: tier.bgColor,
        color: tier.color,
        fontSize: '12px',
        fontWeight: 700,
        lineHeight: 1.2,
        ...style,
      }}
    >
      <StarGlyph count={count} filled={count > 0} size={13} />
      <span>{formatted}</span>
    </span>
  );
}
