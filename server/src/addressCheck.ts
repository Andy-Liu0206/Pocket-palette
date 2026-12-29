import { searchPlaces, type PlaceCandidate } from './placeSearch.js';
import type { AddressStatus, ImportAnalyzeResponse } from './types.js';

type AddressCheck = {
  fields: Partial<Pick<ImportAnalyzeResponse, 'city' | 'district' | 'address'>>;
  addressStatus: AddressStatus;
  warnings: string[];
};

const sectionNumbers: Record<string, string> = { 一: '1', 二: '2', 三: '3', 四: '4', 五: '5', 六: '6', 七: '7', 八: '8', 九: '9' };

/** 只留路名到門牌，讓「臺北市…三段100號1樓」和「國華街3段100號」可以比對。 */
export function streetKey(address: string) {
  const normalized = address
    .normalize('NFKC')
    .replace(/臺/g, '台')
    .replace(/\s+/g, '')
    .replace(/([一二三四五六七八九])段/g, (_, digit: string) => `${sectionNumbers[digit]}段`)
    .replace(/^\d{3,6}/, '')
    .replace(/^台灣/, '')
    .replace(/^.{2}[市縣]/, '')
    .replace(/^.{1,3}[區鄉鎮市]/, '')
    .replace(/^.{1,3}[里村](?=.+[路街道])/, '');
  return normalized.match(/^.*?\d+(?:[-之]\d+)?號/)?.[0].replace('之', '-') ?? '';
}

function unverified(warning: string, fields: AddressCheck['fields'] = {}): AddressCheck {
  return { fields, addressStatus: 'unverified', warnings: [warning] };
}

function toFields({ city, district, address }: PlaceCandidate) {
  return { city, district, address };
}

/** 每筆結果都到地圖核對；只有地圖上的店名、地區與地址都一致才算已確認。 */
export async function checkAddress(result: ImportAnalyzeResponse): Promise<AddressCheck> {
  const { name = '', city = '', district = '', address = '' } = result;
  if (!name) return { fields: {}, addressStatus: 'unverified', warnings: [] };

  let places: PlaceCandidate[];
  try {
    places = await searchPlaces({ name, city, district });
  } catch (error) {
    console.error('Place search failed', error instanceof Error ? error.message : error);
    return unverified('地圖搜尋暫時無法使用，地址尚未確認。');
  }

  const [first] = places;
  if (!first) return unverified(address ? '地圖上查不到這家店，貼文中的地址尚未確認。' : '地圖上查不到這家店，請自行確認地址。');

  const mapAddresses = places
    .map((place) => place.address)
    .filter(Boolean)
    .slice(0, 3)
    .join('、');

  if (address) {
    const key = streetKey(address);
    const match = places.find((place) => key && streetKey(place.address) === key);
    if (match) return { fields: { city: match.city, district: match.district }, addressStatus: 'verified', warnings: [] };
    return unverified(mapAddresses ? `貼文地址和地圖不同，地圖上是：${mapAddresses}` : '地圖上有這家店但沒有門牌，地址尚未確認。');
  }

  if (places.length > 1) return unverified(`找到多家同名的店，請選擇正確的地址：${mapAddresses}`);
  if (!streetKey(first.address)) return unverified('地圖上有這家店但沒有完整門牌，請自行確認地址。', { city: first.city, district: first.district });
  // 貼文沒有地區可以對照時，同名的店不一定是同一家。
  if (!city) return unverified('貼文沒有提到地區，這是地圖上同名店家的地址，請確認是否為同一家。', toFields(first));
  return { fields: toFields(first), addressStatus: 'verified', warnings: [] };
}
