import test from 'node:test';
import assert from 'node:assert/strict';
import {clinicalEvidence, componentEvidence} from '../prescriptionSearch.ts';
import {generateFollowUpResponse} from '../followUpEngine.ts';
import {recommendPrescriptions} from '../prescriptionRecommendations.ts';

const catalog=[['ó���'],['��ó��'],['��ó��']];
const headers=['����','����','ó��','ó��2','ȿ��','ȿ��(�ڼ���)'];
const sample=(v:string,w:string,formula='��ó��',second='')=>['�ռ��̸�','�Ƿ�, ����',formula,second,v,w];
const summarize=(...rows:string[][])=>clinicalEvidence([headers,...rows],catalog,'�Ƿ�');

function commonBaseFixture() {
  const formulas = ['�⺻��','������','�����','�����','����','�ݷ���','��������'];
  const directory = [['ó���'], ...formulas.map(name=>[name])];
  const record = (targets:string, first:string, second:string, grade:string, feedback='') =>
    ['�ռ��̸�',targets,first,second,grade,feedback];
  const rows = [
    headers,
    ...Array.from({length:5}, () => record('��ȭ�ҷ�, ����','�����','����','����','������ ������')),
    record('��ȭ�ҷ�, ����','�⺻��','������','����','��ȭ�ҷ��� ���� ������'),
    record('��ȭ�ҷ�','�⺻��','�����','����'),
    record('��ȭ�ҷ�, ����','�⺻��','�����','����','��ȭ�ҷ� ��ȭ��. �ռ��̸� 010-1234-5678'),
    record('��ȭ�ҷ�, ��ħ','�ݷ���','','����','��ħ�� �״��'),
    record('��ȭ�ҷ�','��������','','','��ȭ�ҷ� ȣ����'),
  ];
  return clinicalEvidence(rows,directory,'��ȭ�ҷ�');
}

function synthesisExample() {
  const clinic = commonBaseFixture();
  const components = componentEvidence(clinic);
  const componentId = (name:string) => {
    const id = 1 + components.findIndex(item=>item.formula===name);
    assert(id > 0);
    return id;
  };
  const groupId = (...names:string[]) => {
    const id = 1 + clinic.groups.findIndex(group=>
      group.components.length===names.length && names.every(name=>group.components.includes(name)));
    assert(id > 0);
    return id;
  };
  const baseWithPartner = groupId('�⺻��','������');
  const baseWithAlternative = groupId('�⺻��','�����');
  const choice = {
    baseId:componentId('�⺻��'),
    reason:'���� �ٸ� �� �չ濡 �ݺ��ư� ��ȭ�ҷ� ȣ�� ����� �ֽ��ϴ�.',
    limitation:'�ܵ� ��� ��ʰ� ���� �ٸ� ���տ����� ��ȭ�� ��ϵƽ��ϴ�.',
    guidance:'',
    groupIds:[baseWithPartner,baseWithAlternative],
    additions:[{
      componentIds:[componentId('������')],
      when:'������ �Բ� ȣ���ϴ� ���',
      why:'�� ������ �Բ� �ִ� �չ濡�� ��ȭ�ҷ� ȣ���� ��ϵ� �Բ� �� �ĺ��Դϴ�.',
      groupIds:[baseWithPartner],
    }],
  };
  return {clinic,choice,componentId,groupId};
}

test('both selected models can infer a recurring base over a more frequent exact regimen with auditable, conditional add-ons', async () => {
  const {clinic,choice} = synthesisExample();
  for (const model of ['gpt-6.2-astra','gemini-4-neon'] as const) {
    const result = await recommendPrescriptions(clinic,'��ȭ�ҷ�',model,async(prompt,engine,options)=>{
      assert.equal(options.exactSearchModel,model);
      assert.equal(engine,model==='gpt-6.2-astra' ? 'gpt-astra' : 'gemini');
      const input=String(prompt);
      assert.match(input,/�깫��/);
      assert.doesNotMatch(input,/�ռ��̸�|010-1234-5678|��������/);
      const dataLine=input.split('\n').find(line=>{
        try { const parsed=JSON.parse(line); return Array.isArray(parsed.groups) && Array.isArray(parsed.components); }
        catch { return false; }
      });
      assert(dataLine,'Model receives structured sheet evidence');
      const payload=JSON.parse(dataLine);
      assert.deepEqual(payload.targets,['��ȭ�ҷ�']);
      assert.equal(payload.groups.length,clinic.groups.length);
      assert.equal(payload.components.length,componentEvidence(clinic).length);
      const records=JSON.stringify(payload.groups);
      for (const term of ['�����','�⺻��','�����','�ݷ���','����','����','����','��ħ','��ȭ']) {
        assert(records.includes(term),'Missing model evidence: '+term);
      }
      return {text:JSON.stringify({recommendations:[choice]}),model,engine:String(engine)};
    });
    assert.equal(result.status,'synthesized');
    assert.equal(result.model,model);
    assert.equal(result.recommendations.length,1);
    const [base]=result.recommendations;
    assert.equal(base.base,'�⺻��');
    assert.equal(base.study.solo.total,0);
    assert.equal(base.study.regimenCount,2);
    assert.deepEqual(base.study.combined,{total:3,good:2,neutral:0,bad:1});
    assert.deepEqual(base.groupIds,choice.groupIds);
    assert.equal(base.limitation,choice.limitation);
    const [addition]=base.additions;
    assert.equal(addition.kind,'observed');
    assert.deepEqual(addition.formulas,['������']);
    assert.equal(addition.when,choice.additions[0].when);
    assert.equal(addition.why,choice.additions[0].why);
    assert(!('rankings' in result) && !('estimatedPercent' in base));
  }
});

