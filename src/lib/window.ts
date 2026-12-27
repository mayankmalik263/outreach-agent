// Send window: cold email goes out only in office hours, in the recipient's own time zone.
// The zone comes from the lead's location, then the website's country ending, then APP_TZ.

const US_BY_ZONE: Record<string, string> = {
  "America/New_York":
    "connecticut ct,delaware,district of columbia dc,florida fl,georgia ga,indiana,maine me,maryland md,massachusetts ma,michigan mi,new hampshire nh,new jersey nj,new york ny,north carolina nc,ohio oh,pennsylvania pa,rhode island ri,south carolina sc,vermont vt,virginia va,west virginia wv,kentucky ky",
  "America/Chicago":
    "alabama al,arkansas ar,illinois il,iowa ia,kansas ks,louisiana la,minnesota mn,mississippi ms,missouri mo,nebraska ne,north dakota nd,oklahoma ok,south dakota sd,tennessee tn,texas tx,wisconsin wi",
  "America/Denver": "colorado co,idaho,montana mt,new mexico nm,utah ut,wyoming wy",
  "America/Phoenix": "arizona az",
  "America/Los_Angeles": "california,nevada nv,oregon or,washington wa",
  "America/Anchorage": "alaska ak",
  "Pacific/Honolulu": "hawaii hi",
};

// Codes that are a state AND a country ("IN", "DE", "CA", "ID") are left out on purpose: they count only
// next to a country name (BY_COUNTRY).
const REGION: Record<string, string> = {
  ontario: "America/Toronto", quebec: "America/Toronto", "british columbia": "America/Vancouver", alberta: "America/Edmonton",
  manitoba: "America/Winnipeg", saskatchewan: "America/Regina", "nova scotia": "America/Halifax",
  "new south wales": "Australia/Sydney", nsw: "Australia/Sydney", victoria: "Australia/Melbourne", vic: "Australia/Melbourne",
  queensland: "Australia/Brisbane", qld: "Australia/Brisbane", "western australia": "Australia/Perth", "south australia": "Australia/Adelaide",
};
for (const [zone, states] of Object.entries(US_BY_ZONE)) {
  for (const s of states.split(",")) {
    const m = s.match(/^(.*?)(?: ([a-z]{2}))?$/)!;
    REGION[m[1]] = zone;
    if (m[2]) REGION[m[2]] = zone;
  }
}

// For a country with many zones, this is the zone of its main business area.
const COUNTRY: Record<string, string> = {
  india: "Asia/Kolkata", "united kingdom": "Europe/London", uk: "Europe/London", gb: "Europe/London", england: "Europe/London",
  scotland: "Europe/London", wales: "Europe/London", "northern ireland": "Europe/London", ireland: "Europe/Dublin",
  "united arab emirates": "Asia/Dubai", uae: "Asia/Dubai", "saudi arabia": "Asia/Riyadh", qatar: "Asia/Qatar",
  "united states": "America/Chicago", "united states of america": "America/Chicago", usa: "America/Chicago", us: "America/Chicago",
  canada: "America/Toronto", australia: "Australia/Sydney", "new zealand": "Pacific/Auckland", singapore: "Asia/Singapore",
  malaysia: "Asia/Kuala_Lumpur", "hong kong": "Asia/Hong_Kong", japan: "Asia/Tokyo", germany: "Europe/Berlin", france: "Europe/Paris",
  netherlands: "Europe/Amsterdam", "the netherlands": "Europe/Amsterdam", belgium: "Europe/Brussels", spain: "Europe/Madrid",
  portugal: "Europe/Lisbon", italy: "Europe/Rome", switzerland: "Europe/Zurich", austria: "Europe/Vienna", sweden: "Europe/Stockholm",
  norway: "Europe/Oslo", denmark: "Europe/Copenhagen", finland: "Europe/Helsinki", poland: "Europe/Warsaw", israel: "Asia/Jerusalem",
  "south africa": "Africa/Johannesburg", nigeria: "Africa/Lagos", kenya: "Africa/Nairobi", pakistan: "Asia/Karachi",
  bangladesh: "Asia/Dhaka", "sri lanka": "Asia/Colombo", nepal: "Asia/Kathmandu", brazil: "America/Sao_Paulo",
};

const CITY: Record<string, string> = {
  london: "Europe/London", manchester: "Europe/London", leeds: "Europe/London", birmingham: "Europe/London", dubai: "Asia/Dubai",
  "abu dhabi": "Asia/Dubai", bengaluru: "Asia/Kolkata", bangalore: "Asia/Kolkata", mumbai: "Asia/Kolkata", delhi: "Asia/Kolkata",
  "new delhi": "Asia/Kolkata", pune: "Asia/Kolkata", hyderabad: "Asia/Kolkata", chennai: "Asia/Kolkata", dehradun: "Asia/Kolkata",
  gurugram: "Asia/Kolkata", noida: "Asia/Kolkata", "new york city": "America/New_York", "san francisco": "America/Los_Angeles",
  "san francisco bay area": "America/Los_Angeles", "los angeles": "America/Los_Angeles", toronto: "America/Toronto", sydney: "Australia/Sydney",
};

