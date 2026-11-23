import test from 'node:test';
import assert from 'node:assert/strict';
import { guideUseHistory, recommendFromGuide as recommendWithHistory } from '../guideSuggestions.ts';
import type { GuideEntry } from '../guideSuggestions.ts';
import type { SheetRows } from '../prescriptionRecipe.ts';
import type { generateFollowUpResponse } from '../followUpEngine.ts';
import type { BookCorpus } from '../bookGuide.ts';
import { selectBookPages } from '../bookGuide.ts';

const entries: GuideEntry[] = ['������','����','����','����','����','�����չ�'].map((name, i) =>
  ({name, number: String(i + 1), indication: '���� ���� ' + name + '�� �뵵', url: 'https://example.invalid/' + i, title: name + ' �ڷ�'}));
entries[1].aliases = ['��ó��'];
entries[5].combinationParts = ['������','����'];
const header = ['����', '����', 'ó��', 'ó��2', '��', 'ó�� ����', 'ȿ��', 'ȿ��(�ڼ���)'];
const catalog = [['ó���', '�����'], ['�깫��������(TJ-1)', '����'], ['����Ư����', '����']];
const row = (rx: string, grade = '����', addition = '', combined = '') =>
  ['���������', '�ٸ� ����', rx, '', addition, combined, grade, '�������ҿ� ����ó'];
const option = (ids: number[]) => ({ids, reason: '�˻� ����� �½��ϴ�.', indications: '���� ������ Ȯ���ϼ���.', combinationRationale: ids.length === 2 ? '���� �ٸ� ���� ���� �����Դϴ�.' : ''});
const recommendFromGuide = (rows: SheetRows, catalog: SheetRows, targets: string[], entries: GuideEntry[],
  model: 'gpt-6.2-astra' | 'gemini-4-neon', generate: typeof generateFollowUpResponse) =>
  recommendWithHistory(guideUseHistory(rows, catalog, entries), targets, entries, model, generate);
const generateMock = (options: unknown[], check?: (prompt:string) => void): typeof generateFollowUpResponse =>
  async (prompt, engine, config) => {
    assert.equal(config.exactSearchModel, engine === 'gpt-astra' ? 'gpt-6.2-astra' : 'gemini-4-neon');
    assert.ok(config.responseSchema);
    check?.(String(prompt));
    return {text: JSON.stringify({options}), engine: 'gemini', model: String(config.exactSearchModel)};
  };

test('dispensed records across all symptoms count, including unclear outcomes, named additions, and fixed combinations', () => {
  const rows = [header, row('�깫��������(TJ-1)', '����', '��ó�� + ����'),
    row('', '����', '', '���� (��: ����, ��: ����)'), row('����', ''), row('����Ư����'), row('�Ҹ�'), row('������+�˼����¹�')];
  const history = guideUseHistory(rows, catalog, entries);
  assert.deepEqual([...history.used].sort(), [1, 2, 3, 4, 6]);
  assert.ok(history.together.has('1,2') && history.together.has('3,4'));
  assert.ok(!history.together.has('1,3'));
  assert.equal(history.missingFormulaRows, 1);
  assert.equal(history.partialRows, 1);
  const fixed = guideUseHistory([header, row('�����չ�')], catalog, entries);
  assert.deepEqual([...fixed.used].sort(), [1,2,6]);
  const decorated = guideUseHistory([header, row('�깫��������(TJ-1)')], catalog, entries);
  assert.deepEqual([...decorated.used], [1]);
  const customPart: GuideEntry[] = [...entries, {...entries[0], number:'7', name:'�����չ�', combinationParts:['����','��Ʈ�����']}];
  assert.ok(guideUseHistory([header,row('���� + ��Ʈ�����')], catalog, customPart).used.has(7));
  assert.ok(guideUseHistory([header,row('�����չ�')], catalog, customPart).used.has(4));
});

test('returns independently ranked source-anchored singles/new combinations even with no evaluated target-specific records', async () => {
  const rows = [header, row('����','����'), row('��ó��','����'), row('������','')];
  for (const model of ['gpt-6.2-astra', 'gemini-4-neon'] as const) {
    const result = await recommendFromGuide(rows, catalog, ['�Ƿ�'], entries, model,
      generateMock([option([4]),option([4,2]),option([1])], prompt => {
        assert.doesNotMatch(prompt, /���������|�ٸ� ����|��������|����ó/);
        assert.match(prompt, /"targets":\["�Ƿ�"\]/);
      }));
    assert.equal(result.status, 'ok');
    assert.deepEqual(result.recommendations.map(r => [r.rank,r.formula]), [[1,'���� + ����'], [2,'������']]);
    assert.equal(result.recommendations[0].references.length, 2);
    assert.deepEqual(result.recommendations[0].references[0], {title: entries[3].title, excerpt: entries[3].indication, url: entries[3].url});
    assert.equal(result.recommendations[0].conditionSummary, [entries[3].indication, entries[1].indication].join(' / '));
    assert.match(result.shortlistNote!, /������ 2��/);
    assert.match(result.recommendations[0].useHistory, /���� ��� ��� ����/);
    assert.equal(result.recommendations[1].combinationRationale, '');
  }
});

