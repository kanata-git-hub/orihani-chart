import { test } from 'node:test';
import assert from 'node:assert/strict';
import { searchPrescriptionPatients, getLatestPrescriptionPatient, calculatePrescriptionRecipe, createPrescriptionRecipe, RecipeError } from '../prescriptionRecipe.ts';
import type { SheetRows } from '../prescriptionRecipe.ts';

const header = ['����', '��ȣ', '����', '����', '����', '����/�ѱⰣ', '������', '�����', '1�� ���ڹ߼�', '1��', '2�� ���ڹ߼�', '2��', '����', 'ó��', 'ó��2', 'ó��3', '��', '��', 'ó�� ����'];
const row = (number: string, name: string, date: string, symptoms: string, formula = '�׽�Ʈó�氡', gender = '��'): unknown[] => [name, number, '40', gender, '', '', date, '', '', '', '', '', symptoms, formula];
const herbRows: SheetRows = [
  ['��ȣ', 'ó���', '�����', '�Է�'],
  [1, '�׽�Ʈó�氡', '���簡', 2], [1, '�׽�Ʈó�氡', '���糪', 0.29],
  [2, '�׽�Ʈó�泪', '���簡', 4], [2, '�׽�Ʈó�泪', '�����', 1.5],
];

test('same-name patients stay separate by chart number; optional gender and symptoms narrow candidates', () => {
  const rows = [header, row('101', '�׽�Ʈȯ��', '2026. 10. 01', '��ȭ ����'), row('102', '�׽�Ʈȯ��', '2026. 10. 02', '���� ����', undefined, '��')];
  assert.equal(searchPrescriptionPatients(rows, { name: '�׽�Ʈȯ��' }).length, 2);
  assert.equal(searchPrescriptionPatients(rows, { name: '�׽�Ʈȯ��', gender: '��' })[0].chartNumber, '101');
  assert.equal(searchPrescriptionPatients(rows, { name: '�׽�Ʈ', symptoms: '����' })[0].chartNumber, '102');
});

test('historical symptom finds patient but latest undelivered prescription comes from entire history', () => {
  const older = row('101', '�׽�Ʈȯ��', '2026. 9. 1', '����'); older[7] = '2026. 9. 3';
  const newer = row('101', '�׽�Ʈȯ��', '2026. 10. 30', '��ȭ ����', '�׽�Ʈó�泪');
  const [patient] = searchPrescriptionPatients([header, older, newer], { name: '�׽�Ʈȯ��', symptoms: '����' });
  assert.equal(patient.rowNumber, 3);
  assert.deepEqual(patient.formulas, ['�׽�Ʈó�泪']);
  assert.equal(patient.dateLabel, '������');
  assert.equal(patient.recordCount, 2);
});

test('equal or absent dates use bottom row, and blank chart numbers never merge', () => {
  const rows = [header, row('', '����ȯ��', '', '��'), row('', '����ȯ��', '', '��'), row('103', '��¥ȯ��', '2026-10-30', '��'), row('103', '��¥ȯ��', '2026-10-30', '��')];
  const patients = searchPrescriptionPatients(rows, { name: '����ȯ��' });
  assert.deepEqual(patients.map(p => p.rowNumber), [3, 2]);
  assert.notEqual(patients[0].id, patients[1].id);
  assert.equal(getLatestPrescriptionPatient(rows, 'chart:103').rowNumber, 5);
});

test('delivery date is fallback; malformed calendar dates are not accepted as newer', () => {
  const delivered = row('101', '�׽�Ʈȯ��', '', '��'); delivered[7] = '2026-10-29';
  const invalid = row('101', '�׽�Ʈȯ��', '2026-02-31', '��');
  const patient = getLatestPrescriptionPatient([header, delivered, invalid], 'chart:101');
  assert.equal(patient.rowNumber, 2);
  assert.equal(patient.dateLabel, '�����');
});

test('max duplicate grams across formulas; exact source names and fractional daily grams survive', () => {
  const patientRow = row('101', '�׽�Ʈȯ��', '2026-10-30', '��'); patientRow[14] = '�׽�Ʈó�泪';
  const result = createPrescriptionRecipe([header, patientRow], herbRows, 'chart:101');
  assert.deepEqual(result.herbs, [{ name: '���簡', dailyGrams: 4 }, { name: '���糪', dailyGrams: 0.29 }, { name: '�����', dailyGrams: 1.5 }]);
  assert.equal(Number((result.herbs[1].dailyGrams * 7).toFixed(2)), 2.03);
});

