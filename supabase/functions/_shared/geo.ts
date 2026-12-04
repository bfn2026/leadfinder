// US states and city lists used to split large state-wide searches into city searches.

export interface UsState { abbr: string; name: string; fips: string }

export const US_STATES: UsState[] = [
  ["AL", "Alabama", "01"], ["AK", "Alaska", "02"], ["AZ", "Arizona", "04"], ["AR", "Arkansas", "05"],
  ["CA", "California", "06"], ["CO", "Colorado", "08"], ["CT", "Connecticut", "09"], ["DE", "Delaware", "10"],
  ["DC", "District of Columbia", "11"], ["FL", "Florida", "12"], ["GA", "Georgia", "13"], ["HI", "Hawaii", "15"],
  ["ID", "Idaho", "16"], ["IL", "Illinois", "17"], ["IN", "Indiana", "18"], ["IA", "Iowa", "19"],
  ["KS", "Kansas", "20"], ["KY", "Kentucky", "21"], ["LA", "Louisiana", "22"], ["ME", "Maine", "23"],
  ["MD", "Maryland", "24"], ["MA", "Massachusetts", "25"], ["MI", "Michigan", "26"], ["MN", "Minnesota", "27"],
  ["MS", "Mississippi", "28"], ["MO", "Missouri", "29"], ["MT", "Montana", "30"], ["NE", "Nebraska", "31"],
  ["NV", "Nevada", "32"], ["NH", "New Hampshire", "33"], ["NJ", "New Jersey", "34"], ["NM", "New Mexico", "35"],
  ["NY", "New York", "36"], ["NC", "North Carolina", "37"], ["ND", "North Dakota", "38"], ["OH", "Ohio", "39"],
  ["OK", "Oklahoma", "40"], ["OR", "Oregon", "41"], ["PA", "Pennsylvania", "42"], ["RI", "Rhode Island", "44"],
  ["SC", "South Carolina", "45"], ["SD", "South Dakota", "46"], ["TN", "Tennessee", "47"], ["TX", "Texas", "48"],
  ["UT", "Utah", "49"], ["VT", "Vermont", "50"], ["VA", "Virginia", "51"], ["WA", "Washington", "53"],
  ["WV", "West Virginia", "54"], ["WI", "Wisconsin", "55"], ["WY", "Wyoming", "56"],
].map(([abbr, name, fips]) => ({ abbr, name, fips }));

export function findState(text: string | null | undefined): UsState | null {
  if (!text) return null;
  const t = text.trim();
  const upper = t.toUpperCase();
  const byAbbr = US_STATES.find((s) => s.abbr === upper);
  if (byAbbr) return byAbbr;
  const lower = ` ${t.toLowerCase()} `;
  // Longest name first so "West Virginia" wins over "Virginia".
  const sorted = [...US_STATES].sort((a, b) => b.name.length - a.name.length);
  return sorted.find((s) => new RegExp(`[^a-z]${s.name.toLowerCase()}[^a-z]`).test(lower)) ?? null;
}

/** Abbreviation from a free-text "City, ST" or "ST" string, e.g. "Tampa, FL" -> "FL". */
export function stateFromLocation(location: string): UsState | null {
  const m = location.match(/,\s*([A-Za-z]{2})\b\s*(\d{5})?\s*$/);
  if (m) return findState(m[1]);
  return findState(location);
}

/**
 * Largest places (cities/towns) in a state by 2020 Census population, from the free Census API.
 * Used only to split a state-wide search into city searches; nothing here becomes lead data.
 */
export async function largestCities(state: UsState, limit: number, apiKey?: string): Promise<string[]> {
  const url = new URL("https://api.census.gov/data/2020/dec/pl");
  url.searchParams.set("get", "NAME,P1_001N");
  url.searchParams.set("for", "place:*");
  url.searchParams.set("in", `state:${state.fips}`);
  if (apiKey) url.searchParams.set("key", apiKey);
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new Error(`Census API ${res.status}`);
    const rows = (await res.json()) as string[][];
    return rows
      .slice(1)
      .map(([name, pop]) => ({ name: cleanPlaceName(name), pop: Number(pop) }))
      .filter((r) => r.name && Number.isFinite(r.pop))
      .sort((a, b) => b.pop - a.pop)
      .slice(0, limit)
      .map((r) => r.name);
  } catch (err) {
    console.warn("Census city lookup failed", String(err));
    return [];
  }
}

/** "Miami city, Florida" -> "Miami"; "Town 'n' Country CDP, Florida" -> "Town 'n' Country". */
export function cleanPlaceName(censusName: string): string {
  const beforeComma = censusName.split(",")[0] ?? "";
  return beforeComma
    .replace(/\s+(city and borough|consolidated government \(balance\)|metro government \(balance\)|unified government \(balance\)|urban county|city|town|village|borough|CDP|municipality)$/i, "")
    .replace(/\s*\(balance\)$/i, "")
    .trim();
}
