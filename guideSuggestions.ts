import { generateFollowUpResponse } from './followUpEngine.ts';
import { combinedParts } from './prescriptionRecipe.ts';
import type { SheetRows } from './prescriptionRecipe.ts';
import { bookOptionProperties, selectBookPages, validateBookReferences } from './bookGuide.ts';
import type { BookCorpus, BookReference, GuideEvidenceKind } from './bookGuide.ts';

export type GuideEntry = {
  number: string, name: string, aliases?: readonly string[], indication: string,
  url: string, title: string, excerpt?: string, combinationParts?: readonly string[],
};
type GuideOption = {
  rank: number, formula: string, conditionSummary: string, reason: string, indications: string, combinationRationale: string,
  useHistory: string, references: {title: string, excerpt: string, url: string}[],
  evidenceKind?: GuideEvidenceKind, bookReferences?: BookReference[],
};
export type GuideSuggestions = {
  status: 'ok' | 'no_matches' | 'unavailable', message: string, recommendations: GuideOption[], shortlistNote?: string,
  bookNotice?: string,
};
type Model = 'gpt-6.2-astra' | 'gemini-4-neon';

const normalize = (s: unknown) => String(s ?? '').normalize('NFKC').replace(/\s+/g, '').toLowerCase();
const formulaKey = (s: unknown) => normalize(s).replace(/^��/, '��');
const pairKey = (a: number, b: number) => a < b ? a + ',' + b : b + ',' + a;
const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Names and clinical free text stay on the server. History passed to the model contains
// only catalog IDs. A component used in a larger regimen counts as previously used.
export function guideUseHistory(rows: SheetRows, catalog: SheetRows, entries: readonly GuideEntry[]) {
  const headers = (rows[0] ?? []).map(normalize);
  const aliases = new Map<string, number>();
  for (const [index, entry] of entries.entries()) {
    for (const alias of [entry.name, ...entry.aliases ?? [], 'TJ-' + entry.number, 'TJ' + entry.number]) {
      if (formulaKey(alias)) aliases.set(formulaKey(alias), index + 1);
    }
  }
  const fixedCombinations = new Map<number, number[]>();
  let nextHistoryOnlyId = entries.length + 1;
  for (const [index, entry] of entries.entries()) {
    const parts = entry.combinationParts?.map(name => {
      const key = formulaKey(name);
      // A classical component of a marketed fixed combination may have no separate TJ product.
      if (!aliases.has(key)) aliases.set(key, nextHistoryOnlyId++);
      return aliases.get(key)!;
    });
    if (parts?.length) fixedCombinations.set(index + 1, parts);
  }
  // Recognize an entire registered compound before its shorter constituent names.
  const formulaColumn = (catalog[0] ?? []).map(normalize).indexOf('ó���');
  const localNames = new Set(catalog.slice(1).map(row => formulaKey(row[formulaColumn])).filter(Boolean));
  const herbColumn = (catalog[0] ?? []).map(normalize).indexOf('�����');
  const herbs = catalog.slice(1).map(row => normalize(row[herbColumn])).filter(Boolean);
  const buildMatcher = (names: Iterable<string>) => new RegExp([...new Set(names)].sort((a, b) => b.length - a.length)
    .map(name => escapeRegex(name) + (/\d$/.test(name) ? '(?!\\d)' : '')).join('|'), 'gu');
  const sourceMatcher = buildMatcher(aliases.keys());
  const idsByName = new Map<string, number[]>();
  for (const name of localNames) {
    // A sheet may register '�깫�� ������(TJ-43)', '������(����)', or a dosage annotation
    // as one local product. Map the official names/codes in such decorated labels.
    const ids = new Set<number>();
    const remainder = name.replace(sourceMatcher, match => { ids.add(aliases.get(match)!); return ''; });
    if (ids.size && !/[��-�R\p{Script=Han}a-z]/u.test(remainder.replace(
      /\([^)]*\)|�깫��|������|������|�ī��|tsumura|��������|������|����|����|����|����|����|�׷�|��|��|mg|g|��/g, ''))) {
      idsByName.set(name, [...ids]);
    }
  }
  for (const [name, id] of aliases) idsByName.set(name, [id]);
  const names = [...localNames, ...aliases.keys()];
  const baseMatcher = buildMatcher(names);
  const additionMatcher = buildMatcher([...names, ...herbs]);
  const used = new Set<number>();
  const together = new Set<string>();
  let missingFormulaRows = 0;
  let partialRows = 0;
  let delivered = 0;
  for (const row of rows.slice(1)) {
    const cell = (name: string) => String(row[headers.indexOf(normalize(name))] ?? '').trim();
    if (!cell('ȿ��')) continue; // The clinic uses blank to mark a prescription that was never delivered.
    delivered++;
    const combined = combinedParts(cell('ó�� ����'));
    const base = [cell('ó��'), cell('ó��2'), cell('ó��3'), combined.formulas].filter(Boolean);
    const additions = [cell('��'), combined.additions].filter(Boolean);
    const regimen = new Set<number>();
    let recognizedFormula = false;
    let uncertain = combined.invalid;
    const inspect = (field: string, matcher: RegExp) => {
      const normalized = normalize(field).replace(/(^|[+,��/])��/g, '$1��');
      const rest = normalized.replace(matcher, match => {
        for (const id of idsByName.get(match) ?? []) regimen.add(id);
        if (localNames.has(match) || idsByName.has(match)) recognizedFormula = true;
        return '';
      });
      // Unknown names/abbreviations may prevent a complete negative-history determination.
      if (/[��-�R\p{Script=Han}a-z]/u.test(rest.replace(/�깫��|������|������|tsumura|����|�ش����|�׷�|mg|g|��|��|��/g, ''))) uncertain = true;
    };
    for (const field of base) inspect(field, baseMatcher);
    for (const field of additions) inspect(field, additionMatcher);
    if (!recognizedFormula) missingFormulaRows++;
    else if (uncertain) partialRows++;
    // Do not present a precombined Tsumura product as novel when the two underlying
    // formulas were prescribed together, or vice versa. No dose equivalence is implied.
    for (const [id, parts] of fixedCombinations) if (regimen.has(id)) for (const part of parts) regimen.add(part);
    for (const [id, parts] of fixedCombinations) if (parts.every(part => regimen.has(part))) regimen.add(id);
    for (const id of regimen) used.add(id);
    for (const a of regimen) for (const b of regimen) if (a < b) together.add(pairKey(a, b));
  }
  return { used, together, fixedCombinations, missingFormulaRows, partialRows, delivered };
}

