// Free business search on OpenStreetMap (Nominatim for the place, Overpass for the businesses).
// No key and no credits. Coverage is thin, mostly for businesses with a storefront.
/* eslint-disable @typescript-eslint/no-explicit-any -- map data is untyped JSON; fields are checked at use. */
import { normalizeDomain } from "./leads";

export const BUSINESS_TAGS = {
  dentist: ["amenity=dentist", "healthcare=dentist"],
  clinic: ["amenity=clinic", "amenity=doctors"],
  physiotherapist: ["healthcare=physiotherapist"],
  veterinary: ["amenity=veterinary"],
  salon: ["shop=hairdresser", "shop=beauty"],
  gym: ["leisure=fitness_centre"],
  restaurant: ["amenity=restaurant"],
  cafe: ["amenity=cafe"],
  hotel: ["tourism=hotel", "tourism=guest_house"],
  coaching: ["amenity=training", "office=educational_institution", "amenity=prep_school"],
  recruitment: ["office=employment_agency"],
  real_estate: ["office=estate_agent"],
  lawyer: ["office=lawyer"],
  accountant: ["office=accountant", "office=tax_advisor"],
  marketing_agency: ["office=advertising_agency"],
  travel_agency: ["shop=travel_agency", "office=travel_agent"],
  clothes: ["shop=clothes", "shop=boutique"],
  furniture: ["shop=furniture"],
} as const satisfies Record<string, readonly string[]>;
export type BusinessKind = keyof typeof BUSINESS_TAGS;

const HEADERS = { "User-Agent": "outreach-agent/1.0 (personal, low volume)", Accept: "application/json" };
const MIRRORS = ["https://overpass-api.de/api/interpreter", "https://overpass.kumi.systems/api/interpreter"];

export type Business = {
  name: string;
  domain: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
};

export function parseBusinesses(elements: any[]): Business[] {
  const seen = new Set<string>();
  const out: Business[] = [];
  for (const e of elements) {
    const t = e?.tags ?? {};
    const name = String(t["name:en"] ?? t.name ?? "").trim();
    if (!name) continue;
    const domain = normalizeDomain(t.website ?? t["contact:website"] ?? t.url);
    const key = domain ?? name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      name,
      domain,
      phone: t.phone ?? t["contact:phone"] ?? t["contact:mobile"] ?? null,
      email: t.email ?? t["contact:email"] ?? null,
      address: [t["addr:housenumber"], t["addr:street"], t["addr:suburb"], t["addr:city"]].filter(Boolean).join(", ") || null,
    });
  }
  return out;
}

export async function findBusinesses(kind: BusinessKind, place: string, radiusKm: number, limit: number): Promise<{ place: string; businesses: Business[] }> {
  const geo = await fetch(`https://nominatim.openstreetmap.org/search?${new URLSearchParams({ format: "jsonv2", limit: "1", q: place })}`, {
    headers: HEADERS,
    signal: AbortSignal.timeout(15_000),
  });
  if (!geo.ok) throw new Error(`The place search failed (${geo.status}). Try again in a minute.`);
  const hit = ((await geo.json()) as any[])[0];
  if (!hit) throw new Error(`The map does not know the place "${place}". Write the city and the country, for example "Pune, India".`);
  const around = `(around:${Math.round(radiusKm * 1000)},${Number(hit.lat)},${Number(hit.lon)})`;
  const clauses = BUSINESS_TAGS[kind].map((tag) => {
    const [k, v] = tag.split("=");
    return `nwr["${k}"="${v}"]["name"]${around};`;
  });
  const data = `[out:json][timeout:25];(${clauses.join("")});out center tags ${limit};`;
  const errors: string[] = [];
  for (const url of MIRRORS) {
    try {
      const res = await fetch(url, { method: "POST", headers: HEADERS, body: new URLSearchParams({ data }), signal: AbortSignal.timeout(35_000) });
      if (!res.ok) throw new Error(String(res.status));
      const json: any = await res.json();
      // Overpass can answer 200 with an error in "remark". That is a failure, not an empty market.
      if (json.remark && !json.elements?.length) throw new Error(String(json.remark).slice(0, 120));
      return { place: String(hit.display_name), businesses: parseBusinesses(json.elements ?? []) };
    } catch (e) {
      errors.push(`${new URL(url).hostname}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  throw new Error(`The free map service did not answer (${errors.join("; ")}). Wait a few minutes, or use search_web.`);
}
