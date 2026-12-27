const P = {
  heart: <path d="M12 20.5S3.5 15.4 3.5 9.2A4.7 4.7 0 0 1 12 6.4a4.7 4.7 0 0 1 8.5 2.8c0 6.2-8.5 11.3-8.5 11.3Z" />,
  star: <path d="M12 3l2.7 5.9 6.3.7-4.7 4.3 1.3 6.3L12 17l-5.6 3.2 1.3-6.3L3 9.6l6.3-.7z" />,
  ban: <><circle cx="12" cy="12" r="8.5" /><path d="M6 6l12 12" /></>,
  x: <path d="M5.5 5.5l13 13M18.5 5.5l-13 13" />,
  play: <path d="M7 4.5v15l12.5-7.5z" fill="currentColor" />,
  stop: <rect x="6" y="6" width="12" height="12" fill="currentColor" />,
  search: <><circle cx="10.5" cy="10.5" r="6.5" /><path d="M15.5 15.5 21 21" /></>,
  days: <><rect x="3.5" y="5" width="17" height="15.5" /><path d="M3.5 10h17M8 2.5v4M16 2.5v4" /></>,
  book: <><path d="M3.5 6.5h17v3.6a2 2 0 0 0 0 3.8v3.6h-17v-3.6a2 2 0 0 0 0-3.8z" /><path d="M14 7v2M14 11v2M14 15v2" /></>,
  swipe: <><rect x="7.5" y="4" width="12" height="16" transform="rotate(8 13 12)" /><path d="M5.5 7.5 3 18l5 1.5" /></>,
  mine: <path d="M5.5 3.5h13v17L12 15.8 5.5 20.5z" />,
  share: <path d="M12 15V3.5M7.5 7.5 12 3l4.5 4.5M5 12v8.5h14V12" />,
  cal: <><rect x="3.5" y="5" width="17" height="15.5" /><path d="M12 9v8M8 13h8M8 2.5v4M16 2.5v4" /></>,
  pin: <><path d="M12 21.5s-7-6.6-7-12a7 7 0 0 1 14 0c0 5.4-7 12-7 12Z" /><circle cx="12" cy="9.5" r="2.4" /></>,
  map: <><path d="M3.5 6.5 9 4l6 2.5L20.5 4v13.5L15 20l-6-2.5L3.5 20z" /><path d="M9 4v13.5M15 6.5V20" /></>,
  city: <><path d="M6 3.5h12l-1.2 7.2a4.9 4.9 0 0 1-9.6 0zM12 15v5.5M8 20.5h8M6.6 7.5h10.8" /></>,
  bell: <path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 2h-15zM10 21h4" />,
  plus: <path d="M12 4.5v15M4.5 12h15" />,
  minus: <path d="M4.5 12h15" />,
  poll: <><path d="M4 6h9M4 12h16M4 18h5" /><path d="M17 3.5v5M14.5 6h5M14 18h5" /></>,
  arrow: <path d="M4 12h15M13 5.5l6.5 6.5L13 18.5" />,
};
export default function Icon({ n, size = 20, fill }) {
  return (
    <svg className={`ico ico-${n}`} width={size} height={size} viewBox="0 0 24 24" aria-hidden="true"
      fill={fill ? "currentColor" : "none"} stroke="currentColor" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round">
      {P[n]}
    </svg>
  );
}
