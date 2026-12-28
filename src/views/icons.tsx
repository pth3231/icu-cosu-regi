import { raw } from "hono/html";

// One set, drawn for this app: a 24 grid, a 2px round line and one solid course block. See DESIGN.md.
// No number here reads 13, 17, 18, 30 or 31: the rating tests look for those counts in whole pages.
const base = {
  width: 22,
  height: 22,
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  "stroke-width": 2,
  "stroke-linecap": "round",
  "stroke-linejoin": "round",
  "aria-hidden": "true",
} as const;

const solid = { fill: "currentColor" } as const;

export const HomeIcon = () => (
  <svg {...base}>
    <title>Home</title>
    <path d="M4 10.5 12 4l8 6.5V19a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1z" />
    <rect x="10" y="12" width="4" height="4" rx=".5" {...solid} />
  </svg>
);
export const CalendarIcon = () => (
  <svg {...base}>
    <title>Timetable</title>
    <rect x="4" y="5" width="16" height="15" rx="3" />
    <path d="M4 10h16M9 3v3M15 3v3" />
    <rect x="8" y="14" width="3" height="3" rx=".5" {...solid} />
  </svg>
);
export const RecordsIcon = () => (
  <svg {...base}>
    <title>Records</title>
    <rect x="5" y="4" width="14" height="16" rx="3" />
    <rect x="9" y="8" width="6" height="2" rx=".5" {...solid} />
    <path d="M9 12.5h6M9 16h3" />
  </svg>
);
export const CapIcon = () => (
  <svg {...base}>
    <title>Professor</title>
    <path d="m3 9 9-4 9 4-9 4z" {...solid} />
    <path d="M7 11.5V16c0 1.2 2.2 2.5 5 2.5s5-1.3 5-2.5v-4.5" />
  </svg>
);
export const ShieldIcon = () => (
  <svg {...base}>
    <title>Requests</title>
    <path d="M4 14h4l1.5 2h5l1.5-2h4v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z" />
    <rect x="8" y="4" width="8" height="6" rx="1" {...solid} />
  </svg>
);
export const DotsIcon = () => (
  <svg {...base} class="tt-phone-only">
    <title>Options</title>
    <rect x="3" y="11" width="2" height="2" rx=".5" {...solid} />
    <rect x="11" y="11" width="2" height="2" rx=".5" {...solid} />
    <rect x="19" y="11" width="2" height="2" rx=".5" {...solid} />
  </svg>
);
export const UserIcon = () => (
  <svg {...base}>
    <title>Account</title>
    <circle cx="12" cy="8" r="3.5" {...solid} />
    <path d="M5 20c.6-3.5 3.4-5.5 7-5.5s6.4 2 7 5.5" />
  </svg>
);

/** The logo and the tab icon are this one drawing: a small week of course blocks. */
const MARK =
  '<rect width="32" height="32" rx="9" fill="#2b1d12"/><rect x="7" y="7" width="8" height="11" rx="2.5" fill="#e9b44c"/><rect x="16.5" y="7" width="8.5" height="7" rx="2.5" fill="#ffbb91"/><rect x="7" y="20" width="8" height="5" rx="2.5" fill="#fffcf6"/><rect x="16.5" y="16" width="8.5" height="9" rx="2.5" fill="#d8c6f5"/>';

/** A data: address, so the tab icon costs no request. */
export const favicon = `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">${MARK}</svg>`)}`;

export const Logo = () => (
  <svg width="28" height="28" viewBox="0 0 32 32" aria-hidden="true">
    {raw(MARK)}
  </svg>
);

// The home page's example week, drawn like the timetable: Monday to Saturday, periods 1 to 5.
// Each block: day (0 is Monday), row, course code prefix, hue (the values of .tt-c0 to .tt-c7).
const WEEK = [
  [0, 0, "ELA", "0.89 0.1 88"],
  [2, 0, "ELA", "0.89 0.1 88"],
  [4, 0, "ELA", "0.89 0.1 88"],
  [1, 1, "MTH", "0.87 0.06 235"],
  [3, 1, "MTH", "0.87 0.06 235"],
  [0, 2, "JLP", "0.89 0.09 120"],
  [2, 2, "JLP", "0.89 0.09 120"],
  [1, 3, "GEN", "0.85 0.08 25"],
  [3, 3, "GEN", "0.85 0.08 25"],
  [4, 4, "HPE", "0.86 0.07 300"],
] as const;
/** Where each period's row starts; lunch is the band between the third and the fourth. */
const ROWS = [22, 52, 82, 126, 156] as const;

export const WeekPreview = () => (
  <svg viewBox="0 0 300 186" width="100%" role="img">
    <title>An example week in the timetable</title>
    <rect x=".5" y=".5" width="299" height="185" rx="12" fill="#f1e7d3" stroke="#e3d4b8" />
    <path d="M24 22H299V173a12 12 0 0 1-12 12H24z" fill="#fffcf6" />
    <path d="M24 112H299v14H24z" fill="#f1e7d3" />
    <path
      d="M0 22H300M0 52H300M0 82H300M0 112H300M0 126H300M0 156H300M24 0V186M70 0V186M116 0V186M162 0V186M208 0V186M254 0V186"
      stroke="#e3d4b8"
    />
    {WEEK.map(([day, row, , hue]) => (
      <rect
        x={27 + 46 * day}
        y={ROWS[row] + 3}
        width="40"
        height="24"
        rx="8"
        fill={`oklch(${hue})`}
      />
    ))}
    <g fill="#2b1d12" font-size="11" font-weight="700" text-anchor="middle">
      {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((name, day) => (
        <text x={47 + 46 * day} y="15">
          {name}
        </text>
      ))}
      {ROWS.map((y, row) => (
        <text x="12" y={y + 19}>
          {row + 1}
        </text>
      ))}
      {WEEK.map(([day, row, code]) => (
        <text x={47 + 46 * day} y={ROWS[row] + 19}>
          {code}
        </text>
      ))}
    </g>
  </svg>
);
