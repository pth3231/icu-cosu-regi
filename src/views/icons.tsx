const base = {
  width: 22,
  height: 22,
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  "stroke-width": 1.8,
  "stroke-linecap": "round",
  "stroke-linejoin": "round",
  "aria-hidden": "true",
} as const;

export const HomeIcon = () => (
  <svg {...base}>
    <title>Home</title>
    <path d="M4 11.5 12 5l8 6.5V19a1 1 0 0 1-1 1h-4v-5H9v5H5a1 1 0 0 1-1-1z" />
  </svg>
);
export const CalendarIcon = () => (
  <svg {...base}>
    <title>Timetable</title>
    <rect x="4" y="5" width="16" height="15" rx="2" />
    <path d="M4 10h16M9 5v-2M15 5v-2M9 14h2M13 14h2M9 17h2" />
  </svg>
);
export const RecordsIcon = () => (
  <svg {...base}>
    <title>Records</title>
    <path d="M7 4h10a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z" />
    <path d="M9 9h6M9 13h6M9 17h3" />
  </svg>
);
export const CapIcon = () => (
  <svg {...base}>
    <title>Professor</title>
    <path d="m3 9 9-4 9 4-9 4z" />
    <path d="M7 11.5V16c0 1.2 2.2 2.5 5 2.5s5-1.3 5-2.5v-4.5" />
  </svg>
);
export const ShieldIcon = () => (
  <svg {...base}>
    <title>Requests</title>
    <path d="M12 3 5 6v5c0 4.5 3 8 7 10 4-2 7-5.500 7-10V6z" />
    <path d="m9 12 2 2 4-4" />
  </svg>
);
export const DotsIcon = () => (
  <svg {...base} class="tt-phone-only" stroke-width={2.6}>
    <title>Options</title>
    <path d="M5 12h.01M12 12h.01M19 12h.01" />
  </svg>
);
export const UserIcon = () => (
  <svg {...base}>
    <title>Account</title>
    <circle cx="12" cy="8.500" r="3.500" />
    <path d="M5 20c.6-3.500 3.400-5.500 7-5.500s6.400 2 7 5.500" />
  </svg>
);
export const Logo = () => (
  <svg width="28" height="28" viewBox="0 0 32 32" aria-hidden="true">
    <title>ICU Course Registration</title>
    <rect width="32" height="32" rx="9" fill="#2b1d12" />
    <path
      d="M8 12h16M8 17h16M8 22h10"
      stroke="#e9b44c"
      stroke-width="2.600"
      stroke-linecap="round"
    />
  </svg>
);
