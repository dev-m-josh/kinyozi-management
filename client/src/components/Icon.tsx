import type { SVGProps } from 'react'

export type IconName =
  | 'dashboard'
  | 'customers'
  | 'barbers'
  | 'services'
  | 'pos'
  | 'sales'
  | 'expenses'
  | 'reports'
  | 'profile'
  | 'login'
  | 'logout'
  | 'arrow'
  | 'eye'
  | 'eye-off'

export function Icon({ name, ...props }: SVGProps<SVGSVGElement> & { name: IconName }) {
  const shared = {
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.8,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
  }

  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      width="18"
      height="18"
      focusable="false"
      {...shared}
      {...props}
    >
      {name === 'dashboard' && <>
        <rect x="3.5" y="3.5" width="7" height="7" rx="1.5" />
        <rect x="13.5" y="3.5" width="7" height="7" rx="1.5" />
        <rect x="3.5" y="13.5" width="7" height="7" rx="1.5" />
        <rect x="13.5" y="13.5" width="7" height="7" rx="1.5" />
      </>}
      {name === 'customers' && <>
        <path d="M16 20v-1.5a3.5 3.5 0 0 0-3.5-3.5h-5A3.5 3.5 0 0 0 4 18.5V20" />
        <circle cx="10" cy="8" r="3.5" />
        <path d="M16 4.7a3.5 3.5 0 0 1 0 6.6M20 20v-1.5a3.5 3.5 0 0 0-2.5-3.35" />
      </>}
      {name === 'barbers' && <>
        <circle cx="6" cy="6" r="2.5" />
        <circle cx="6" cy="18" r="2.5" />
        <path d="m8 7.5 12 9M8 16.5l12-9M14 12l6 6" />
      </>}
      {name === 'services' && <>
        <path d="M4 7h16l-1.5 13h-13L4 7Z" />
        <path d="M9 8V6a3 3 0 0 1 6 0v2M8 12h8" />
      </>}
      {name === 'pos' && <>
        <path d="M6 3.5h9l4 4V20a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4.5a1 1 0 0 1 1-1Z" />
        <path d="M14.5 3.5V8H19M8 12h8M8 16h8" />
      </>}
      {name === 'sales' && <>
        <path d="M4 19.5V12M10 19.5V5M16 19.5v-9M22 19.5H2" />
      </>}
      {name === 'expenses' && <>
        <path d="M4 5.5h16M6 5.5v13h12v-13M9 10h6M9 14h4" />
        <path d="m8 3.5 1-1m6 1 1-1" />
      </>}
      {name === 'reports' && <>
        <path d="M4 19.5V12M10 19.5V5M16 19.5V9M22 19.5H2" />
        <path d="m3.5 8.5 5-4 5 2 6-4" />
      </>}
      {name === 'profile' && <>
        <circle cx="12" cy="8" r="3.25" />
        <path d="M5.5 20a6.5 6.5 0 0 1 13 0" />
        <circle cx="12" cy="12" r="9" />
      </>}
      {name === 'login' && <>
        <path d="M14 4h4a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-4M10 16l4-4-4-4M14 12H3" />
      </>}
      {name === 'logout' && <>
        <path d="M10 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h4M14 16l4-4-4-4M18 12H8" />
      </>}
      {name === 'arrow' && <path d="M5 12h14M13 6l6 6-6 6" />}
      {name === 'eye' && <>
        <path d="M2.5 12s3.3-6 9.5-6 9.5 6 9.5 6-3.3 6-9.5 6-9.5-6-9.5-6Z" />
        <circle cx="12" cy="12" r="2.5" />
      </>}
      {name === 'eye-off' && <>
        <path d="m3 3 18 18M10.6 6.2A10.7 10.7 0 0 1 12 6c6.2 0 9.5 6 9.5 6a16.5 16.5 0 0 1-3 3.5M6.2 6.3C3.8 7.8 2.5 12 2.5 12s3.3 6 9.5 6c1 0 1.9-.2 2.7-.5" />
        <path d="M9.9 9.9a3 3 0 0 0 4.2 4.2" />
      </>}
    </svg>
  )
}
