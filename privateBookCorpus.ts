import type { RecipeReference } from './clinicPrescriptionGuidance.ts';
import type { BookCorpus, BookPage } from './bookGuide.ts';

// This identifies the private worksheet; Google authorizes each request with the
// signed-in user's token. Never cache one reader's access for another reader.
const clinicBookSpreadsheetId = '12guWv7yErZeXLnQpRqD3i9A_7N_n--icDO7GF2KY1k4';
export type PrivateBookSource = { corpus: BookCorpus, notice?: never } | { corpus?: never, notice: string };

export async function readPrivateBooks(token: string): Promise<PrivateBookSource> {
  const id = process.env.PRESCRIPTION_BOOK_SHEET_ID ?? clinicBookSpreadsheetId;
  const unavailable = '임상 서적을 불러오지 못해 이번 검색의 문헌 근거는 쯔무라 제제 설명서로 제한됩니다.';
  if (!/^[\w-]+$/.test(id)) return { notice: unavailable };
  try {
    const response = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${id}/values/Books!A2:F`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(20000),
      redirect: 'error',
    });
    if ([401, 403, 404].includes(response.status)) {
      return { notice: '연결한 Google 계정으로 임상 서적을 열 수 없어 이번 검색의 문헌 근거는 쯔무라 제제 설명서로 제한됩니다.' };
    }
    if (!response.ok) return { notice: unavailable };
    const { values } = await response.json();
    if (!Array.isArray(values)) return { notice: unavailable };

    const pages: BookPage[] = [];
    const seen = new Set<string>();
    for (const row of values) {
      if (!Array.isArray(row)) return { notice: unavailable };
      if (!row.length || row.every(value => value === '')) continue;
      const [id, book, section, rawPage, text, topics] = row;
      const page = Number(rawPage);
      if (typeof id !== 'string' || !id.trim() || seen.has(id) ||
        typeof book !== 'string' || !book.trim() || typeof section !== 'string' || !section.trim() ||
        !Number.isSafeInteger(page) || page < 1 || typeof text !== 'string' || !text.trim() ||
        (topics !== undefined && typeof topics !== 'string')) return { notice: unavailable };
      seen.add(id);
      pages.push({ id, book, section, page, text, topics });
    }
    return pages.length ? { corpus: { pages } } : { notice: unavailable };
  } catch {
    // Google errors may contain request details; keep them out of logs and responses.
    return { notice: unavailable };
  }
}

// Optional internal reference only. No conversion, dose calculation or reconstruction.
function validAmounts(value: string): boolean {
  if (!value || value.length > 1000) return false;
  const seen = new Set<string>();
  return value.split(',').every(part => {
    const match = /^([가-힣]{1,24}) +([0-9]+(?:\.[0-9]+)?)$/u.exec(part.trim());
    if (!match || seen.has(match[1]) || !Number.isFinite(Number(match[2])) || Number(match[2]) <= 0) return false;
    seen.add(match[1]);
    return true;
  });
}

function parseFormula(row: unknown, includeAmounts: boolean): RecipeReference | null {
  if (!Array.isArray(row) || row.length < 5 || row.length > 6 || !row.every(value => typeof value === 'string')) return null;
  const [name, combined, herb, note, example, amounts = ''] = row.map((value: string) => value.trim());
  const formulas = combined.split(/[+＋]/).map(value => value.trim());
  const ingredients = herb ? [...formulas, herb] : formulas;
  const names = [name, ...ingredients];
  if (formulas.length < 2 || formulas.length > 16 || new Set(names).size !== names.length ||
      !names.every(value => /^[가-힣]{1,24}$/.test(value))) return null;
  if (!example.startsWith(name + '은 ') || !note || ![note, example].every(value =>
      /^[가-힣0-9 .,·]{1,240}$/u.test(value)) || ingredients.some(part => example.includes(part))) return null;
  return { name, formulas, herb, note, example, ...(includeAmounts && validAmounts(amounts) ? { amounts } : {}) };
}

export async function readClinicFormulas(token: string | null, includeAmounts = false): Promise<RecipeReference[]> {
  if (!token || /[\r\n]/.test(token)) return [];
  const id = process.env.PRESCRIPTION_BOOK_SHEET_ID ?? clinicBookSpreadsheetId;
  if (!/^[\w-]+$/.test(id)) return [];
  try {
    const response = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${id}/values/Formulas!A2:F20`, {
      headers: { Authorization: `Bearer ${token}` },
      cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(6000),
    });
    if (!response.ok) return [];
    const { values } = await response.json();
    if (!Array.isArray(values)) return [];
    // Skip incomplete rows and withhold any ambiguous name, leaving unrelated entries available.
    const entries = new Map<string, RecipeReference | null>();
    for (const row of values) {
      const product = parseFormula(row, includeAmounts);
      if (product) entries.set(product.name, entries.has(product.name) ? null : product);
    }
    return [...entries.values()].filter((value): value is RecipeReference => value !== null);
  } catch {
    // An unavailable reference must not interrupt charting or expose a token.
    return [];
  }
}