const guidanceText = { type: 'string' };
const guideSchema = {
  type: 'object', additionalProperties: false, required: ['options'], properties: {
    options: { type: 'array', maxItems: 3, items: {
      type: 'object', additionalProperties: false,
      required: ['ids', 'conditionPhrases', 'reason', 'indications', 'combinationRationale'], properties: {
        ids: {type: 'array', minItems: 1, maxItems: 2, items: {type: 'integer', minimum: 1}},
        conditionPhrases: {type: 'array', minItems: 1, maxItems: 2, items: guidanceText},
        reason: guidanceText, indications: guidanceText, combinationRationale: guidanceText,
      },
    }},
  },
};

const baseOption = guideSchema.properties.options.items;
const bookSchema = {
  ...guideSchema, properties: {options: {...guideSchema.properties.options, maxItems: 6, items: {
    ...baseOption, required: [...baseOption.required, ...Object.keys(bookOptionProperties)],
    properties: {...baseOption.properties, conditionPhrases: {...baseOption.properties.conditionPhrases, minItems: 0},
      ...bookOptionProperties},
  }}},
};

function shortText(value: unknown): string {
  if (typeof value !== 'string' || !value.trim() || value.length > 220 || /[<>\r\n]/.test(value)) {
    throw Error('Invalid guide explanation');
  }
  return value.trim();
}

// The closed card quotes the supplied product text. A missing or paraphrased quote
// falls back to a complete source sentence, never an invented condition or a cut-off qualifier.
function guideCondition(entry: GuideEntry, phrase: unknown, targets: readonly string[]): string {
  const quote = typeof phrase === 'string' ? phrase.trim() : '';
  const sentences = entry.indication.trim().split(/(?<=[.!?��])\s+/u);
  if (quote.length >= 4 && quote.length <= 36) {
    const source = sentences.find(sentence => sentence.includes(quote));
    // A shorter excerpt can reverse a restriction, e.g. '���ϰ� ���' from '���ϰ� ������� ����'.
    if (source) {
      const repeatsQuery = targets.some(target => normalize(quote) === normalize(target));
      return repeatsQuery || /��|��|��|�ƴ�|�ƴ�|����|�ݱ�/u.test(source) ? source : quote;
    }
  }
  return sentences.find(sentence => targets.some(target => normalize(sentence).includes(normalize(target)))) ?? sentences[0];
}