test('collapsed conditions quote the selected product, fall back on unsupported model text and preserve the pairing', async () => {
  const products = entries.map((entry, i) => ({...entry, indication: '�ٸ� �뵵�� �ִ�. ' + entry.name + '�� �Ƿ� ���� ���� ' + i + '��.'}));
  const result = await recommendFromGuide([header], catalog, ['�Ƿ�'], products, 'gpt-6.2-astra', generateMock([
    {...option([1, 2]), conditionPhrases: ['�������� �Ƿ� ���� ����', '�ڷῡ ���� ����']},
    {...option([3]), conditionPhrases: ['������ �Ƿ� ���� ����']},
  ]));
  assert.deepEqual(result.recommendations.map(item => item.conditionSummary), [
    '�������� �Ƿ� ���� ���� / ������ �Ƿ� ���� ���� 1��.', '������ �Ƿ� ���� ���� 2��.',
  ]);
  assert.match(result.shortlistNote!, /2��/);
});

test('shortening the guide preview cannot turn a negated condition into a positive cue', async () => {
  const products = [{...entries[0], indication: '�ٸ� �뵵. ü���� �߰��̰� ���ϰ� ������� ���� ����� ����.'}];
  const result = await recommendFromGuide([header], catalog, ['�Ƿ�'], products, 'gemini-4-neon',
    generateMock([{...option([1]), conditionPhrases: ['���ϰ� ���']}]));
  assert.equal(result.recommendations[0].conditionSummary, 'ü���� �߰��̰� ���ϰ� ������� ���� ����� ����.');
});

test('rejects previously co-used pairs even from larger groups and repeated fixed-product alternatives', async () => {
  const rows = [header, row('���� + ���� + ����')];
  const result = await recommendFromGuide(rows, catalog, ['�Ƿ�'], entries, 'gemini-4-neon',
    generateMock([option([3,5]),option([6]),option([1,2])]));
  assert.deepEqual(result.recommendations.map(r => r.formula), ['�����չ�']);
});

test('does not invent candidates for unrecognized history, empty sources, provider failure or invented reference IDs', async () => {
  const failed = async () => { throw Error('unavailable'); };
  const model = 'gpt-6.2-astra';
  for (const response of [
    await recommendFromGuide([header,row('???')], catalog, ['�Ƿ�'], entries, model, failed),
    await recommendFromGuide([header], catalog, ['�Ƿ�'], [], model, failed),
    await recommendFromGuide([header], catalog, ['�Ƿ�'], entries, model, failed),
    await recommendFromGuide([header], catalog, ['�Ƿ�'], entries, model, generateMock([option([9999])])),
  ]) {
    assert.equal(response.status, 'unavailable');
    assert.deepEqual(response.recommendations, []);
  }
  assert.equal((await recommendFromGuide([header], catalog, ['�Ƿ�'], entries, model, generateMock([]))).status, 'no_matches');
});

const books: BookCorpus = {pages:[
  {id:'p11', book:'���� ����', section:'����', page:11, topics:'�۾� �� ���� �Ұ�', text:'������ �۾� ������ Ư�� ���� Ȯ���� �����Ѵ�.'},
  {id:'p23', book:'���� ����', section:'�ؼ�', page:23, topics:'���� ó�� �� �ؼ�', text:'Ư�� ���� �Բ� Ȯ�ε� �� �������� �����Ѵ�.'},
  {id:'p30', book:'���� ����', section:'ǥ', page:30, topics:'�ٸ� ǥ���� ���� �з�', text:'�۾� ������ �����չ��� �����Ѵ�.'},
]};
const bookOption = {...option([1]), conditionPhrases:[], conditionSummary:'�۾� �� ��Ÿ���� Ư�� �� Ȯ��',
  evidenceKind:'book_pattern', citations:[
    {pageId:'p11', quote:'�۾� ������ Ư�� ���� Ȯ���� �����Ѵ�.'},
    {pageId:'p23', quote:'Ư�� ���� �Բ� Ȯ�ε� �� �������� �����Ѵ�.'},
  ]};
