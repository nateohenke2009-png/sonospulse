const base = (size, props) => ({
  width: size, height: size, viewBox: '0 0 24 24', fill: 'currentColor', 'aria-hidden': true, ...props,
});
const stroke = (size, props) => ({
  ...base(size, props), fill: 'none', stroke: 'currentColor', strokeWidth: 1.75, strokeLinecap: 'round', strokeLinejoin: 'round',
});

export const Play = ({ size = 24, ...p }) => (
  <svg {...base(size, p)}><path d="M7 4.8v14.4a1 1 0 0 0 1.52.85l11.5-7.2a1 1 0 0 0 0-1.7L8.52 3.95A1 1 0 0 0 7 4.8Z" /></svg>
);
export const Pause = ({ size = 24, ...p }) => (
  <svg {...base(size, p)}><rect x="5.5" y="4" width="4.5" height="16" rx="1.4" /><rect x="14" y="4" width="4.5" height="16" rx="1.4" /></svg>
);
export const Next = ({ size = 24, ...p }) => (
  <svg {...base(size, p)}><path d="M4 5.6v12.8a1 1 0 0 0 1.55.83L15 12.83a1 1 0 0 0 0-1.66L5.55 4.77A1 1 0 0 0 4 5.6Z" /><rect x="17" y="4.5" width="3" height="15" rx="1.2" /></svg>
);
export const Prev = ({ size = 24, ...p }) => (
  <svg {...base(size, p)}><path d="M20 5.6v12.8a1 1 0 0 1-1.55.83L9 12.83a1 1 0 0 1 0-1.66l9.45-6.4A1 1 0 0 1 20 5.6Z" /><rect x="4" y="4.5" width="3" height="15" rx="1.2" /></svg>
);
export const Volume = ({ size = 20, ...p }) => (
  <svg {...stroke(size, p)}><path d="M11 5 6 9H3v6h3l5 4V5Z" /><path d="M15.5 8.5a5 5 0 0 1 0 7" /><path d="M18.5 5.5a9 9 0 0 1 0 13" /></svg>
);
export const Muted = ({ size = 20, ...p }) => (
  <svg {...stroke(size, p)}><path d="M11 5 6 9H3v6h3l5 4V5Z" /><path d="m22 9-6 6" /><path d="m16 9 6 6" /></svg>
);
export const Minus = ({ size = 18, ...p }) => (<svg {...stroke(size, p)}><path d="M5 12h14" /></svg>);
export const Plus = ({ size = 18, ...p }) => (
  <svg {...stroke(size, p)}><path d="M12 5v14M5 12h14" /></svg>
);
export const Check = ({ size = 18, ...p }) => (
  <svg {...stroke(size, { strokeWidth: 2.6, ...p })}><path d="m5 12.5 4.5 4.5L19 7.5" /></svg>
);
export const Star = ({ size = 20, ...p }) => (
  <svg {...stroke(size, p)}><path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9L12 3Z" /></svg>
);
export const Info = ({ size = 20, ...p }) => (
  <svg {...stroke(size, p)}><circle cx="12" cy="12" r="9" /><path d="M12 11v5M12 8h.01" /></svg>
);
export const Close = ({ size = 20, ...p }) => (
  <svg {...stroke(size, p)}><path d="M6 6l12 12M18 6 6 18" /></svg>
);
export const Speaker = ({ size = 20, ...p }) => (
  <svg {...stroke(size, p)}><rect x="5" y="2.5" width="14" height="19" rx="3" /><circle cx="12" cy="14" r="3.5" /><path d="M12 6.5h.01" /></svg>
);
export const Rooms = ({ size = 22, ...p }) => (
  <svg {...stroke(size, p)}><rect x="3" y="3" width="7.5" height="7.5" rx="2" /><rect x="13.5" y="3" width="7.5" height="7.5" rx="2" /><rect x="3" y="13.5" width="7.5" height="7.5" rx="2" /><rect x="13.5" y="13.5" width="7.5" height="7.5" rx="2" /></svg>
);
export const Disc = ({ size = 22, ...p }) => (
  <svg {...stroke(size, p)}><circle cx="12" cy="12" r="9" /><circle cx="12" cy="12" r="2.5" /></svg>
);
export const Link = ({ size = 18, ...p }) => (
  <svg {...stroke(size, p)}><path d="M10 14a4.5 4.5 0 0 0 6.4 0l3-3a4.5 4.5 0 0 0-6.4-6.4l-1 1" /><path d="M14 10a4.5 4.5 0 0 0-6.4 0l-3 3a4.5 4.5 0 0 0 6.4 6.4l1-1" /></svg>
);
export const Unlink = ({ size = 18, ...p }) => (
  <svg {...stroke(size, p)}><path d="M10 14a4.5 4.5 0 0 0 6.4 0l3-3a4.5 4.5 0 0 0-6.4-6.4" /><path d="M14 10a4.5 4.5 0 0 0-6.4 0l-3 3a4.5 4.5 0 0 0 6.4 6.4" /><path d="M3 3l18 18" /></svg>
);
export const Expand = ({ size = 20, ...p }) => (
  <svg {...stroke(size, p)}><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" /></svg>
);
export const Chevron = ({ size = 16, ...p }) => (
  <svg {...stroke(size, p)}><path d="m6 9 6 6 6-6" /></svg>
);
export const QueueIcon = ({ size = 22, ...p }) => (
  <svg {...stroke(size, p)}><path d="M3 6h13M3 12h13M3 18h8" /><path d="M17 15v6l4-3-4-3Z" fill="currentColor" /></svg>
);
export const PlayNext = ({ size = 18, ...p }) => (
  <svg {...stroke(size, p)}><path d="M4 6h10M4 11h7" /><path d="M15 9v9" /><path d="m11.5 14.5 3.5 3.5 3.5-3.5" /></svg>
);
export const Shuffle = ({ size = 20, ...p }) => (
  <svg {...stroke(size, p)}><path d="M16 3h5v5M4 20 21 3M21 16v5h-5M15 15l6 6M4 4l5 5" /></svg>
);
export const Repeat = ({ size = 20, one = false, ...p }) => (
  <svg {...stroke(size, p)}><path d="m17 2 4 4-4 4" /><path d="M3 11v-1a4 4 0 0 1 4-4h14" /><path d="m7 22-4-4 4-4" /><path d="M21 13v1a4 4 0 0 1-4 4H3" />
    {one && <path d="M11 10h1v4" strokeWidth={2.4} />}</svg>
);
export const Up = ({ size = 18, ...p }) => (<svg {...stroke(size, p)}><path d="m6 15 6-6 6 6" /></svg>);
export const Down = ({ size = 18, ...p }) => (<svg {...stroke(size, p)}><path d="m6 9 6 6 6-6" /></svg>);
export const Mic = ({ size = 22, ...p }) => (
  <svg {...stroke(size, p)}><rect x="9" y="2.5" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3.5" /></svg>
);
export const Search = ({ size = 20, ...p }) => (
  <svg {...stroke(size, p)}><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
);
export const Moon = ({ size = 22, ...p }) => (
  <svg {...stroke(size, p)}><path d="M20.5 14.2A8.5 8.5 0 0 1 9.8 3.5a8.5 8.5 0 1 0 10.7 10.7Z" /></svg>
);
export const Gear = ({ size = 18, ...p }) => (
  <svg {...stroke(size, p)}><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z" /></svg>
);
export const Target = ({ size = 16, ...p }) => (
  <svg {...stroke(size, p)}><circle cx="12" cy="12" r="8" /><circle cx="12" cy="12" r="3" /></svg>
);
export const HomeIcon = ({ size = 22, ...p }) => (
  <svg {...stroke(size, p)}><path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1v-9.5Z" /></svg>
);
export const Folder = ({ size = 16, ...p }) => (
  <svg {...stroke(size, p)}><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z" /></svg>
);
export const Music = ({ size = 22, ...p }) => (
  <svg {...stroke(size, p)}><path d="M9 18V5l11-2v13" /><circle cx="6" cy="18" r="3" /><circle cx="17" cy="16" r="3" /></svg>
);
// 2.12: the Chef (coordinator) of a group
export const Crown = ({ size = 14, ...p }) => (
  <svg {...base(size, p)}><path d="M3.2 7.6a.8.8 0 0 1 1.3-.62l3.9 3.1 2.9-5.1a.8.8 0 0 1 1.4 0l2.9 5.1 3.9-3.1a.8.8 0 0 1 1.3.62l-1.5 9.2a1 1 0 0 1-1 .84H5.7a1 1 0 0 1-1-.84L3.2 7.6Z" /><rect x="5.5" y="18.8" width="13" height="2" rx="1" /></svg>
);
// 2.19: search
export const More = ({ size = 20, ...p }) => (
  <svg {...base(size, p)}><circle cx="5" cy="12" r="1.8" /><circle cx="12" cy="12" r="1.8" /><circle cx="19" cy="12" r="1.8" /></svg>
);
export const Radio = ({ size = 20, ...p }) => (
  <svg {...stroke(size, p)}><circle cx="12" cy="12" r="2" /><path d="M16.2 7.8a6 6 0 0 1 0 8.4M7.8 16.2a6 6 0 0 1 0-8.4M19 5a10 10 0 0 1 0 14M5 19A10 10 0 0 1 5 5" /></svg>
);
export const Clock = ({ size = 18, ...p }) => (
  <svg {...stroke(size, p)}><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>
);
export const FillUp = ({ size = 18, ...p }) => (
  <svg {...stroke(size, p)}><path d="M17 17 7 7M7 15V7h8" /></svg>
);
// 2.20.1: settings sections
export const Sliders = ({ size = 18, ...p }) => (
  <svg {...stroke(size, p)}><path d="M4 7h10M18 7h2M4 17h4M12 17h8" /><circle cx="16" cy="7" r="2" /><circle cx="10" cy="17" r="2" /></svg>
);
export const Phone = ({ size = 18, ...p }) => (
  <svg {...stroke(size, p)}><rect x="7" y="2.5" width="10" height="19" rx="2.5" /><path d="M11 18h2" /></svg>
);
export const Activity = ({ size = 18, ...p }) => (
  <svg {...stroke(size, p)}><path d="M3 12h4l3-8 4 16 3-8h4" /></svg>
);
export const Cast = ({ size = 18, ...p }) => (
  <svg {...stroke(size, p)}><path d="M3 8V6a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-6" /><path d="M3 12a8 8 0 0 1 8 8M3 16a4 4 0 0 1 4 4" /><path d="M3 20h.01" /></svg>
);
export const QrCode = ({ size = 18, ...p }) => (
  <svg {...stroke(size, p)}><rect x="3" y="3" width="7" height="7" rx="1" /><rect x="14" y="3" width="7" height="7" rx="1" /><rect x="3" y="14" width="7" height="7" rx="1" /><path d="M14 14h3v3M21 14v.01M14 21h7v-4M17 17h.01" /></svg>
);
// 2.22: start page – reload
export const Refresh = ({ size = 18, ...p }) => (
  <svg {...stroke(size, p)}><path d="M20 11a8 8 0 0 0-14.5-4.6L4 8" /><path d="M4 4v4h4" /><path d="M4 13a8 8 0 0 0 14.5 4.6L20 16" /><path d="M20 20v-4h-4" /></svg>
);
// 3.0: somebody walking – the music comes along
export const Walk = ({ size = 20, ...p }) => (
  <svg {...stroke(size, p)}><circle cx="13" cy="4" r="1.6" /><path d="m9 21 2.2-5.2M15.5 21l-1.7-4.6-2.6-2.6 1-5.3-3.4 1.6L7.5 13M12.2 8.500l2.600 3 3.200.8" /></svg>
);
export const Grip = ({ size = 20, ...p }) => (<svg {...stroke(size, p)}><path d="M5 9h14M5 15h14" /></svg>);
export const PersonIcon = ({ size = 20, ...p }) => (<svg {...stroke(size, p)}><circle cx="12" cy="8" r="3.6" /><path d="M5 20c.6-3.700 3.400-5.600 7-5.600s6.400 1.900 7 5.600" /></svg>);
export const Pencil = ({ size = 20, ...p }) => (<svg {...stroke(size, p)}><path d="M4 20l1-4.500L16.500 4a1.800 1.800 0 0 1 2.600 0l.9.9a1.800 1.800 0 0 1 0 2.600L8.500 19 4 20zM14.500 6l3.500 3.500" /></svg>);
export const Users = ({ size = 20, ...p }) => (<svg {...stroke(size, p)}><circle cx="9" cy="8.500" r="3.200" /><path d="M3 19.500c.5-3.300 2.900-5 6-5s5.500 1.700 6 5M15.500 5.600a3.200 3.200 0 0 1 0 5.800M17.500 14.900c2 .6 3.200 2.200 3.500 4.600" /></svg>);
