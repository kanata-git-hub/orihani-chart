import { createHash } from 'node:crypto';

export type SheetRows = unknown[][];

export interface PrescriptionPatient {
  id: string;
  name: string;
  chartNumber: string;
  age: string;
  gender: string;
  symptoms: string;
  date: string;
  dateLabel: string;
  rowNumber: number;
  prescription: string;
  formulas: string[];
  additions: string;
  removals: string;
  recordCount: number;
}

export class RecipeError extends Error {
  status: number;
  constructor(message: string, status = 422) {
    super(message);
    this.name = 'RecipeError';
    this.status = status;
  }
}

const text = (value: unknown) => value == null ? '' : String(value).trim();
const key = (value: unknown) => text(value).normalize('NFKC').replace(/\s+/g, '').toLowerCase();
const herbKey = (value: unknown) => ['��Ȳ', '��Ȳ���뷮'].includes(key(value)) ? '��Ȳ' : key(value);
const ephedraName = (value: unknown) => key(value) === '��Ȳ���뷮' ? '��Ȳ ���뷮' : '��Ȳ';
const cleanHeader = (value: unknown) => key(value);
const splitFormulas = (value: string) => value.split(/[+��]/).map(text).filter(Boolean);
const isEmptyModifier = (value: string) => !value || /^(?:����|����|�ش����|[-??])$/.test(value.trim());
const modifierParts = (value: string) => value.normalize('NFKC').split(/[,��;\n]/).map(text).filter(Boolean);

export function parsePrescriptionAdditions(value: string, hasFormula: (formulaKey: string) => boolean) {
  const addedFormulas: string[] = [];
  const herbAdditions: string[] = [];
  if (!isEmptyModifier(value)) {
    for (const part of modifierParts(value)) {
      // Keep a registered name intact. A '+' may also belong to a herb dose.
      const formulas = hasFormula(key(part)) ? [part] : splitFormulas(part);
      if (formulas.length && formulas.every(formula => hasFormula(key(formula)))) addedFormulas.push(...formulas);
      else herbAdditions.push(part);
    }
  }
  return {addedFormulas, herbAdditions};
}

export function combinedParts(value: string) {
  let formulas = value.normalize('NFKC').trim();
  const modifiers: { additions?: string; removals?: string } = {};
  let invalid = false;
  // Only strip explicitly labelled trailing notes. Unlabelled ratios/instructions
  // remain in the formula text and must never be discarded as decoration.
  while (formulas.endsWith(')')) {
    let depth = 0;
    let start = -1;
    for (let index = formulas.length - 1; index >= 0; index--) {
      if (formulas[index] === ')') depth++;
      else if (formulas[index] === '(' && --depth === 0) { start = index; break; }
    }
    if (start < 0) { invalid = true; break; }
    const body = formulas.slice(start + 1, -1).trim();
    if (!/^(?:��|��)\s*:/.test(body)) break;
    const chunks: string[] = [];
    let chunkStart = 0;
    depth = 0;
    for (let index = 0; index < body.length; index++) {
      if (body[index] === '(') depth++;
      else if (body[index] === ')') depth--;
      else if (body[index] === ',' && depth === 0 && /^\s*(?:��|��)\s*:/.test(body.slice(index + 1))) {
        chunks.push(body.slice(chunkStart, index).trim());
        chunkStart = index + 1;
      }
      if (depth < 0) invalid = true;
    }
    if (depth !== 0) invalid = true;
    chunks.push(body.slice(chunkStart).trim());
    for (const chunk of chunks) {
      const note = chunk.match(/^(��|��)\s*:\s*([\s\S]+)$/);
      if (!note) { invalid = true; continue; }
      const field = note[1] === '��' ? 'additions' : 'removals';
      if (modifiers[field] !== undefined) invalid = true;
      modifiers[field] = text(note[2]);
    }
    formulas = formulas.slice(0, start).trim();
  }
  return { formulas, ...modifiers, invalid };
}

function dateValue(value: string): number {
  const match = value.match(/^(\d{4})\s*[.\-/��]\s*(\d{1,2})\s*[.\-/��]\s*(\d{1,2})(?:\s*[.��])?(?:\s.*)?$/);
  if (!match) return 0;
  const [, y, m, d] = match.map(Number);
  const valueMs = Date.UTC(y, m - 1, d);
  const date = new Date(valueMs);
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d ? valueMs : 0;
}

type PatientRecord = PrescriptionPatient & { sortDate: number; combined: string };

