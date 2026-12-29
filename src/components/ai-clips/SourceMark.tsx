/** Three frames from the same reel, using the brand's three bar colours. */
export function SourceMark() {
  return <svg width="110" height="72" viewBox="0 0 110 72" fill="none" aria-hidden="true">
    <defs>
      <linearGradient id="reel" x1="32" y1="6" x2="78" y2="66" gradientUnits="userSpaceOnUse">
        <stop stopColor="#c5afff"/><stop offset=".45" stopColor="#9564ff"/><stop offset="1" stopColor="#5826bc"/>
      </linearGradient>
    </defs>
    <g transform="rotate(-18 35 39)"><rect x="14" y="15" width="39" height="48" rx="9" fill="#462968" stroke="#9667db"/>
      <path d="M20 43l12-10 15 12v11H20z" fill="#7a4cad"/><circle cx="26" cy="26" r="4" fill="#f197cc"/></g>
    <g transform="rotate(18 75 39)"><rect x="56" y="15" width="39" height="48" rx="9" fill="#5d294f" stroke="#ca5b94"/>
      <path d="M62 47l8-9 10 5 9-12v25H62z" fill="#e36794"/><circle cx="82" cy="26" r="4" fill="#ffb960"/></g>
    <rect x="32" y="5" width="46" height="62" rx="11" fill="url(#reel)" stroke="#dacbff"/>
    <path d="M50 26q0-2 2-1l13 8q2 1 0 2l-13 8q-2 1-2-1z" fill="white"/>
    <path d="M46 57h18" stroke="#fff" strokeOpacity=".65" strokeWidth="2.5" strokeLinecap="round"/>
  </svg>;
}