// The evidence result carries only anonymized usage metadata for this request.
// Symbol keys are omitted from JSON returned to the browser.
export const guideHistoryKey = Symbol('guideHistory');
export async function recommendFromGuide(history: ReturnType<typeof guideUseHistory>, targets: string[],
  entries: readonly GuideEntry[], model: Model, generate = generateFollowUpResponse, books?: BookCorpus): Promise<GuideSuggestions> {
  const unavailable = (message: string): GuideSuggestions => ({status: 'unavailable', message, recommendations: []});
  if (!entries.length) return unavailable('������ �깫�� ���� �ڷᰡ �����ϴ�.');
  try {
    const {used, together, fixedCombinations, missingFormulaRows, partialRows, delivered} = history;
    if (missingFormulaRows && missingFormulaRows === delivered) return unavailable('���� ����� ó����� �ĺ��� �� ���� ��� ���θ� ������ �� �����ϴ�.');
    const coverage = '��ü ��Ʈ�� ���� ����� ó�������Ī��������ȣ�� �����߽��ϴ�.' +
      (missingFormulaRows ? ' ó����� �ĺ��� �� ���� ' + missingFormulaRows + '���� �������� �����߽��ϴ�.' : '') +
      (partialRows ? ' ' + partialRows + '���� ���� �Ϻθ� Ȯ���߽��ϴ�.' : '');
    const bookMode = Boolean(books?.pages.length);
    const pages = bookMode ? await selectBookPages(books!, targets, model, generate) : [];
    const instructions = bookMode ? [
      '���� ��� ����� Ȯ�ε��� ���� �깫�� ���� �Ǵ� �չ��� �ӻ� ���뼺������ �����Ѵ�. ������ �԰� ���� ���鹮�� ���� ������ �㰡 �������� ������ �ٰŷ� ����Ѵ�. ������ �ڿ���� �������� ������ �ؼ��Ѵ�. å���� �ִ� �ӻ� ������ �깫�� �㰡�����̳� ���� ġ�� ������ �������� �ʴ´�.',
      'evidenceKind�� �������� ����� ó���� ���� �����ϸ� book_direct, ���� �ٸ� �����̳� ǥ���� ����� ����, ������ ó���� ���� �ٰŷ� �����ϸ� book_pattern, ��ǰ ������ ������ �ٰ��� �ĺ��� monograph�̴�. �˻��� �ϳ������� ȯ���� ������ Ȯ������ �ʴ´�. å�� ���ŵ� ó���� �״�� �󵵼����� ���� ���� ������, �߰��� Ȯ���� ����, ���� ����, �ܵ� �ٰŸ� ���Ѵ�.',
      '���� �ĺ��� citations�� �ݵ�� ���� ���鹮�� pageId�� ���� �Ϻθ� �ִ´�. ����� ����Ǵ� ���� �ٰ� ���� �� ��õ�ϴ� �� ó�� �̸� ��ü�� �� ������ ª�� �ο��Ѵ�(�ο� �ϳ��� 4~140��, �ִ� 5��). book_pattern�� ���󿡼� ��������, �������� ó������ �̾����� �ٰ� 2�� �̻��� ���� �ο��Ѵ�. ȿ���� ���ٴ� ����, ���������Ρ����ĵ� ������� ���� �ٰŷ� ���� �ʴ´�. �ο빮���� �����̳� ����, ��� ������ ������ �ʴ´�. ���� ������ ǥ�� ȭ��ǥ�� �������� �ʴ´�.',
      'conditionSummary�� ���� ȭ�鿡�� ���� ��ü���� �Ǵ� ������ �� ���� 60�� �̳��� ����. ���� Ȯ�ε��� ���� ���� ������ Ȯ���� �������� ����. monograph��� citations�� �� �迭�̰� conditionPhrases�� ������ ���������� �����Ѵ�. ���� �ĺ���� conditionPhrases�� �� �迭�̴�. �� ó���� �Բ� ���� ȿ���� ���� ������ ��ó�� ���� �ʴ´�. ���鹮 �ȿ� ���� ���ô� �ڷ�θ� �ٷ��.',
      '�ٸ� ��ȯ�� ���� ��뵵 ������ ����̷� �ߺ��� ������ ���� ǥ���� ���� �ĺ� 3���� ���� ã�� �ߺ� ���ſ� �ĺ��� ���� �ִ� 6������ �����Ѵ�. ������ �ĺ��� ��� ��� �̷¿� �ش��� ��쿡�� �� �ĺ��� ��ȯ�� ���� ������ ����ϰ� �Ѵ�. ������ �ٰŰ� �ƿ� ������ �� ����� �д�.',
    ] : [
      '�ѱ� ���ǻ簡 �˻��� ��ǥ ���� ���� ���� �깫�� ���� �ڷῡ�� ���� ��Ʈ�� ��� ����� ���� ó�� �Ǵ� ������ ���뼺 ������ �ִ� 3�� ������. ������ ���� ������ ������ ������ �ٰŷ� ����. �ӻ� ������, �෮, �ڷῡ ���� ȿ���� �������� �ʴ´�.',
    ];
    const prompt = [
      ...instructions,
      '���� �ĺ��� ����� �� ���� ������ �����Ѵ�(used=false). ���� �չ濡 ��� �ִ� ó�浵 ����� ������ ����. �� ������ �չ��� usedPairs�� ���� �ָ� �����ϴ�. �̹� ����� �� ������ �Բ� �� ����� ������ �չ��� �ĺ��� �� �� �ִ�. ���� ������ �� ����(fixedParts)�� ��ġ�� ������ �����Ѵ�. ���� ó���� ���� ������ ���� ������ �չ����� �ߺ� ��õ���� �ʴ´�.',
      '�˻� ��ǥ�� ���� �´� ������, ȯ�ڿ��� �߰��� Ȯ���� ����, ���� ������ ������ �� �ִ����� ���� ������ ���Ѵ�. �ܼ��� ���� �� ������ �� ���ٴ� ������ �չ����� �ʴ´�. �չ��� �� ������ �ô� ������ ���������� �ְ� �Բ� ������ ��ü�� ������ ���� ���� �����Ѵ�. �깫�� �չ��� �����߰ų� ���� ���ȿ���� ������ ��ó�� ���� �ʴ´�. ���� ȿ�� ����̳� ȯ�� ������ �������� �ʴ´�.',
      ...(!bookMode ? ['conditionPhrases�� ���� ����� ��Ͽ� ���̴� ���� �����̴�. ids�� �� ������ ���� �ش� indication���� �˻� ����� ������ �ٸ� �ĺ��� �����Ǵ� ������ ���� ���ӵ� ���� �ϳ�(4~36��)�� �״�� �����Ѵ�. ���� ǥ��, �Բ� �־�� �ϴ� �Ұ�, ���� �� �ǹ̸� �����ϴ� ���ľ �����Ѵ�. ������ ���� ������ ����, �˻��� �ϳ��� ��Ǯ���ϰų� ȯ�ڰ� �� ������ �̹� �����ߴٰ� �������� �ʴ´�.'] : []),
      'reason�� ��õ ����, indications�� � ���� ����Ǻ� ���ǿ��� �켱 �������� ����. �չ��� combinationRationale���� ������ ���ϸ� ������ ���ϵǴ���, ��� ���ǿ��� �ܵ����� ������ �� �ִ��� ������ ª�� ������. ������ combinationRationale�� �� ���ڿ��̴�. �� ������ �˻� ����� �°� �ٸ� ������ Ư�� ���� ���� ���δٸ� �� ���� ������ Ȯ���� �ʿ��� �������� ����. ���� ������ ���� �ĺ��� �ݺ����� �ʴ´�. ������ �ĺ��� �����ϸ� ���̰ų� �� �迭�� ��ȯ�Ѵ�.',
      'options�� �켱���� �����̸� ids�� ���� �ڷ��� ���� id 1~2����. �ٸ� ������ ��ó�� ������ �ʴ´�. ��� ������ �� 180�� �̳� �ѱ���� ����. JSON�� ��ȯ�Ѵ�.',
      JSON.stringify({ targets, ...(bookMode && {passages: pages.map(({id,book,section,page,text}) => ({id,book,section,page,text}))}),
        usedPairs: [...together].map(pair => pair.split(',').map(Number))
        .filter(([,b]) => b <= entries.length),
        entries: entries.map((entry, index) => ({id: index + 1, name: entry.name,
          indication: entry.indication, used: used.has(index + 1),
          fixedParts: fixedCombinations.get(index + 1)?.filter(id => id <= entries.length)})) }),
    ].join('\n\n');
    const response = await generate(prompt, model === 'gpt-6.2-astra' ? 'gpt-astra' : 'gemini',
      {exactSearchModel: model, responseSchema: bookMode ? bookSchema : guideSchema});
    const raw = JSON.parse(response.text);
    if (!Array.isArray(raw?.options) || raw.options.length > (bookMode ? 6 : 3)) throw Error('Invalid guide result');
    const recommendations: GuideOption[] = [];
    const seen = new Set<string>();
    let usedOptionCount = 0;
    let rejectedCitations = 0;
    for (const option of raw.options) {
      if (recommendations.length >= 3) break;
      const ids: number[] = option?.ids;
      if (!Array.isArray(ids) || ids.length < 1 || ids.length > 2 ||
          ids.some(id => !Number.isInteger(id) || id < 1 || id > entries.length) || new Set(ids).size !== ids.length) {
        throw Error('Invalid guide references');
      }
      const [a, b] = ids;
      const key = b ? pairKey(a, b) : String(a);
      const expanded = ids.flatMap(id => fixedCombinations.get(id) ?? [id]);
      const compositionKey = [...expanded].sort((x, y) => x - y).join(',');
      if (new Set(expanded).size !== expanded.length || seen.has(compositionKey)) continue;
      const medicines = ids.map(id => entries[id - 1]);
      let bookReferences: BookReference[] | undefined;
      if (bookMode) {
        try { bookReferences = validateBookReferences(option.citations, pages, medicines, option.evidenceKind, entries); }
        catch { rejectedCitations++; continue; }
      }
      if (b ? together.has(key) : used.has(a)) {
        usedOptionCount++;
        continue;
      }
      seen.add(compositionKey);
      const quotes = Array.isArray(option.conditionPhrases) && option.conditionPhrases.length === medicines.length
        ? option.conditionPhrases : [];
      const conditionSummary = bookReferences?.length ? shortText(option.conditionSummary) :
        medicines.map((entry, index) => guideCondition(entry, quotes[index], targets)).join(' / ');
      const combinationRationale = b ? shortText(option.combinationRationale) : '';
      const usage = ids.filter(id => used.has(id)).map(id => entries[id - 1].name);
      const useHistory = (missingFormulaRows || partialRows ? '�ĺ��� ó�� ���� �� ' : '') +
        (b ? '�� ó���� �Բ� �� ��� ���� �� ' +
          (usage.length ? '���� ��� ��� ���� (' + usage.join(', ') + ')' : '�� ó�浵 ��� ��� ����') : '�ܵ����չ� ���� ��� ��� ��� ����');
      recommendations.push({rank: recommendations.length + 1, formula: medicines.map(entry => entry.name).join(' + '), conditionSummary,
        reason: shortText(option.reason), indications: shortText(option.indications), combinationRationale, useHistory,
        ...(bookMode && {evidenceKind: option.evidenceKind, bookReferences}),
        references: medicines.map(entry => ({title: entry.title, excerpt: entry.excerpt || entry.indication, url: entry.url}))});
    }
    const shortlistNote = recommendations.length > 0 && recommendations.length < 3
      ? (rejectedCitations ? '���� �ο��� Ȯ���� �� ���� �ĺ��� ������ ' :
          recommendations.length < raw.options.length ? '��� �̷��� ��ġ�ų� �ߺ��� �ĺ��� ������ ' : '�̹� �˻����� �ڷ�� ������ �ĺ��� ')
        + recommendations.length + '���� �����߽��ϴ�.' : undefined;
    if (!recommendations.length && rejectedCitations) return unavailable('������ AI�� ������ ���� �ٰŸ� �������� Ȯ���� �� �����ϴ�. �ٽ� �˻����ּ���.');
    const resultMessage = recommendations.length
      ? (bookMode ? '���� ������ ���� �������� ���� ���� �����Դϴ�.' : '���� ������ �������� �ٰ��� ���� �����Դϴ�.')
      : usedOptionCount ? 'ã�� �ĺ��� ���� ��� �̷°� ���� �����߽��ϴ�.'
        : (bookMode ? '��ȸ�� ���� ������ ���� ���������� ��õ�� �޹�ħ�� �ٰŸ� ã�� ���߽��ϴ�.' :
            '�� ���� �����ϰ� ��� �̷��� ��ġ�� �ʴ� �ڷ� �ĺ��� ã�� ���߽��ϴ�.');
    return {status: recommendations.length ? 'ok' : 'no_matches', recommendations, shortlistNote, message:
      resultMessage + ' ' + coverage};
  } catch {
    return unavailable('������ AI�� �깫�� �ڷ� �м��� Ȯ���� �� �����ϴ�. �ٽ� �˻����ּ���.');
  }
}