test('latest empty prescription blocks calculation instead of silently substituting an old one', () => {
  const rows = [header, row('101', '�׽�Ʈȯ��', '2026-10-01', '��'), row('101', '�׽�Ʈȯ��', '2026-10-30', '��', '')];
  assert.throws(() => createPrescriptionRecipe(rows, herbRows, 'chart:101'), /���� �ֱ� ��Ͽ� ó���� �����ϴ�/);
});

test('missing formulas, malformed quantities and duplicate catalog rows fail without partial recipes', () => {
  const patientRow = row('101', '�׽�Ʈȯ��', '2026-10-30', '��'); patientRow[14] = '����ó��';
  assert.throws(() => createPrescriptionRecipe([header, patientRow], herbRows, 'chart:101'), /ã�� ���߽��ϴ�/);
  patientRow[14] = '';
  assert.throws(() => createPrescriptionRecipe([header, patientRow], [...herbRows, [1, '�׽�Ʈó�氡', '���簡', 2]], 'chart:101'), /�ߺ� ���/);
  assert.throws(() => createPrescriptionRecipe([header, patientRow], [herbRows[0], [1, '�׽�Ʈó�氡', '���簡', '�� 2']], 'chart:101'), /�Է�/);
});

test('explicit herb additions add grams and plain herb removals remove the herb', () => {
  const patientRow = row('101', '�׽�Ʈȯ��', '2026-10-30', '��');
  patientRow[16] = '���簡 +1g, ����� 0.5g'; patientRow[17] = '���糪';
  const result = createPrescriptionRecipe([header, patientRow], herbRows, 'chart:101');
  assert.deepEqual(result.herbs, [{ name: '���簡', dailyGrams: 3 }, { name: '�����', dailyGrams: 0.5 }]);
  assert.equal(result.warnings.length, 2);
});

test('unsupported ratios, undosed additions and ambiguous combination text block calculation', () => {
  const patientRow = row('101', '�׽�Ʈȯ��', '2026-10-30', '��');
  patientRow[17] = '���簡 ����';
  assert.throws(() => createPrescriptionRecipe([header, patientRow], herbRows, 'chart:101'), /���� ����/);
  patientRow[17] = ''; patientRow[16] = '�̵�Ͼ���';
  assert.throws(() => createPrescriptionRecipe([header, patientRow], herbRows, 'chart:101'), /�뷮�� ���ų�/);
  patientRow[16] = ''; patientRow[18] = '�׽�Ʈó�氡 (1/2)';
  assert.throws(() => createPrescriptionRecipe([header, patientRow], herbRows, 'chart:101'), /ó�� ����/);
});

test('explicit daily grams add uncatalogued herbs to a three-formula recipe', () => {
  const catalog: SheetRows = [...herbRows, [3, '�׽�Ʈó���', '�����', 3]];
  const patientRow = row('101', '�׽�Ʈȯ��', '2026-11-30', '��');
  patientRow[14] = '�׽�Ʈó�泪'; patientRow[15] = '�׽�Ʈó���';
  for (const [addition, dailyGrams] of [['��� 5g', 5], [' ��� ��.���� ', 2.5], ['��� +5g', 5]] as const) {
    patientRow[16] = addition;
    const result = createPrescriptionRecipe([header, patientRow], catalog, 'chart:101');
    assert.deepEqual(result.herbs, [
      { name: '���簡', dailyGrams: 4 }, { name: '���糪', dailyGrams: 0.29 },
      { name: '�����', dailyGrams: 1.5 }, { name: '�����', dailyGrams: 3 },
      { name: '���', dailyGrams },
    ]);
    assert.deepEqual([1, 7, 15, 30].map(days => result.herbs.at(-1)!.dailyGrams * days),
      [dailyGrams, dailyGrams * 7, dailyGrams * 15, dailyGrams * 30]);
  }
});

test('uncatalogued herbs retain duplicate and removal rules', () => {
  const patientRow = row('101', '�׽�Ʈȯ��', '2026-11-30', '��');
  patientRow[16] = '��� 5g'; patientRow[17] = '��� 1/2';
  assert.deepEqual(createPrescriptionRecipe([header, patientRow], herbRows, 'chart:101').herbs.at(-1), { name: '���', dailyGrams: 2.5 });
  patientRow[17] = '���';
  assert.equal(createPrescriptionRecipe([header, patientRow], herbRows, 'chart:101').herbs.some(herb => herb.name === '���'), false);
  patientRow[17] = ''; patientRow[16] = '��� 5g, �� �� +1g';
  assert.throws(() => createPrescriptionRecipe([header, patientRow], herbRows, 'chart:101'), /�ߺ�/);
});