const bookMock = (options:unknown[], model:'gpt-6.2-astra'|'gemini-4-neon'): typeof generateFollowUpResponse =>
  async (prompt,engine,config) => {
    assert.equal(config.exactSearchModel, model);
    assert.equal(engine, model === 'gpt-6.2-astra' ? 'gpt-astra' : 'gemini');
    assert.doesNotMatch(String(prompt), /���������|��������/);
    if (String(prompt).includes('"index":')) {
      assert.match(String(prompt), /�۾� �� ���� �Ұ�/);
      assert.doesNotMatch(String(prompt), /Ư�� ���� �Բ� Ȯ�ε� �� ������/);
      return {text:JSON.stringify({pageIds:['p11'],searchTerms:['Ư�� ��','�����չ�']}), engine, model};
    }
    assert.match(String(prompt), /Ư�� ���� �Բ� Ȯ�ε� �� ������/);
    return {text:JSON.stringify({options}),engine,model};
  };

test('selected provider uses page topics to interpret paraphrases and returns verified conditional links from two passages', async () => {
  const history = guideUseHistory([header,row('����')],catalog,entries);
  for (const model of ['gemini-4-neon','gpt-6.2-astra'] as const) {
    const result = await recommendWithHistory(history,['�Ϸ� ���� ���ϸ� �̻��ؿ�'],entries,model,bookMock([bookOption],model),books);
    assert.equal(result.status,'ok');
    const candidate = result.recommendations[0];
    assert.equal(candidate.evidenceKind,'book_pattern');
    assert.equal(candidate.conditionSummary,bookOption.conditionSummary);
    assert.deepEqual(candidate.bookReferences?.map(item => [item.book,item.page]),[['���� ����',11],['���� ����',23]]);
    assert.equal(candidate.references[0].title,entries[0].title);
  }
});

test('a book citation must be retrievable verbatim and identify each formula, not merely one containing a similar name', async () => {
  const extended = [...entries, {...entries[0],number:'7',name:'�������չ�'}];
  const augmented = {pages:[...books.pages,{id:'p24',book:'���� ����',section:'�ؼ�',page:24,text:'Ư�� ���� ������ �������չ��� �����Ѵ�.'}]};
  const invalid = [
    {...bookOption,citations:[{pageId:'p23',quote:'�������� �ݵ�� ����Ѵ�.'}]},
    {...bookOption,citations:[bookOption.citations[1]]},
    {...bookOption,evidenceKind:'book_direct',citations:[{pageId:'p24',quote:'�������չ��� �����Ѵ�.'}]},
    {...bookOption,ids:[1,2]},
  ];
  for (const candidate of invalid) {
    const result = await recommendWithHistory(guideUseHistory([header],catalog,extended),['�۾� ����'],extended,'gemini-4-neon',
      bookMock([candidate],'gemini-4-neon'),augmented);
    assert.equal(result.status,'unavailable');
    assert.deepEqual(result.recommendations,[]);
  }
});

test('grounded but already-used book candidate is distinguished from lack of supporting passages', async () => {
  const history = guideUseHistory([header,row('������')],catalog,entries);
  const ask = (options: unknown[]) => recommendWithHistory(history,['�۾� ����'],entries,'gemini-4-neon',
    bookMock(options,'gemini-4-neon'),books);
  assert.match((await ask([bookOption])).message,/��� �̷°� ����/);
  assert.match((await ask([])).message,/�ٰŸ� ã�� ��/);
});

test('bounded semantic lookup can reach a chapter outside its first pass and includes the continuation', async () => {
  const pages = Array.from({length:476}, (_, index) => ({
    id:'P' + index, page:index + 1, book:'���� ����', section:'��ȯ��', topics:'��Ÿ �׸�',
    text:'�پ��� �Ϲ����� �׸�� Ư��. �ٸ� �����̴�.',
  }));
  pages[439].text = '��ȯ��\n���� ǥ��\n�ڷ� ������ ������ ����.';
  const generate: typeof generateFollowUpResponse = async (prompt,engine) => {
    const {index} = JSON.parse(String(prompt).split('\n').at(-1)!);
    assert.ok(index.length <= 30);
    assert.ok(index.every((row: string[]) => row[0] !== 'P439'));
    return {text:JSON.stringify({pageIds:[],searchTerms:['���� ǥ��']}),engine:String(engine),model:'gemini-4-neon'};
  };
  const selected = await selectBookPages({pages},['���� Ǯ� �ϻ����� ����'],'gemini-4-neon',generate);
  assert.equal(selected[0].id,'P439');
  assert.ok(selected.some(page => page.id === 'P440'));
  assert.ok(selected.length <= 18);
});