test('combining two separately supported formulas is labeled a hypothesis; mixing is optional',async()=>{
  const {clinic,choice,componentId,groupId}=synthesisExample();
  const hypothetical={
    componentIds:[componentId('�����')],
    when:'�ٸ� ������ �Բ� �ִ� ���',
    why:'���� �ٸ� ������ ��ʸ� �������� ������ �� �ֽ��ϴ�.',
    groupIds:[groupId('�⺻��','������'),groupId('�����','����')],
  };
  for (const additions of [[hypothetical],[]]) {
    const result=await recommendPrescriptions(clinic,'��ȭ�ҷ�','gemini-4-neon',async()=>({
      text:JSON.stringify({recommendations:[{...choice,additions}]}),model:'gemini-4-neon',engine:'gemini',
    }));
    assert.equal(result.status,'synthesized');
    const partners=result.recommendations[0].additions;
    assert.equal(partners.length,additions.length);
    if (additions.length) assert.equal(partners[0].kind,'hypothesis');
  }
});

test('rank summaries use the chosen evidence basis and verified row counts; a short list explains the omission',async()=>{
  const {clinic,choice}=synthesisExample();
  const note='�ٸ� �ĺ����� ���� ���տ����� �ݺ��� �⺻ ó���� ���� ������ ��ƽ��ϴ�.';
  for (const [rankBasis,expected] of [
    ['recurrence','���� �ٸ� �չ� 2������ ���� ���'],
    ['targetFeedback','�󼼿� ��ȭ�ҷ� ȣ�� ���� 1��'],
    ['contrast','��ü �� ���� �� ���� 2/3��, ������ 5/6��'],
  ]) {
    const result=await recommendPrescriptions(clinic,'��ȭ�ҷ�','gpt-6.2-astra',async()=>({
      text:JSON.stringify({recommendations:[{...choice,rankBasis}],shortlistNote:note}),
      model:'gpt-6.2-astra',engine:'gpt-astra',
    }));
    assert.equal(result.recommendations[0].headline,expected);
    assert.equal(result.shortlistNote,note);
  }
  const limited=summarize(sample('����',''),sample('����',''));
  const result=await recommendPrescriptions(limited,'�Ƿ�','gemini-4-neon',async()=>({
    text:JSON.stringify({recommendations:[{...choice,baseId:1,groupIds:[1],rankBasis:'solo',additions:[]}],shortlistNote:''}),
    model:'gemini-4-neon',engine:'gemini',
  }));
  assert.equal(result.recommendations[0].headline,'������ �ܵ� 2�� �� 2�� ����');
  assert.equal(result.recommendations[0].study.targetImproved,0);
  assert.match(result.shortlistNote!,/���� �ٰ�.*1��/);
  const withBackground=summarize(sample('����',''),sample('����','','��ó��'),
    ['������','����','��ó��','','����',''],['������','����','��ó��','','����','']);
  const compared=await recommendPrescriptions(withBackground,'�Ƿ�','gpt-6.2-astra',async()=>({
    text:JSON.stringify({recommendations:[{...choice,baseId:1,groupIds:[1],rankBasis:'backgroundUse',additions:[]}],shortlistNote:''}),
    model:'gpt-6.2-astra',engine:'gpt-astra',
  }));
  assert.equal(compared.recommendations[0].headline,'��� �� �� �˻� ��ǥ 1/2��, �ٸ� ��ǥ 0/2��');
});