test('uncatalogued additions do not reinterpret malformed quantities as part of the herb name', () => {
  const patientRow = row('101', '�׽�Ʈȯ��', '2026-11-30', '��');
  for (const addition of ['���', '��� 0g', '��� -5g', '��� ?5g', '��� .5g', '��� /5g', '��� 1/2g', '��� 5mg', '��� 2.5.5g', ' 5g', ':5g']) {
    patientRow[16] = addition;
    assert.throws(() => createPrescriptionRecipe([header, patientRow], herbRows, 'chart:101'), RecipeError, addition);
  }
});

test('a registered formula with a dose is not silently added as a single herb', () => {
  const patientRow = row('101', '�׽�Ʈȯ��', '2026-11-30', '��');
  patientRow[16] = '�׽�Ʈó�泪 2g';
  assert.throws(() => createPrescriptionRecipe([header, patientRow], herbRows, 'chart:101'), /ó��/);
});

test('only-combination rows work and normalized headers tolerate spaces/newlines', () => {
  const customHeader = header.map(h => h === 'ó�� ����' ? 'ó��\n����' : h === '������' ? '����\n��' : h);
  const patientRow = row('101', '�׽�Ʈȯ��', '2026. 10. 30', '��', ''); patientRow[18] = '�׽�Ʈó�氡 + �׽�Ʈó�泪';
  assert.equal(createPrescriptionRecipe([customHeader, patientRow], herbRows, 'chart:101').herbs.length, 3);
});

test('empty searches and nonexistent patient ids are rejected', () => {
  assert.throws(() => searchPrescriptionPatients([header], { name: ' ' }), (error: unknown) => error instanceof RecipeError && error.status === 400);
  assert.throws(() => getLatestPrescriptionPatient([header], 'chart:101'), (error: unknown) => error instanceof RecipeError && error.status === 404);
});

test('numberless selection is invalidated when its sheet row changes', () => {
  const rows = [header, row('', '�׽�Ʈȯ��', '', '��')];
  const [patient] = searchPrescriptionPatients(rows, { name: '�׽�Ʈȯ��' });
  rows[1] = row('', '�ٸ�ȯ��', '', '��');
  assert.throws(() => getLatestPrescriptionPatient(rows, patient.id), /�ٽ� �˻�/);
});

test('matching explicit trailing combination modifiers calculate once and do not duplicate display', () => {
  const patientRow = row('101', '�׽�Ʈȯ��', '2026-10-30', '��');
  patientRow[16] = '���簡 1g �߰�'; patientRow[17] = '���糪';
  patientRow[18] = '�׽�Ʈó�氡 (��: ���簡 1g �߰�, ��: ���糪)';
  const result = createPrescriptionRecipe([header, patientRow], herbRows, 'chart:101');
  assert.deepEqual(result.herbs, [{ name: '���簡', dailyGrams: 3 }]);
  assert.equal(result.patient.prescription, patientRow[18]);
  patientRow[16] = ''; patientRow[18] = '�׽�Ʈó�氡 (��: ���糪)';
  assert.deepEqual(createPrescriptionRecipe([header, patientRow], herbRows, 'chart:101').herbs, [{ name: '���簡', dailyGrams: 2 }]);
});

test('combination notes that disagree with separate modifier columns are rejected', () => {
  const patientRow = row('101', '�׽�Ʈȯ��', '2026-10-30', '��');
  patientRow[17] = '���糪'; patientRow[18] = '�׽�Ʈó�氡 (��: ���簡)';
  assert.throws(() => createPrescriptionRecipe([header, patientRow], herbRows, 'chart:101'), /ó�� ����/);
  patientRow[17] = ''; patientRow[18] = '�׽�Ʈó�氡 (��: ���糪)';
  assert.throws(() => createPrescriptionRecipe([header, patientRow], herbRows, 'chart:101'), /ó�� ����/);
});

test('herb fractions retain the indicated ratio; invalid ratios are rejected', () => {
  const patientRow = row('101', '�׽�Ʈȯ��', '2026-10-30', '��');
  patientRow[17] = '���簡 1/2';
  assert.deepEqual(createPrescriptionRecipe([header, patientRow], herbRows, 'chart:101').herbs, [{ name: '���簡', dailyGrams: 1 }, { name: '���糪', dailyGrams: 0.29 }]);
  for (const invalid of ['���簡 1/0', '���簡 3/2']) {
    patientRow[17] = invalid;
    assert.throws(() => createPrescriptionRecipe([header, patientRow], herbRows, 'chart:101'), /���� ������/);
  }
  for (const duplicate of ['���簡 1/2, ���簡 1/2', '���簡 1/2, ���簡']) {
    patientRow[17] = duplicate;
    assert.throws(() => createPrescriptionRecipe([header, patientRow], herbRows, 'chart:101'), /�ߺ�/);
  }
});

