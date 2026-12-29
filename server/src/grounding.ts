import { taiwanAreas } from './restaurantSchema.js';

// 這些標籤容易被模型隨意套用，文案要有相關字詞才採用。
const tagEvidence: Record<string, RegExp> = {
  便當: /便當|餐盒/,
  健康餐: /健康|舒肥|藜麥|低卡|沙拉|餐盒/,
  素食: /素食|蔬食|全素|蛋奶素|純素|植物肉/,
  宵夜: /宵夜|消夜|深夜|凌晨|半夜|夜貓/,
  下午茶: /下午茶|咖啡|甜點|蛋糕|鬆餅|司康/,
  約會: /約會|情侶|浪漫/,
  聚餐: /聚餐|聚會|多人|包廂|家庭/,
};

const placeWord = /站|夜市|商圈|市場|老街|大學|車站|路|街|巷|區|鄉|鎮|市|縣|公園|廟|宮/;
const streetAddress = /(?:路|街|道|巷|弄|段|村|里|鄰).*\d|\d+\s*(?:號|巷|弄)/;

function compact(value: unknown) {
  return typeof value === 'string' ? value.replace(/臺/g, '台').replace(/\s+/g, '') : '';
}

function shortName(area: string) {
  const short = area.replace(/[市縣區鄉鎮]$/, '');
  return short.length >= 2 ? short : area;
}

/** 行政區要有自己的依據；文案只提到縣市時，只保留縣市。 */
function groundArea(caption: string, city: string, district: string, evidence: string) {
  if (!city || (district && !taiwanAreas[city]?.includes(district))) return { city: '', district: '' };

  const isOnlyCity = shortName(evidence) === shortName(city);
  const hasPlaceEvidence = evidence.length >= 2 && !isOnlyCity && placeWord.test(evidence) && caption.includes(evidence);
  if (hasPlaceEvidence || (district && caption.includes(shortName(district)))) return { city, district };
  return { city: caption.includes(shortName(city)) ? city : '', district: '' };
}

/** 移除 AI 結果中文案沒有依據的地址、地區與標籤，避免把猜測當成事實。 */
export function groundInCaption(raw: Record<string, unknown>, sourceCaption: string): Record<string, unknown> {
  const caption = compact(sourceCaption);
  const result = { ...raw };

  const address = compact(raw.address);
  // 地址常會補上縣市，所以只比對去掉縣市與行政區後的部分。
  const street = address.replace(/^\d{3,6}/, '').replace(/^台灣/, '').replace(/^.{2}[市縣]/, '').replace(/^.{1,3}[區鄉鎮市]/, '');
  if (!streetAddress.test(address) || !street || !caption.includes(street)) result.address = '';

  Object.assign(result, groundArea(caption, compact(raw.city), compact(raw.district), compact(raw.areaEvidence)));
  // 模型的摘要可能含有被移除的內容，交由後續依查核後的欄位重組。
  result.aiSummary = '';

  for (const key of ['tags', 'aiDailyMealTags', 'aiCuisineTags']) {
    const tags = raw[key];
    if (Array.isArray(tags)) result[key] = tags.filter((tag) => tagEvidence[String(tag)]?.test(sourceCaption) ?? true);
  }
  return result;
}