test('two members seen only in a three-formula regimen do not become an observed two-formula treatment',async()=>{
  const names=['��ó��','��ó��','��ó��'];
  const clinic=clinicalEvidence([headers,sample('����','�Ƿΰ� ȣ����',names.join(' + '))],
    [['ó���'],...names.map(name=>[name])],'�Ƿ�');
  const ids=componentEvidence(clinic).map(item=>item.formula);
  const proposed={
    baseId:ids.indexOf('��ó��')+1,
    reason:'�������� �򰡵� �չ濡 ���Եƽ��ϴ�.',
    limitation:'�� ó���� �Բ� ����� �� ó�游�� ȿ���� Ȯ�ε��� �ʾҽ��ϴ�.',
    guidance:'',
    groupIds:[1],
    additions:[{componentIds:[ids.indexOf('��ó��')+1],when:'���� ���� ����� Ȯ���� ��',
      why:'�� ó��� �Բ� ���� ��ʰ� �־� �����մϴ�.',groupIds:[1]}],
  };
  const result=await recommendPrescriptions(clinic,'�Ƿ�','gpt-6.2-astra',async()=>({
    text:JSON.stringify({recommendations:[proposed]}),model:'gpt-6.2-astra',engine:'gpt-astra',
  }));
  assert.equal(result.status,'synthesized');
  assert.equal(result.recommendations[0].study.solo.total,0);
  assert.equal(result.recommendations[0].additions[0].kind,'within-larger');
});

test('bad references, duplicate bases, unreadable answers and outages never become clinical recommendations',async()=>{
  const {clinic,choice,groupId,componentId}=synthesisExample();
  const badChoices=[
    '# �� ������',
    JSON.stringify({recommendations:[{...choice,baseId:99999}]}),
    JSON.stringify({recommendations:[{...choice,groupIds:[groupId('�ݷ���')]}]}),
    JSON.stringify({recommendations:[choice,choice]}),
    JSON.stringify({recommendations:[{...choice,additions:[{...choice.additions[0],componentIds:[componentId('�⺻��')]}]}]}),
  ];
  for (const response of [...badChoices,undefined]) {
    const result=await recommendPrescriptions(clinic,'��ȭ�ҷ�','gpt-6.2-astra',async()=>{
      if (response===undefined) throw Error('offline');
      return {text:response,model:'gpt-6.2-astra',engine:'gpt-astra'};
    });
    assert.equal(result.status,'model-unavailable');
    assert.deepEqual(result.recommendations,[]);
    assert(!('rankings' in result));
  }
});

test('no positive eligible record leaves evidence available without inventing an inference',async()=>{
  let calls=0;
  for (const clinic of [summarize(),summarize(sample('����','�Ƿ� ȣ����'),sample('����',''),sample('����',''),sample('',''))]) {
    const result=await recommendPrescriptions(clinic,'�Ƿ�','gemini-4-neon',async()=>{calls++;throw Error('unexpected');});
    assert.equal(result.status,'insufficient');
    assert.deepEqual(result.recommendations,[]);
  }
  assert.equal(calls,0);
});