test('ambiguous addition to an existing herb is blocked, while an explicit extra amount works', () => {
  const patientRow = row('101', '�׽�Ʈȯ��', '2026-10-30', '��'); patientRow[16] = '���簡 1g';
  assert.throws(() => createPrescriptionRecipe([header, patientRow], herbRows, 'chart:101'), /�߰������� ����������/);
  patientRow[16] = '���簡 1g �߰�';
  assert.equal(createPrescriptionRecipe([header, patientRow], herbRows, 'chart:101').herbs[0].dailyGrams, 3);
});

const ephedraRows: SheetRows = [
  ['��ȣ', 'ó���', '�����', '�Է�'],
  [1, '�׽�Ʈó�氡', '���簡', 2],
  [1, '�׽�Ʈó�氡', '��Ȳ', 3],
  [2, '�׽�Ʈó�泪', '���糪', 1],
  [3, '�׽�Ʈó���', '��Ȳ ���뷮', 6],
  [4, '�׽�Ʈó���', '�Ĺ�', 2],
  [4, '�׽�Ʈó���', '�ҿ�', 2],
];
const ephedraPatient = (addition = '', removal = '', formula = '�׽�Ʈó�氡') => {
  const patientRow = row('901', '����ȯ��', '2026-10-31', '��������', formula);
  patientRow[16] = addition;
  patientRow[17] = removal;
  return patientRow;
};

test('parenthesized ephedra is final per-pack target times two, with exact course quantities', () => {
  for (const [input, expectedName, daily, totals] of [
    ['��Ȳ(5g)', '��Ȳ', 10, [10, 70, 150, 300]],
    ['��Ȳ(6g)', '��Ȳ', 12, [12, 84, 180, 360]],
    ['��Ȳ(2.5g)', '��Ȳ', 5, [5, 35, 75, 150]],
    ['��Ȳ ���뷮(2.5g)', '��Ȳ ���뷮', 5, [5, 35, 75, 150]],
  ] as const) {
    const result = createPrescriptionRecipe([header, ephedraPatient(input)], ephedraRows, 'chart:901');
    const ephedra = result.herbs.filter(herb => herb.name.startsWith('��Ȳ'));
    assert.deepEqual(ephedra, [{ name: expectedName, dailyGrams: daily }]);
    assert.deepEqual([1, 7, 15, 30].map(days => ephedra[0].dailyGrams * days), totals);
    assert.equal(result.herbs.find(herb => herb.name === '���簡')?.dailyGrams, 2);
    assert.equal(result.warnings.length, 1);
    assert.match(result.warnings[0], /g\/�� �� 2�� = .*g\/���� ������/);
    assert.doesNotMatch(result.warnings[0], /�뷮�� �߰�/);
  }
});

test('per-pack targets normalize whitespace, fullwidth punctuation and uppercase gram unit', () => {
  for (const input of [' ��Ȳ ( 5 G ) ', '��Ȳ�����磩', '�� Ȳ (5g)', '��Ȳ\t( 5g )', '��Ȳ(5�׷�)']) {
    const result = createPrescriptionRecipe([header, ephedraPatient(input)], ephedraRows, 'chart:901');
    assert.deepEqual(result.herbs.find(herb => herb.name === '��Ȳ'), { name: '��Ȳ', dailyGrams: 10 });
  }
  const result = createPrescriptionRecipe([header, ephedraPatient(' ��Ȳ  ���뷮 �� 2.5 G �� ')], ephedraRows, 'chart:901');
  assert.deepEqual(result.herbs.find(herb => herb.name.startsWith('��Ȳ')), { name: '��Ȳ ���뷮', dailyGrams: 5 });
});

