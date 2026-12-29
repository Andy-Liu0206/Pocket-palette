import { taiwanAreas } from './restaurantSchema.js';

const SEARCH_TIMEOUT_MS = 6000;

export type PlaceCandidate = { name: string; address: string; city: string; district: string };

export type PlaceQuery = { name: string; city: string; district: string };

type GooglePlacesResponse = {
  places?: { displayName?: { text?: string }; formattedAddress?: string }[];
};

type NominatimPlace = {
  name?: string;
  category?: string;
  display_name?: string;
  address?: { road?: string; house_number?: string };
};

function toTaiwanText(value: string) {
  return value.replace(/臺/g, '台');
}

function findArea(text: string) {
  const haystack = toTaiwanText(text);
  const city = Object.keys(taiwanAreas).find((item) => haystack.includes(item)) ?? '';
  const district = city ? taiwanAreas[city]?.find((item) => haystack.includes(item)) ?? '' : '';
  return { city, district };
}

function normalizeName(value: string) {
  return toTaiwanText(value)
    .toLowerCase()
    .replace(/[^\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}a-z0-9]/gu, '');
}

function isSameName(a: string, b: string) {
  const left = normalizeName(a);
  const right = normalizeName(b);
  if (left.length < 2 || right.length < 2) return false;
  return left.includes(right) || right.includes(left);
}

async function fetchJson<T>(url: string, init: RequestInit): Promise<T> {
  const response = await fetch(url, { ...init, signal: AbortSignal.timeout(SEARCH_TIMEOUT_MS) });
  if (!response.ok) throw new Error(`Place search failed: ${response.status}`);
  return (await response.json()) as T;
}

async function searchGoogle(query: string, apiKey: string): Promise<PlaceCandidate[]> {
  const payload = await fetchJson<GooglePlacesResponse>('https://places.googleapis.com/v1/places:searchText', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Goog-Api-Key': apiKey,
      'X-Goog-FieldMask': 'places.displayName,places.formattedAddress',
    },
    body: JSON.stringify({ textQuery: query, languageCode: 'zh-TW', regionCode: 'TW', pageSize: 5 }),
  });
  return (payload.places ?? []).map((place) => {
    const address = toTaiwanText(place.formattedAddress ?? '').replace(/^\d{3,6}/, '').replace(/^台灣/, '');
    return { name: place.displayName?.text ?? '', address, ...findArea(address) };
  });
}

// 沒有 Google 金鑰時的免費替代來源；小店可能查不到。
async function searchOpenStreetMap(query: string): Promise<PlaceCandidate[]> {
  const params = new URLSearchParams({
    q: query,
    format: 'jsonv2',
    countrycodes: 'tw',
    addressdetails: '1',
    limit: '5',
    'accept-language': 'zh-TW',
  });
  const payload = await fetchJson<NominatimPlace[]>(`https://nominatim.openstreetmap.org/search?${params}`, {
    headers: { 'User-Agent': 'PocketPaletteServer/0.1' },
  });
  return payload
    .filter((place) => place.category === 'amenity' || place.category === 'shop')
    .map((place) => {
      const area = findArea(place.display_name ?? '');
      const { road, house_number: houseNumber } = place.address ?? {};
      const street = road ? `${road}${houseNumber ? `${houseNumber.replace(/號$/, '')}號` : ''}` : '';
      return { name: place.name ?? '', address: street ? `${area.city}${area.district}${street}` : '', ...area };
    });
}

/** 用店名搜尋實際店家，只回傳店名相同且地區不衝突的結果。 */
export async function searchPlaces({ name, city, district }: PlaceQuery): Promise<PlaceCandidate[]> {
  const apiKey = process.env.GOOGLE_PLACES_API_KEY?.trim() ?? '';
  const search = (query: string) => (apiKey ? searchGoogle(query, apiKey) : searchOpenStreetMap(query));
  const findMatches = async (query: string) =>
    (await search(query)).filter(
      (place) =>
        place.city &&
        place.district &&
        isSameName(place.name, name) &&
        (!city || place.city === city) &&
        (!district || place.district === district),
    );

  const fullQuery = [name, city, district].filter(Boolean).join(' ');
  let matches = await findMatches(fullQuery);
  if (!matches.length && fullQuery !== name) {
    // OpenStreetMap 限制每秒一次請求。
    if (!apiKey) await new Promise((resolve) => setTimeout(resolve, 1100));
    matches = await findMatches(name);
  }

  const seen = new Set<string>();
  return matches.filter((place) => {
    const key = place.address || `${place.city}${place.district}`;
    return seen.has(key) ? false : Boolean(seen.add(key));
  });
}