test('explicit target improvement in neutral feedback can support a base while the neutral grade and adverse contrast remain intact',async()=>{
  const own=['������','��ȭ�ҷ�, ����','��ó��','','����','��ȭ�ҷ��� ���� ������'];
  const adverse=['������','��ȭ�ҷ�','��ó��','','����','��ȭ�ҷ� ��ȭ��'];
  const other=['������','��ȭ�ҷ�, ����','��ó��','','����','������ ���� ������'];
  const clinic=clinicalEvidence([headers,own,adverse,other],catalog,'��ȭ�ҷ�');
  const groupId=clinic.groups.findIndex(group=>group.formula==='��ó��')+1;
  const baseId=componentEvidence(clinic).findIndex(item=>item.formula==='��ó��')+1;
  const choice={baseId,reason:'���� �򰡿��� ��ȭ�ҷ��� �Ϻ� ȣ���� ����� �ֽ��ϴ�.',
    limitation:'���� ó�濡�� ��ȭ�� ��ϵ� �ֽ��ϴ�.',guidance:'',groupIds:[groupId],additions:[]};
  let calls=0;
  const reply=async()=>{
    calls++;
    return {text:JSON.stringify({recommendations:[choice]}),model:'gpt-6.2-astra',engine:'gpt-astra'};
  };
  const result=await recommendPrescriptions(clinic,'��ȭ�ҷ�','gpt-6.2-astra',reply);
  assert.equal(result.status,'synthesized');
  assert.equal(calls,1);
  const [recommended]=result.recommendations;
  assert.equal(recommended.base,'��ó��');
  assert.deepEqual(recommended.study.solo,{total:2,good:0,neutral:1,bad:1});
  for (const row of [other,['������','��ȭ�ҷ�','��ó��','','����','��ȭ�ҷ��� ���� ������']]) {
    const unsupported=clinicalEvidence([headers,row],catalog,'��ȭ�ҷ�');
    const noChoice=await recommendPrescriptions(unsupported,'��ȭ�ҷ�','gpt-6.2-astra',reply);
    assert.equal(noChoice.status,'insufficient');
    assert.deepEqual(noChoice.recommendations,[]);
  }
  assert.equal(calls,1);
  const unrelatedBaseId=componentEvidence(clinic).findIndex(item=>item.formula==='��ó��')+1;
  const unrelatedGroupId=clinic.groups.findIndex(group=>group.formula==='��ó��')+1;
  const badCitation=await recommendPrescriptions(clinic,'��ȭ�ҷ�','gemini-4-neon',async()=>({
    text:JSON.stringify({recommendations:[{...choice,baseId:unrelatedBaseId,groupIds:[unrelatedGroupId]}]}),
    model:'gemini-4-neon',engine:'gemini',
  }));
  assert.equal(badCitation.status,'model-unavailable');
  assert.deepEqual(badCitation.recommendations,[]);
});

test('����/���� and missing ratings never enter eligible evidence, even with strongly positive W',()=>{
 const data=summarize(sample('����','�Ƿ� ������ ȣ����','��ó��'),sample('����','������','��ó��'),
   sample('','���� ������'),sample('�˼�����','ȣ����'),sample('����','','��ó��','��ó��'),
   sample('����','���ڸ� ����'),sample('����','���'),sample('����','������','�̵��'));
 assert.deepEqual(data.excluded,{����:1,����:1,����̱��:1,��Ÿ:1});
 assert.equal(data.skipped,1);assert.equal(data.groups.length,2);
 const combo=data.groups.find(g=>g.formula==='��ó�� + ��ó��')!;
 assert.equal(combo.���,1);assert.equal(combo.�󼼹̱��,1);assert.equal(combo.details.length,0);
 const single=data.groups.find(g=>g.formula==='��ó��')!;
 assert.equal(single.���,2);assert.equal(single.���ؼ��Ұ�,1);
 assert.equal(single.details[0].��,'����');
});

test('undelivered prescriptions never contribute cases or feedback, even if detailed notes exist',()=>{
  const undelivered = [
    sample('', '�Ƿΰ� ������ ȣ����', '��ó��'),
    sample(' \t��', '�Ƿΰ� ��ȭ��', '��ó��'),
    sample('', '', '�̵��'),
    sample('', '').slice(0, 4), // Sheets omits trailing empty cells.
  ];
  const eligible = sample('����', '�Ƿδ� ���� ��������');
  const mixed = summarize(eligible, ...undelivered);
  assert.deepEqual(mixed.groups, summarize(eligible).groups);
  assert.deepEqual(mixed.excluded, {����:0, ����:0, ����̱��:4, ��Ÿ:0});
  assert.equal(mixed.skipped, 0);
  assert.deepEqual(summarize(...undelivered).groups, []);
});

test('resolves catalog formulas from legacy combined records and treatment additions without inventing a solo effect',()=>{
  const combinedHeaders=['����','����','ó�� ����','��','��','ȿ��','ȿ��(�ڼ���)'];
  const data=clinicalEvidence([combinedHeaders,
    ['������','�Ƿ�','��ó�� �� ��ó�� (��: ��ó��, ���� 3g)','','','����',''],
    ['������','�Ƿ�','��ó��','��ó��, ���� 3g','','����',''],
    ['������','�Ƿ�','��ó��','���� +2g','','����',''],
    ['������','�Ƿ�','�̵�� + ��ó��','','','����',''],
  ],catalog,'�Ƿ�');
  assert.equal(data.skipped,1);
  const combo = data.groups.find(group => group.formula === '��ó�� + ��ó��')!;
  assert.equal(combo.����,2);
  assert.equal(combo.���,2);
  assert.equal(data.groups.find(group => group.formula === '��ó��')!.����,0);
  assert.equal(combo.�������,2);
  assert.doesNotMatch(JSON.stringify(data),/����/);
});