test('ephedra aliases share a base key and target overwrite, including the �� column', () => {
  const patientRow = ephedraPatient('', '��Ȳ ���뷮(2.5g)');
  patientRow[14] = '�׽�Ʈó���';
  const result = createPrescriptionRecipe([header, patientRow], ephedraRows, 'chart:901');
  assert.deepEqual(result.herbs.filter(herb => herb.name.startsWith('��Ȳ')), [{ name: '��Ȳ ���뷮', dailyGrams: 5 }]);
  assert.equal(result.warnings.length, 1);
  assert.equal(result.warnings[0], '��Ȳ ���뷮: 2.5g/�� �� 2�� = 5g/���� ���������� �����߽��ϴ�.');
  const ordinary = createPrescriptionRecipe([header, ephedraPatient('��Ȳ(5g)', '', '�׽�Ʈó���')], ephedraRows, 'chart:901');
  assert.deepEqual(ordinary.herbs, [{ name: '��Ȳ', dailyGrams: 10 }]);
});

test('�� per-pack target can introduce catalog ephedra, while �� cannot introduce an absent herb', () => {
  const result = createPrescriptionRecipe([header, ephedraPatient('��Ȳ ���뷮(2.5g)', '', '�׽�Ʈó�泪')], ephedraRows, 'chart:901');
  assert.deepEqual(result.herbs, [{ name: '���糪', dailyGrams: 1 }, { name: '��Ȳ ���뷮', dailyGrams: 5 }]);
  assert.throws(() => createPrescriptionRecipe([header, ephedraPatient('', '��Ȳ(5g)', '�׽�Ʈó�泪')], ephedraRows, 'chart:901'), /���� ó�濡 �����ϴ�/);
});

test('duplicate ephedra alias directives never merge or apply last-wins across �� and ��', () => {
  for (const [addition, removal] of [
    ['��Ȳ(5g), ��Ȳ ���뷮(2.5g)', ''],
    ['', '��Ȳ(5g), ��Ȳ ���뷮(2.5g)'],
    ['��Ȳ(5g)', '��Ȳ ���뷮(2.5g)'],
    ['��Ȳ(5g)', '��Ȳ'],
    ['��Ȳ(5g), ��Ȳ +2g', ''],
    ['��Ȳ +2g, ��Ȳ ���뷮(2.5g)', ''],
    ['', '��Ȳ 1/2, ��Ȳ ���뷮(2.5g)'],
  ]) {
    assert.throws(() => createPrescriptionRecipe([header, ephedraPatient(addition, removal)], ephedraRows, 'chart:901'), /��Ȳ ����.*�ߺ�/);
  }
  const duplicateCatalog = [...ephedraRows, [1, '�׽�Ʈó�氡', '��Ȳ ���뷮', 2]];
  assert.throws(() => createPrescriptionRecipe([header, ephedraPatient('��Ȳ(5g)')], duplicateCatalog, 'chart:901'), /�ߺ� ���/);
});

test('malformed, nonpositive or unitless ephedra pack targets block with named errors', () => {
  for (const input of ['��Ȳ(-5g)', '��Ȳ(0g)', '��Ȳ(5)', '��Ȳ(5mg)', '��Ȳ(2.5.5g)', '��Ȳ(g)', '��Ȳ(+5g)', '��Ȳ(5g) �߰�', '��Ȳ ���뷮(0g)']) {
    for (const column of ['��', '��']) {
      const patientRow = ephedraPatient(column === '��' ? input : '', column === '��' ? input : '');
      assert.throws(() => createPrescriptionRecipe([header, patientRow], ephedraRows, 'chart:901'), (error: unknown) => error instanceof RecipeError && error.status === 422 && /��Ȳ/.test(error.message));
    }
  }
});

test('undosed general herbs in a mixed entry still block and name the offending herb', () => {
  for (const input of ['�Ĺ�, �ҿ�, ��Ȳ(5g)', '��Ȳ(5g), �Ĺ�', '�Ĺ� 2g, �ҿ�, ��Ȳ ���뷮(2.5g)']) {
    const expectedHerb = input.startsWith('�Ĺ� 2g') ? '�ҿ�' : '�Ĺ�';
    assert.throws(() => createPrescriptionRecipe([header, ephedraPatient(input)], ephedraRows, 'chart:901'), (error: unknown) => error instanceof RecipeError && error.message.includes(expectedHerb) && /�뷮�� ���ų�/.test(error.message));
  }
  assert.throws(() => createPrescriptionRecipe([header, ephedraPatient('�Ĺ�(2g), ��Ȳ(5g)')], ephedraRows, 'chart:901'), /�Ĺ�/);
});