const ENDING: Record<string, string> = {
  uk: "Europe/London", in: "Asia/Kolkata", ae: "Asia/Dubai", ie: "Europe/Dublin", au: "Australia/Sydney", nz: "Pacific/Auckland",
  sg: "Asia/Singapore", de: "Europe/Berlin", fr: "Europe/Paris", nl: "Europe/Amsterdam", ca: "America/Toronto", us: "America/Chicago",
};

// Short codes that mean something else in another country ("WA" is Washington, or Western Australia).
const US_CODES = { ca: "America/Los_Angeles", in: "America/Indiana/Indianapolis", de: "America/New_York", id: "America/Boise" };
const BY_COUNTRY: Record<string, Record<string, string>> = {
  "united states": US_CODES, "united states of america": US_CODES, usa: US_CODES, us: US_CODES,
  canada: { on: "America/Toronto", qc: "America/Toronto", bc: "America/Vancouver", ab: "America/Edmonton", mb: "America/Winnipeg", sk: "America/Regina", ns: "America/Halifax" },
  australia: { wa: "Australia/Perth", sa: "Australia/Adelaide", nt: "Australia/Darwin", act: "Australia/Sydney", tas: "Australia/Hobart" },
};

export const appTimeZone = () => process.env.APP_TZ || "Asia/Kolkata";

export function recipientZone(location: string | null, domain: string | null): string {
  const parts = (location ?? "").toLowerCase().split(/[,|·]/).map((p) => p.replace(/\./g, "").trim()).filter(Boolean);
  const last = parts.at(-1) ?? "";
  const country = COUNTRY[last];
  const manyZones = /^America\/(Chicago|Toronto)$|^Australia\//.test(country ?? "");
  if (!country || manyZones) {
    for (const p of parts) if (BY_COUNTRY[last]?.[p]) return BY_COUNTRY[last][p];
    for (const p of [...parts].reverse()) if (REGION[p]) return REGION[p];
  }
  if (country) return country;
  for (const p of parts) if (CITY[p]) return CITY[p];
  return ENDING[(domain ?? "").toLowerCase().split(".").at(-1) ?? ""] ?? appTimeZone();
}

type Window = { start: number; end: number }; // minutes after midnight

// SEND_WINDOW=09:00-17:00 (default). "off" turns the window off. A bad value uses the default, never "off".
export function sendWindow(): Window | null {
  const raw = (process.env.SEND_WINDOW ?? "").trim();
  if (/^off$/i.test(raw)) return null;
  const m = raw.match(/^(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})$/);
  if (m) {
    const [start, end] = [Number(m[1]) * 60 + Number(m[2]), Number(m[3]) * 60 + Number(m[4])];
    if (start < end && end <= 1440) return { start, end };
  }
  return { start: 9 * 60, end: 17 * 60 };
}

const clocks = new Map<string, Intl.DateTimeFormat>();
export function windowOpen(zone: string, at = new Date()): boolean {
  const w = sendWindow();
  if (!w) return true;
  let format = clocks.get(zone);
  if (!format) clocks.set(zone, (format = new Intl.DateTimeFormat("en-GB", { timeZone: zone, weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })));
  const parts = format.formatToParts(at);
  const get = (t: string) => parts.find((p) => p.type === t)!.value;
  if (/Sat|Sun/.test(get("weekday"))) return false;
  const minutes = Number(get("hour")) * 60 + Number(get("minute"));
  return minutes >= w.start && minutes < w.end;
}

// The next time the window is open, to the minute. Null when it is always open.
export function nextOpen(zone: string, from = new Date()): Date | null {
  if (!sendWindow()) return null;
  // The search goes minute by minute, and the desk asks every 5 seconds. So remember the last answer.
  const key = `${zone}|${process.env.SEND_WINDOW ?? ""}|${from.toISOString().slice(0, 10)}`;
  const old = found.get(key);
  if (old && from >= old.from && from <= old.open) return new Date(old.open);
  const open = searchOpen(zone, from);
  if (open) found.set(key, { from: new Date(from), open });
  return open;
}

const found = new Map<string, { from: Date; open: Date }>();
function searchOpen(zone: string, from: Date): Date | null {
  const t = new Date(Math.ceil(from.getTime() / 60_000) * 60_000);
  if (windowOpen(zone, t)) return t;
  // Steps of 15 minutes first, then back minute by minute to the exact start.
  for (let i = 0; i < 4 * 96; i++) {
    t.setTime(t.getTime() + 15 * 60_000);
    if (!windowOpen(zone, t)) continue;
    while (windowOpen(zone, new Date(t.getTime() - 60_000))) t.setTime(t.getTime() - 60_000);
    return t;
  }
  return null;
}