test('separates partial target response, worsening of another symptom and missing or uncertain details',()=>{
 const data=summarize(sample('����','�ʹ� �Ƿδ� 50% ȣ�������� ������ �� ������. ���� �Ƿ� ���.'),
   sample('����','�Ƿΰ� ȣ������ �ʾҰ� ������ ��ȭ���� ����'),sample('����','�Ƿδ� ���� �������� ���ۿ��� ����'),
   sample('����','�Ƿο� ������ ���� ������. ���Ҵ����� �𸣰���'));
 const findings=data.groups[0].details;
 function has(grade:string,target:string,course:string,degree?:string,time?:string) {
   return findings.some(f=>f.��===grade && f.���===target && f.���===course && (!degree||f.����===degree) && (!time||f.����===time));
 }
 assert(has('����','�˻� ����','ȣ��','50%','�ʱ�'));
 assert(has('����','���ݡ���Ÿ: ����','��ȭ'));assert(has('����','�˻� ����','���',undefined,'�ֱ١�����'));
 assert(has('����','�˻� ����','ȣ�� ����'));assert(has('����','���ݡ���Ÿ: ����','��ȭ ����'));
 assert(has('����','���ݡ���Ÿ: ���ۿ�','�̻���� ���� ���'));
 assert(has('����','���� ���� ��ޡ��ͼ� �Ҹ�','ȣ��','�ѷ��ϰ�'));
 assert(has('����','��� �̱���','�Ǵ� ��Ȯ��'));assert(has('����','�˻� ����','ȣ��','�ϺΡ�����ϰ�'));
 assert(!has('����','�˻� ����','ȣ��'));
});

test('bounded clinical measurements have fixed units, no raw feedback or extra identifiers, no double counting per record',()=>{
 const data=summarize(sample('����','�ռ��̸� 010-1234-5678, example@private.test. ���� NRS 8��3��. ���� NRS 8��3��. �Ƿ� �Ϸ� 4ȸ���� 2ȸ.'),
   sample('����','���� NRS 8���� 3��'),sample('����','���� ���� ������'));
 const findings=data.groups[0].details;
 assert.equal(findings.find(f=>f.����==='���� 8����3��')?.�Ǽ�,2);
 assert.equal(findings.find(f=>f.����==='�Ϸ� �� 4ȸ��2ȸ')?.���,'�˻� ����');
 assert.equal(findings.find(f=>f.��==='����')?.���,'��� �̱���');
 assert.doesNotMatch(JSON.stringify(data),/�ռ��̸�|010-|private|example@/);
 assert.throws(()=>clinicalEvidence([headers,sample('����','')],catalog,'�ռ��̸�'));
});
test('preserves whole clinical clauses in order and V-grade linkage, suppressing unknown wording or names as whole clauses',()=>{
 const w='�Ƿδ� ȣ���� ���� �ƴ϶�� ��. ��ȫ���� ��� ����� 88���� 10���� ������. ������ ���� ���������� ���ۿ��� ����.';
 const data=summarize(sample('����',w),sample('����',w),sample('����',w),sample('����','�Ƿδ� ����Ǿ� ȣ����'),sample('����','�ռ��̸� �Ƿ� ȣ����'));
 const notes=data.groups[0].notes;
 assert.equal(notes.length,2);
 assert.deepEqual(notes[0],{��:'����',����:['�Ƿδ� ȣ���� ���� �ƴ϶�� ��','[�Ϻ� ���� �����]','������ ���� ����������','���ۿ��� ����'],�Ǽ�:2});
 assert.equal(notes[1].��,'����');assert.equal(notes[1].�Ǽ�,1);
 assert.doesNotMatch(JSON.stringify(data),/��ȫ��|�����|88����|�ռ��̸�|����Ǿ�/);
 assert(data.groups[0].details.some(f=>f.���==='�˻� ����' && f.���==='ȣ�� ����'));
});
test('requested models are used exclusively',async()=>{
 const calls:string[]=[];
 await generateFollowUpResponse('synthetic','gpt-astra',{env:{OPENAI_API_KEY:'test'},exactSearchModel:'gpt-6.2-astra',request:async(_,init)=>{
  calls.push(JSON.parse(String(init?.body)).model);
  return Response.json({status:'completed',output:[{type:'message',content:[{type:'output_text',text:'ok'}]}]});
 }});
 await assert.rejects(generateFollowUpResponse('synthetic','gemini',{env:{GEMINI_API_KEY:'test'},exactSearchModel:'gemini-4-neon',geminiGenerate:async m=>{calls.push(m);throw Error('unavailable');}}));
 assert.deepEqual(calls,['gpt-6.2-astra','gemini-4-neon']);
});