test('plain additions remain daily and mixed warnings distinguish daily amounts from pack targets', () => {
  const result = createPrescriptionRecipe([header, ephedraPatient('�Ĺ� 2g, �ҿ� 1g, ��Ȳ(5g)')], ephedraRows, 'chart:901');
  assert.equal(result.herbs.find(herb => herb.name === '�Ĺ�')?.dailyGrams, 2);
  assert.equal(result.herbs.find(herb => herb.name === '�ҿ�')?.dailyGrams, 1);
  assert.equal(result.herbs.find(herb => herb.name === '��Ȳ')?.dailyGrams, 10);
  assert.deepEqual(result.warnings, ['��Ȳ: 5g/�� �� 2�� = 10g/���� ���������� �����߽��ϴ�.', '�Ϲ� ��: ǥ��� g��ŭ 1�� �뷮�� �߰��߽��ϴ�.']);
  const plainNew = createPrescriptionRecipe([header, ephedraPatient('��Ȳ 5g', '', '�׽�Ʈó�泪')], ephedraRows, 'chart:901');
  assert.equal(plainNew.herbs.find(herb => herb.name === '��Ȳ')?.dailyGrams, 5);
  const plainExtra = createPrescriptionRecipe([header, ephedraPatient('��Ȳ +2g')], ephedraRows, 'chart:901');
  assert.equal(plainExtra.herbs.find(herb => herb.name === '��Ȳ')?.dailyGrams, 5);
  assert.throws(() => createPrescriptionRecipe([header, ephedraPatient('��Ȳ 5g')], ephedraRows, 'chart:901'), /�߰������� ����������/);
});

test('bare ephedra removal and N/D retention preserve existing behavior with the high-dose alias', () => {
  const removed = createPrescriptionRecipe([header, ephedraPatient('', '��Ȳ ���뷮')], ephedraRows, 'chart:901');
  assert.deepEqual(removed.herbs, [{ name: '���簡', dailyGrams: 2 }]);
  const retained = createPrescriptionRecipe([header, ephedraPatient('', '��Ȳ ���뷮 1/2')], ephedraRows, 'chart:901');
  assert.equal(retained.herbs.find(herb => herb.name === '��Ȳ')?.dailyGrams, 1.5);
});

test('ordinary daily ephedra addition then fraction or full removal retains previous cross-column behavior', () => {
  const retained = createPrescriptionRecipe([header, ephedraPatient('��Ȳ +2g', '��Ȳ 1/2')], ephedraRows, 'chart:901');
  assert.deepEqual(retained.herbs, [{ name: '���簡', dailyGrams: 2 }, { name: '��Ȳ', dailyGrams: 2.5 }]);
  const removed = createPrescriptionRecipe([header, ephedraPatient('��Ȳ +2g', '��Ȳ')], ephedraRows, 'chart:901');
  assert.deepEqual(removed.herbs, [{ name: '���簡', dailyGrams: 2 }]);
  for (const [addition, removal] of [['��Ȳ +2g, ��Ȳ ���뷮 +1g', ''], ['', '��Ȳ 1/2, ��Ȳ ���뷮 1/2']]) {
    assert.throws(() => createPrescriptionRecipe([header, ephedraPatient(addition, removal)], ephedraRows, 'chart:901'), /�ߺ�/);
  }
});

test('nested combined modifiers match separate columns and display only once', () => {
  const patientRow = ephedraPatient('��Ȳ(5g)', '���簡');
  patientRow[18] = '�׽�Ʈó�氡 (��: ��Ȳ(5g), ��: ���簡)';
  const result = createPrescriptionRecipe([header, patientRow], ephedraRows, 'chart:901');
  assert.deepEqual(result.herbs, [{ name: '��Ȳ', dailyGrams: 10 }]);
  assert.equal(result.patient.prescription, patientRow[18]);
  patientRow[18] = '�׽�Ʈó�氡 ������ ��Ȳ��5G���� ������ ���簡��';
  assert.deepEqual(createPrescriptionRecipe([header, patientRow], ephedraRows, 'chart:901').herbs, result.herbs);
  patientRow[13] = '';
  assert.deepEqual(createPrescriptionRecipe([header, patientRow], ephedraRows, 'chart:901').patient.formulas, ['�׽�Ʈó�氡']);
});

test('nested combined mismatches, unbalanced groups and unsupported instructions remain blocked', () => {
  const patientRow = ephedraPatient('��Ȳ(5g)');
  for (const combined of [
    '�׽�Ʈó�氡 (��: ��Ȳ(2.5g))',
    '�׽�Ʈó�氡 (��: ��Ȳ(5g)) (��: ��Ȳ(5g))',
    '�׽�Ʈó�氡 (��: ��Ȳ(5g)) �߰� ����',
    '�׽�Ʈó�氡 (��: ��Ȳ(5g)',
    '�׽�Ʈó�氡 (��: ��Ȳ(5g)))',
    '�׽�Ʈó�氡 (����) (��: ��Ȳ(5g))',
  ]) {
    patientRow[18] = combined;
    assert.throws(() => createPrescriptionRecipe([header, patientRow], ephedraRows, 'chart:901'), /ó�� ����/);
  }
});