function patientRecords(rows: SheetRows): PatientRecord[] {
  if (!rows.length) throw new RecipeError('�Ѿ�ȯ�� ��Ʈ�� �����Ͱ� �����ϴ�.');
  const headers = rows[0].map(cleanHeader);
  for (const header of ['����', '��ȣ', '����', '����']) {
    if (!headers.includes(header)) throw new RecipeError(`�Ѿ�ȯ�� ��Ʈ�� '${header}' ���� ã�� �� �����ϴ�.`);
  }
  if (!headers.includes('ó��') && !headers.includes('ó������')) {
    throw new RecipeError('�Ѿ�ȯ�� ��Ʈ�� ó�� ���� ã�� �� �����ϴ�.');
  }
  const get = (row: unknown[], name: string) => text(row[headers.indexOf(cleanHeader(name))]);
  return rows.slice(1).flatMap((row, index) => {
    const name = get(row, '����');
    if (!name) return [];
    const rowNumber = index + 2;
    const chartNumber = get(row, '��ȣ');
    const payment = get(row, '������');
    const delivery = get(row, '�����');
    const date = dateValue(payment) ? payment : dateValue(delivery) ? delivery : payment || delivery;
    const dateLabel = dateValue(payment) ? '������' : dateValue(delivery) ? '�����' : '��¥ ��Ȯ��';
    const combined = get(row, 'ó�� ����');
    const combinedInfo = combinedParts(combined);
    const enteredFormulas = ['ó��', 'ó��2', 'ó��3'].flatMap(column => splitFormulas(get(row, column)));
    const formulas = enteredFormulas.length ? enteredFormulas : splitFormulas(combinedInfo.formulas);
    const additions = get(row, '��');
    const removals = get(row, '��');
    let prescription = combined || formulas.join(' + ');
    if (!isEmptyModifier(additions) && combinedInfo.additions === undefined) prescription += ` (��: ${additions})`;
    if (!isEmptyModifier(removals) && combinedInfo.removals === undefined) prescription += ` (��: ${removals})`;
    return [{
      // Numberless rows have no durable patient identity. Bind selection to this exact
      // row content so a row insertion/edit cannot silently select a different person.
      id: chartNumber ? `chart:${chartNumber}` : `row:${rowNumber}:${createHash('sha256').update(JSON.stringify(row)).digest('hex').slice(0,16)}`,
      name, chartNumber, age: get(row, '����'), gender: get(row, '����'), symptoms: get(row, '����'),
      date, dateLabel, rowNumber, prescription, formulas, additions, removals, recordCount: 1,
      sortDate: dateValue(date), combined,
    }];
  });
}

function groups(rows: SheetRows): Map<string, PatientRecord[]> {
  const result = new Map<string, PatientRecord[]>();
  for (const patient of patientRecords(rows)) {
    const history = result.get(patient.id) || [];
    history.push(patient);
    result.set(patient.id, history);
  }
  for (const history of result.values()) history.sort((a, b) => b.sortDate - a.sortDate || b.rowNumber - a.rowNumber);
  return result;
}

const publicPatient = (record: PatientRecord, recordCount: number): PrescriptionPatient => {
  const { sortDate, combined, ...patient } = record;
  return { ...patient, recordCount };
};

export function searchPrescriptionPatients(rows: SheetRows, query: { name: string; gender?: string; symptoms?: string }): PrescriptionPatient[] {
  const name = key(query.name);
  if (!name) throw new RecipeError('ȯ�� �̸��� �Է����ּ���.', 400);
  const gender = key(query.gender);
  const symptoms = text(query.symptoms).split(/\s+/).map(key).filter(Boolean);
  const matches: PrescriptionPatient[] = [];
  for (const history of groups(rows).values()) {
    const match = history.some(record => key(record.name).includes(name)
      && (!gender || key(record.gender) === gender)
      && symptoms.every(term => key(record.symptoms).includes(term)));
    if (match) matches.push(publicPatient(history[0], history.length));
  }
  return matches.sort((a, b) => dateValue(b.date) - dateValue(a.date) || b.rowNumber - a.rowNumber);
}

export function getLatestPrescriptionPatient(rows: SheetRows, patientId: string): PrescriptionPatient {
  const history = groups(rows).get(patientId);
  if (!history) throw new RecipeError('������ ȯ�ڸ� ã�� �� �����ϴ�. �ٽ� �˻����ּ���.', 404);
  return publicPatient(history[0], history.length);
}

