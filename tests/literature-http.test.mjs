import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import test from 'node:test';
import express from 'express';
import { readPrivateBooks } from '../privateBookCorpus.ts';

test('book access follows each Google account and never reuses another account\'s text', async t => {
  const spreadsheetId = 'synthetic-book-sheet';
  const original = process.env.PRESCRIPTION_BOOK_SHEET_ID;
  process.env.PRESCRIPTION_BOOK_SHEET_ID = spreadsheetId;
  t.after(() => {
    if (original === undefined) delete process.env.PRESCRIPTION_BOOK_SHEET_ID;
    else process.env.PRESCRIPTION_BOOK_SHEET_ID = original;
  });
  const row = ['B1', '���󵵼�', '����', '2', '���� ����� �����Դϴ�.', '���� ����'];
  let reads = 0;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, 'https://sheets.googleapis.com/v4/spreadsheets/' + spreadsheetId + '/values/Books!A2:F');
    assert.equal(options.method ?? 'GET', 'GET');
    assert.equal(options.redirect, 'error');
    const token = new Headers(options.headers).get('authorization');
    reads++;
    if (token === 'Bearer denied') return Response.json({error: 'upstream-private'}, {status: 403});
    if (token === 'Bearer owner') return Response.json({values: [row]});
    return Response.json({values: [row, row]});
  });
  assert.deepEqual((await readPrivateBooks('owner')).corpus.pages, [{
    id: 'B1', book: '���󵵼�', section: '����', page: 2, text: row[4], topics: row[5],
  }]);
  for (const token of ['denied', 'invalid-data']) {
    const result = await readPrivateBooks(token);
    assert.equal(result.corpus, undefined);
    assert.match(result.notice, /�깫�� ���� ������/);
    assert.doesNotMatch(JSON.stringify(result), /upstream-private|���� �����/);
  }
  assert.equal(reads, 3);
});