test('a fourth formula in �� uses the same maximum daily amounts as the three formula columns', () => {
  const catalog: SheetRows = [...herbRows,
    [3, '�׽�Ʈó���', '�����', 3],
    [3, '�׽�Ʈó���', '���簡', 1],
    [4, '�׽�Ʈó���', '���簡', 7],
    [4, '�׽�Ʈó���', '���糪', 0.1],
    [4, '�׽�Ʈó���', '���縶', 2.5],
  ];
  const patientRow = row('101', '�׽�Ʈȯ��', '2026-11-06', '��');
  patientRow[14] = '�׽�Ʈó�泪';
  patientRow[15] = '�׽�Ʈó���';
  patientRow[16] = '�׽�Ʈó���';
  const result = createPrescriptionRecipe([header, patientRow], catalog, 'chart:101');
  assert.deepEqual(result.herbs, [
    { name: '���簡', dailyGrams: 7 }, { name: '���糪', dailyGrams: 0.29 },
    { name: '�����', dailyGrams: 1.5 }, { name: '�����', dailyGrams: 3 },
    { name: '���縶', dailyGrams: 2.5 },
  ]);
  assert.deepEqual(result.patient.formulas, ['�׽�Ʈó�氡', '�׽�Ʈó�泪', '�׽�Ʈó���']);
  assert.equal(result.patient.additions, '�׽�Ʈó���');
  assert.equal(result.herbs.find(herb => herb.name === '���簡')!.dailyGrams * 15, 105);
});

test('multiple and repeated formulas in �� merge once with the base prescription', () => {
  const catalog: SheetRows = [...herbRows, [3, '�׽�Ʈó���', '�����', 3]];
  const expected = [
    { name: '���簡', dailyGrams: 4 }, { name: '���糪', dailyGrams: 0.29 },
    { name: '�����', dailyGrams: 1.5 }, { name: '�����', dailyGrams: 3 },
  ];
  for (const additions of [
    '�׽�Ʈó�泪, �׽�Ʈó���, �׽�Ʈó�氡, �׽�Ʈó�泪',
    '�׽�Ʈó�泪; �׽�Ʈó���\n�׽�Ʈó�氡',
    '�׽�Ʈó�泪 + �׽�Ʈó��� + �׽�Ʈó�氡',
    ' �׽�Ʈ ó�� �� �� �׽�Ʈó��� �� �׽�Ʈó�氡 ',
  ]) {
    const patientRow = row('101', '�׽�Ʈȯ��', '2026-11-06', '��');
    patientRow[16] = additions;
    assert.deepEqual(createPrescriptionRecipe([header, patientRow], catalog, 'chart:101').herbs, expected, additions);
  }
});

test('all added formulas merge before ordinary additions and removals regardless of entry order', () => {
  for (const additions of [
    '���簡 +1g, �׽�Ʈó�泪, ����� +0.5g',
    '�׽�Ʈó�泪, ����� +0.5g, ���簡 +1g',
    '����� 0.5g �߰�, ���簡 1g �߰�, �׽�Ʈó�泪',
  ]) {
    const patientRow = row('101', '�׽�Ʈȯ��', '2026-11-06', '��');
    patientRow[16] = additions;
    patientRow[17] = '���糪, ���簡 1/2';
    assert.deepEqual(createPrescriptionRecipe([header, patientRow], herbRows, 'chart:101').herbs, [
      { name: '���簡', dailyGrams: 2.5 }, { name: '�����', dailyGrams: 2 },
    ], additions);
  }
  const ambiguous = row('101', '�׽�Ʈȯ��', '2026-11-06', '��');
  ambiguous[16] = '����� 0.5g, �׽�Ʈó�泪';
  assert.throws(() => createPrescriptionRecipe([header, ambiguous], herbRows, 'chart:101'), /�߰������� ����������/);
});

