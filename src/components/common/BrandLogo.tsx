import { useId } from 'react';

interface BrandLogoProps {
  className?: string;
}

export function BrandLogo({ className = 'h-7 w-7 shrink-0' }: BrandLogoProps) {
  const uid = useId().replace(/:/g, '');
  const baseId = `c2c-base-${uid}`;
  const goldId = `c2c-gold-${uid}`;
  const lineId = `c2c-line-${uid}`;

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 256 256"
      role="img"
      aria-label="C2C 智算罗盘 Logo"
      className={className}
    >
      <defs>
        <linearGradient id={baseId} x1="8" y1="8" x2="248" y2="248" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#0B1120" />
          <stop offset="1" stopColor="#172033" />
        </linearGradient>
        <linearGradient id={goldId} x1="108" y1="94" x2="148" y2="156" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#FCD34D" />
          <stop offset="1" stopColor="#F59E0B" />
        </linearGradient>
        <linearGradient id={lineId} x1="56" y1="178" x2="200" y2="178" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#F59E0B" />
          <stop offset="1" stopColor="#38BDF8" />
        </linearGradient>
      </defs>
      <rect x="8" y="8" width="240" height="240" rx="56" fill={`url(#${baseId})`} />
      <rect
        x="18"
        y="18"
        width="220"
        height="220"
        rx="46"
        fill="none"
        stroke="#F59E0B"
        strokeOpacity="0.22"
        strokeWidth="1.5"
      />
      <path
        d="M90 106 A26 26 0 1 0 90 146"
        fill="none"
        stroke="#F8FAFC"
        strokeWidth="12.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M111 107 Q128 91 144 107 Q147 115 139 123 L110 153 H146"
        fill="none"
        stroke={`url(#${goldId})`}
        strokeWidth="12.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M208 106 A26 26 0 1 0 208 146"
        fill="none"
        stroke="#F8FAFC"
        strokeWidth="12.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <line
        x1="56"
        y1="178"
        x2="200"
        y2="178"
        stroke={`url(#${lineId})`}
        strokeWidth="3.5"
        strokeLinecap="round"
      />
    </svg>
  );
}