test('authenticated search returns independent, source-linked rankings with the selected model', async t => {
  const realFetch = globalThis.fetch;
  const patient = '����ȯ��';
  const headers = ['����', '����', 'ó��', 'ȿ��', 'ȿ��(�ڼ���)'];
  const rows = [headers,
    [patient, '��ȭ�ҷ�', '������', '����', ''],
    [patient, '��ȭ�ҷ�', '��������', '����', ''],
    [patient, '�ܺκ��������', '������', '����', '�ܺκ�����ǵ��'],
    [patient, '�Ƿ�', '��������', '����', ''],
    [patient, '��ȭ�ҷ�', '���߻�', '', '������'],
  ];
  const catalog = [['ó���'], ['������'], ['��������'], ['���߻�']];
  const calls = [];
  let invalidGuide = false;
  let listener;
  t.mock.method(express.application, 'listen', function () {
    listener = createServer(this).listen(0, '127.0.0.1');
    return listener;
  });
  const activeEnv = { NODE_ENV: 'production', OPENAI_API_KEY: 'synthetic', GEMINI_API_KEY: 'synthetic',
    PRESCRIPTION_BOOK_SHEET_ID: 'synthetic-book-sheet' };
  const saved = Object.fromEntries(Object.keys(activeEnv).map(key => [key, process.env[key]]));
  Object.assign(process.env, activeEnv);
  t.after(async () => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    if (listener) await new Promise(resolve => listener.close(resolve));
  });
  t.mock.method(globalThis, 'fetch', async (resource, init = {}) => {
    const url = decodeURIComponent(String(resource instanceof Request ? resource.url : resource));
    if (url.includes('identitytoolkit.googleapis.com')) return Response.json({
      users: [{localId: 'synthetic-user', email: 'test@example.invalid', emailVerified: true}],
    });
    if (url.includes('firestore.googleapis.com')) return Response.json({ fields: {role: {stringValue: 'user'}} });
    if (url.includes('sheets.googleapis.com')) {
      assert.equal(new Headers(init.headers).get('Authorization'), 'Bearer synthetic-sheet-token');
      assert.equal(init.method || 'GET', 'GET');
      if (url.includes('/synthetic-book-sheet/values/Books!A2:F')) {
        return Response.json({error: 'upstream-private'}, {status: 403});
      }
      if (url.includes("'�Ѿ�ȯ��'!A1:W")) return Response.json({values: rows});
      assert.ok(url.includes("'����'!A1:D"));
      return Response.json({values: catalog});
    }
    const openai = url.includes('api.openai.com');
    assert.ok(openai || url.includes('gemini-4-neon'));
    const body = JSON.parse(init.body ?? await resource.text());
    const model = openai ? body.model : 'gemini-4-neon';
    if (openai) assert.equal(body.store, false);
    else assert.deepEqual(body.generationConfig.thinkingConfig, {thinkingLevel: 'MEDIUM'});
    const prompt = openai ? body.input : body.contents[0].parts[0].text;
    assert.doesNotMatch(prompt, /����ȯ��|synthetic-sheet-token|test@example|�ܺκ����/);
    const properties = (openai ? body.text.format.schema : body.generationConfig.responseJsonSchema).properties;
    let output;
    if (properties.options) {
      const evidence = JSON.parse(prompt.split('\n').find(line => line.startsWith('{"targets"')));
      const entry = name => evidence.entries.find(item => item.name === name);
      assert.equal(entry('��������').used, true);
      assert.equal(entry('���߻�').used, false);
      assert.ok(properties.options.items.required.includes('conditionPhrases'));
      calls.push([model, 'guide']);
      output = invalidGuide ? 'invalid' : JSON.stringify({options: [{
        ids: [entry('���߻�').id], reason: '�ڷῡ ����� ������� ��ġ', indications: '���� ����� Ȯ��',
        conditionPhrases: ['���� ������ ���ϸ鼭 ���롤����'], combinationRationale: '',
      }]});
    } else {
      assert.ok(properties.recommendations.items.required.includes('rankBasis'));
      calls.push([model, 'clinic']);
      output = JSON.stringify({shortlistNote: '���������� �򰡵� �ٸ� �ĺ��� �����ϴ�.', recommendations: [{
        baseId: 1, rankBasis: 'solo', reason: '��Ʈ �ܵ� ��� ���', guidance: '', groupIds: [1], limitation: '�� ��', additions: [],
      }]});
    }
    return Response.json(openai
      ? {model, status: 'completed', output: [{type: 'message', content: [{type: 'output_text', text: output}]}]}
      : {modelVersion: model, candidates: [{content: {role: 'model', parts: [{text: output}]}, finishReason: 'STOP'}]});
  });
  await import('../server.ts');
  if (!listener.listening) await once(listener, 'listening');
  const endpoint = 'http://127.0.0.1:' + listener.address().port + '/api/prescription-search';
  const search = (model, query, auth = true, view = 'component-synthesis-with-guide') => realFetch(endpoint, {
    method: 'POST', headers: {'Content-Type': 'application/json', ...(auth && {Authorization: 'Bearer synthetic-app-token-long-enough'})},
    body: JSON.stringify({model, query, accessToken: 'synthetic-sheet-token', view}),
  });
  assert.equal((await search('gpt-6.2-astra', '��ȭ�ҷ�', false)).status, 401);
  assert.equal((await search('unknown-model', '��ȭ�ҷ�')).status, 400);
  for (const model of ['gpt-6.2-astra', 'gemini-4-neon', 'gemini-4-argon']) {
    calls.length = 0;
    const response = await search(model, '��ȭ�ҷ�');
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const result = await response.json();
    const expectedModel = model === 'gemini-4-argon' ? 'gemini-4-neon' : model;
    assert.deepEqual(calls.sort(), [[expectedModel, 'clinic'], [expectedModel, 'guide']]);
    assert.equal(result.model, expectedModel);
    const [clinicOption] = result.recommendations;
    assert.equal(clinicOption.base, '������');
    assert.match(clinicOption.headline, /�ܵ�/);
    assert.equal(clinicOption.study.solo.good, 1);
    assert.equal(clinicOption.study.targetImproved, 0);
    assert.equal(clinicOption.study.absent.bad, 1);
    assert.equal(clinicOption.study.otherTargets.included.neutral, 1);
    assert.ok(result.shortlistNote);
    assert.equal(result.guideSuggestions.status, 'ok');
    assert.match(result.guideSuggestions.bookNotice, /�ӻ� ������ �� �� ����/);
    const [option] = result.guideSuggestions.recommendations;
    assert.equal(option.formula, '���߻�');
    assert.equal(option.rank, 1);
    assert.equal(option.conditionSummary, '���� ������ ���ϸ鼭 ���롤����');
    assert.match(option.references[0].url, /^https:\/\//);
    assert.ok(option.references[0].excerpt.length);
    assert.doesNotMatch(JSON.stringify(result), /����ȯ��|synthetic-sheet-token|�ܺκ����/);
  }
  const noClinic = await (await search('gpt-6.2-astra', '����')).json();
  assert.equal(noClinic.status, 'insufficient');
  assert.equal(noClinic.guideSuggestions.status, 'ok');
  invalidGuide = true;
  const partial = await (await search('gpt-6.2-astra', '��ȭ�ҷ�')).json();
  assert.equal(partial.status, 'synthesized');
  assert.equal(partial.guideSuggestions.status, 'unavailable');
  calls.length = 0;
  const legacy = await (await search('gpt-6.2-astra', '��ȭ�ҷ�', true, '')).json();
  assert.match(legacy.text, /������/);
  assert.deepEqual(legacy.rankings, []);
  assert.equal(legacy.guideSuggestions, undefined);
});