function exactGrams(value: unknown, description: string): number {
  const raw = text(value).replace(/\s*(?:g|�׷�)\s*$/i, '').trim();
  if (!/^\d+(?:\.\d+)?$/.test(raw)) throw new RecipeError(`${description}�� �Է��� Ȯ�����ּ���. ����(g)�� ����� �� �ֽ��ϴ�.`);
  const grams = Number(raw);
  if (!Number.isFinite(grams) || grams <= 0) throw new RecipeError(`${description}�� �Է��� 0���� ū ���ڿ��� �մϴ�.`);
  return grams;
}

function ephedraPackTarget(part: string): { name: string; perPackGrams: number; dailyGrams: number } | null {
  const normalized = part.normalize('NFKC').trim();
  const prefix = normalized.match(/^([^()]+?)\s*\(/);
  if (!prefix || herbKey(prefix[1]) !== '��Ȳ') return null;
  const match = normalized.match(/^([^()]+?)\s*\(\s*(\d+(?:\.\d+)?)\s*(?:g|�׷�)\s*\)$/i);
  if (!match) throw new RecipeError(`'${part}'�� �Ѵ� ��Ȳ �뷮�� Ȯ�����ּ���. '��Ȳ(5g)' �Ǵ� '��Ȳ ���뷮(2.5g)'ó�� ����� g ������ �Է����ּ���.`);
  const perPackGrams = exactGrams(match[2], `${ephedraName(match[1])} �Ѵ� �뷮`);
  const dailyGrams = Number((perPackGrams * 2).toFixed(8));
  if (!Number.isFinite(dailyGrams) || dailyGrams <= 0) throw new RecipeError(`'${part}'�� �Ѵ� ��Ȳ �뷮�� ����� �� �����ϴ�.`);
  return { name: ephedraName(match[1]), perPackGrams, dailyGrams };
}

export function calculatePrescriptionRecipe(patient: PrescriptionPatient, herbRows: SheetRows): { herbs: { name: string; dailyGrams: number }[]; warnings: string[] } {
  const headers = (herbRows[0] || []).map(cleanHeader);
  const formulaIndex = headers.indexOf('ó���');
  const herbIndex = headers.indexOf('�����');
  const amountIndex = headers.indexOf('�Է�');
  if ([formulaIndex, herbIndex, amountIndex].some(index => index < 0)) throw new RecipeError('���� ��Ʈ�� ó�������������Է� ���� Ȯ�����ּ���.');
  const knownFormulas = new Set(herbRows.slice(1).map(row => key(row[formulaIndex])).filter(Boolean));
  const {addedFormulas, herbAdditions} = parsePrescriptionAdditions(patient.additions, formula => knownFormulas.has(formula));
  if (!isEmptyModifier(patient.additions) && !addedFormulas.length && !herbAdditions.length) {
    throw new RecipeError('��(�߰� ó�桤����) ǥ�⸦ Ȯ�����ּ���.');
  }
  // Merge every formula before applying herb modifiers, regardless of their
  // order in '��'. Keep the original patient fields for display and validation.
  const formulas = [...patient.formulas, ...addedFormulas];
  if (!formulas.length) throw new RecipeError('���� �ֱ� ��Ͽ� ó���� �����ϴ�. ��Ʈ�� ó���� �Է��� �� �ٽ� ��ȸ���ּ���.');
  const formulaKeys = [...new Set(formulas.map(key))];
  const recipe = new Map<string, { name: string; dailyGrams: number }>();
  const knownHerbs = new Map<string, string>();
  for (const row of herbRows.slice(1)) {
    const herb = text(row[herbIndex]);
    if (herb) knownHerbs.set(herbKey(herb), herb);
  }
  for (const formulaKey of formulaKeys) {
    const formulaRows = herbRows.slice(1).filter(row => key(row[formulaIndex]) === formulaKey);
    const formulaName = formulas.find(formula => key(formula) === formulaKey)!;
    if (!formulaRows.length) throw new RecipeError(`���� ��Ʈ���� '${formulaName}' ó���� ã�� ���߽��ϴ�. ó����̳� ���� ǥ�⸦ Ȯ�����ּ���.`);
    const seen = new Set<string>();
    for (const row of formulaRows) {
      const name = text(row[herbIndex]);
      if (!name) throw new RecipeError(`'${formulaName}' ó�濡 ������� ��� �ֽ��ϴ�.`);
      const canonicalHerb = herbKey(name);
      if (seen.has(canonicalHerb)) throw new RecipeError(`'${formulaName}' ó�濡 '${name}' ���簡 �ߺ� ��ϵǾ� �ֽ��ϴ�. ���� ��Ʈ�� Ȯ�����ּ���.`);
      seen.add(canonicalHerb);
      const amount = exactGrams(row[amountIndex], `${formulaName} / ${name}`);
      const current = recipe.get(canonicalHerb);
      if (!current || amount > current.dailyGrams) recipe.set(canonicalHerb, { name, dailyGrams: amount });
    }
  }
  const warnings: string[] = [];
  let ephedraDirectiveSeen = false;
  let ephedraPackTargetSeen = false;
  let hasDailyAdditions = false;
  let hasOrdinaryRemovals = false;
  const claimEphedraDirective = (canonicalHerb: string, isPackTarget = false) => {
    if (canonicalHerb !== '��Ȳ') return;
    if (ephedraDirectiveSeen && (ephedraPackTargetSeen || isPackTarget)) throw new RecipeError('��Ȳ ���ð� ��/�� �Ǵ� ��Ȳ ���뷮 ��Ī���� �ߺ��Ǿ� �ֽ��ϴ�. �ϳ��� ��Ȳ ���ø� �����ּ���.');
    ephedraDirectiveSeen = true;
    ephedraPackTargetSeen ||= isPackTarget;
  };
  const applyPackTarget = (target: { name: string; perPackGrams: number; dailyGrams: number }, removal = false) => {
    claimEphedraDirective('��Ȳ', true);
    if (!knownHerbs.has('��Ȳ')) throw new RecipeError(`'${target.name}'�� ���� ��Ʈ���� ã�� ���߽��ϴ�.`);
    if (removal && !recipe.has('��Ȳ')) throw new RecipeError(`��(���� ����) '${target.name}'�� ���� ó�濡 �����ϴ�. ���� �������� �� ĭ�� �Ѵ� �뷮�� �Է����ּ���.`);
    // This explicitly configured per-pack target replaces the complete daily amount.
    recipe.set('��Ȳ', { name: target.name, dailyGrams: target.dailyGrams });
    warnings.push(`${target.name}: ${target.perPackGrams}g/�� �� 2�� = ${target.dailyGrams}g/���� ���������� �����߽��ϴ�.`);
  };
  if (herbAdditions.length) {
    const seen = new Set<string>();
    for (const part of herbAdditions) {
      const packTarget = ephedraPackTarget(part);
      if (packTarget) { applyPackTarget(packTarget); continue; }
      const match = part.match(/^([^\d+:��()]+?)\s*[:��]?\s*(\+?)(\d+(?:\.\d+)?)\s*(?:g|�׷�)?\s*(�߰�)?$/i);
      if (!match) throw new RecipeError(`��(�߰� ó�桤����) '${part}'�� ó����� ã�� ���߰ų� ���� �뷮�� ���ų� ǥ�Ⱑ �ùٸ��� �ʽ��ϴ�. ��ϵ� ó����� �״��, �Ϲ� ����� '����� 2g'(1�Ϸ�), �Ѵ� ��Ȳ�� '��Ȳ(5g)'ó�� �Է����ּ���. ���� ó�桤����� ��ǥ�� �������ּ���.`);
      const enteredName = text(match[1]);
      const canonicalHerb = herbKey(enteredName);
      const catalogName = knownHerbs.get(canonicalHerb);
      claimEphedraDirective(canonicalHerb);
      // The sheet lists formula ingredients, not every permissible extra herb.
      // Accept an explicit dose for a new name, but never absorb a malformed
      // quantity (for example '-5g' or '.5g') into that name.
      if (!catalogName && !/^[\p{L}\p{M}]+(?:\s+[\p{L}\p{M}]+)*$/u.test(enteredName)) {
        throw new RecipeError(`��(�߰� ����) '${part}'�� ������� �뷮�� Ȯ�����ּ���. '��� 5g'ó�� ������� ��� �뷮�� �Է����ּ���.`);
      }
      if (!catalogName && knownFormulas.has(key(enteredName))) {
        throw new RecipeError(`��(�߰� ó��) '${enteredName}'�� ó����Դϴ�. �չ��Ϸ��� �뷮 ���� ó����� �Է����ּ���.`);
      }
      if (seen.has(canonicalHerb)) throw new RecipeError(`��(�߰� ����)�� '${text(match[1])}'�� �ߺ��Ǿ� �ֽ��ϴ�.`);
      seen.add(canonicalHerb);
      const extra = exactGrams(match[3], text(match[1]));
      const current = recipe.get(canonicalHerb);
      if (current && !match[2] && !match[4]) throw new RecipeError(`��(�߰� ����) '${current.name}'�� �̹� ó�濡 �ֽ��ϴ�. �߰������� ���������� ������ �� ���� ����� �ߴ��߽��ϴ�. �߰��Ϸ��� '${current.name} +${extra}g' �Ǵ� '${current.name} ${extra}g �߰�'�� �������ּ���.`);
      recipe.set(canonicalHerb, { name: current?.name || (canonicalHerb === '��Ȳ' ? ephedraName(match[1]) : catalogName || enteredName), dailyGrams: Number(((current?.dailyGrams || 0) + extra).toFixed(8)) });
      hasDailyAdditions = true;
    }
  }
  if (!isEmptyModifier(patient.removals)) {
    const parts = modifierParts(patient.removals);
    if (!parts.length) throw new RecipeError('��(���� ����) ǥ�⸦ Ȯ�����ּ���.');
    const seen = new Set<string>();
    for (const part of parts) {
      const packTarget = ephedraPackTarget(part);
      if (packTarget) { applyPackTarget(packTarget, true); continue; }
      const fraction = part.match(/^([^\d()]+?)\s+(\d+)\s*\/\s*(\d+)$/);
      const canonicalHerb = herbKey(fraction ? fraction[1] : part);
      claimEphedraDirective(canonicalHerb);
      if (seen.has(canonicalHerb)) throw new RecipeError(`��(���� ����)�� '${part}'�� �ߺ��Ǿ� �ֽ��ϴ�.`);
      seen.add(canonicalHerb);
      if (!recipe.has(canonicalHerb)) throw new RecipeError(`��(���� ����) '${part}'�� Ȯ�����ּ���. ���� �������� ����� �Ǵ� '����� 1/2' ������ ���� ������ ����� �� �ֽ��ϴ�.`);
      const current = recipe.get(canonicalHerb)!;
      if (fraction) {
        const numerator = Number(fraction[2]);
        const denominator = Number(fraction[3]);
        if (!Number.isFinite(numerator) || !Number.isFinite(denominator) || denominator <= 0 || numerator > denominator) {
          throw new RecipeError(`��(���� ����) '${part}'�� ���� ������ 0���� 1 ���̿��� �մϴ�.`);
        }
        const amount = Number((current.dailyGrams * numerator / denominator).toFixed(8));
        if (amount > 0) recipe.set(canonicalHerb, { ...current, dailyGrams: amount });
        else recipe.delete(canonicalHerb);
      } else recipe.delete(canonicalHerb);
      hasOrdinaryRemovals = true;
    }
  }
  if (!recipe.size) throw new RecipeError('���� �� ���簡 ���� �ʽ��ϴ�. ó���� Ȯ�����ּ���.');
  if (hasDailyAdditions) warnings.push('�Ϲ� ��: ǥ��� g��ŭ 1�� �뷮�� �߰��߽��ϴ�.');
  if (hasOrdinaryRemovals) warnings.push('�Ϲ� ��: ������� ������ ���� ����, N/D ������ ������ �ش� ������ŭ ������ϴ�.');
  if (!dateValue(patient.date)) warnings.push('��ȿ�� ��¥�� ���� ����� ��Ʈ�� �Ʒ� ���� �ֱ� ������� �����մϴ�.');
  return { herbs: [...recipe.values()], warnings };
}

export function createPrescriptionRecipe(patientRows: SheetRows, herbRows: SheetRows, patientId: string) {
  const history = groups(patientRows).get(patientId);
  if (!history) throw new RecipeError('������ ȯ�ڸ� ã�� �� �����ϴ�. �ٽ� �˻����ּ���.', 404);
  const latest = history[0];
  // The combination column may carry a ratio or instruction missing from the three formula columns.
  // Refuse a mismatch rather than silently discarding that instruction.
  const combinedInfo = combinedParts(latest.combined);
  const modifierMismatch = combinedInfo.invalid
    || (combinedInfo.additions !== undefined && key(combinedInfo.additions) !== key(latest.additions))
    || (combinedInfo.removals !== undefined && key(combinedInfo.removals) !== key(latest.removals));
  if (latest.combined && (modifierMismatch || key(combinedInfo.formulas) !== key(latest.formulas.join('+')))) {
    throw new RecipeError('ó�� ���հ� ���� ó�� ĭ�� ���� �ٸ��ų� �߰� ���ð� �ֽ��ϴ�. ��Ʈ�� ó�桤ó��2��ó��3 �� ó�� ������ Ȯ�����ּ���.');
  }
  const patient = publicPatient(latest, history.length);
  return { patient, ...calculatePrescriptionRecipe(patient, herbRows) };
}