test('formula-only �� works without base formula columns, while herb-only or empty records still fail', () => {
  const patientRow = row('101', '�׽�Ʈȯ��', '2026-11-06', '��', '');
  patientRow[16] = '�׽�Ʈó�泪';
  const result = createPrescriptionRecipe([header, patientRow], herbRows, 'chart:101');
  assert.deepEqual(result.herbs, [{ name: '���簡', dailyGrams: 4 }, { name: '�����', dailyGrams: 1.5 }]);
  assert.deepEqual(result.patient.formulas, []);
  for (const additions of ['', '���簡 2g']) {
    patientRow[16] = additions;
    assert.throws(() => createPrescriptionRecipe([header, patientRow], herbRows, 'chart:101'), /ó��/);
  }
});

test('added formulas retain catalog quantity and duplicate-row validation', () => {
  const patientRow = row('101', '�׽�Ʈȯ��', '2026-11-06', '��');
  patientRow[16] = '�׽�Ʈó�泪';
  assert.throws(() => createPrescriptionRecipe([header, patientRow], [
    ...herbRows, [2, '�׽�Ʈó�泪', '���簡', 1],
  ], 'chart:101'), /�ߺ� ���/);
  for (const amount of ['', '�� 2', 0, -1]) {
    const catalog = herbRows.map(source => source[1] === '�׽�Ʈó�泪' && source[2] === '�����'
      ? [source[0], source[1], source[2], amount] : source);
    assert.throws(() => createPrescriptionRecipe([header, patientRow], catalog, 'chart:101'), /�Է�/);
  }
  assert.throws(() => createPrescriptionRecipe([header, patientRow], [
    ...herbRows, [2, '�׽�Ʈó�泪', '', 2],
  ], 'chart:101'), /������� ���/);
});

test('unknown added formulas, partial plus groups and undosed herbs never yield a partial recipe', () => {
  const patientRow = row('101', '�׽�Ʈȯ��', '2026-11-06', '��');
  for (const additions of [
    '����ó��', '�׽�Ʈó�泪, ����ó��', '�׽�Ʈó�泪 + ����ó��',
    '�׽�Ʈó�泪 1/2', '�׽�Ʈó�泪, �����',
  ]) {
    patientRow[16] = additions;
    assert.throws(() => createPrescriptionRecipe([header, patientRow], herbRows, 'chart:101'), RecipeError, additions);
  }
});

test('matching added-formula combination notes calculate once and mismatched notes still fail', () => {
  const patientRow = row('101', '�׽�Ʈȯ��', '2026-11-06', '��');
  patientRow[16] = '�׽�Ʈó�泪, ���簡 +1g';
  patientRow[17] = '���糪';
  patientRow[18] = '�׽�Ʈó�氡 (��: �׽�Ʈó�泪, ���簡 +1g, ��: ���糪)';
  const result = createPrescriptionRecipe([header, patientRow], herbRows, 'chart:101');
  assert.deepEqual(result.herbs, [{ name: '���簡', dailyGrams: 5 }, { name: '�����', dailyGrams: 1.5 }]);
  assert.deepEqual(result.patient.formulas, ['�׽�Ʈó�氡']);
  assert.equal(result.patient.prescription, patientRow[18]);
  patientRow[18] = '�׽�Ʈó�氡 (��: �׽�Ʈó�氡, ���簡 +1g, ��: ���糪)';
  assert.throws(() => createPrescriptionRecipe([header, patientRow], herbRows, 'chart:101'), /ó�� ����/);
});

test('added formula ephedra merges before final pack targets and retains alias duplicate validation', () => {
  const catalog: SheetRows = [...ephedraRows, [5, '��Ȳ�߰�ó��', '��Ȳ ���뷮', 16]];
  for (const additions of ['��Ȳ(5g), ��Ȳ�߰�ó��', '��Ȳ�߰�ó��, ��Ȳ(5g)']) {
    const result = createPrescriptionRecipe([header, ephedraPatient(additions)], catalog, 'chart:901');
    assert.deepEqual(result.herbs.filter(herb => herb.name.startsWith('��Ȳ')), [{ name: '��Ȳ', dailyGrams: 10 }]);
  }
  const removedTarget = createPrescriptionRecipe([
    header, ephedraPatient('��Ȳ�߰�ó��', '��Ȳ ���뷮(2.5g)', '�׽�Ʈó�泪'),
  ], catalog, 'chart:901');
  assert.deepEqual(removedTarget.herbs.filter(herb => herb.name.startsWith('��Ȳ')), [{ name: '��Ȳ ���뷮', dailyGrams: 5 }]);
  assert.throws(() => createPrescriptionRecipe([
    header, ephedraPatient('��Ȳ�߰�ó��'),
  ], [...catalog, [5, '��Ȳ�߰�ó��', '��Ȳ', 2]], 'chart:901'), /�ߺ� ���/);
});


