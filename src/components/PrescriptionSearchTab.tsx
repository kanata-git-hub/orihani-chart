import React, {useEffect, useRef, useState} from 'react';
import {ChevronDown} from 'lucide-react';
import {useAuth} from '../contexts/AuthContext';
import {authFetch} from '../authFetch';
import type {clinicalEvidence} from '../../prescriptionSearch';
import type {PrescriptionRecommendation} from '../../prescriptionRecommendations';
import type {GuideSuggestions} from '../../guideSuggestions';

type Clinic = ReturnType<typeof clinicalEvidence>;
type Result = {
  recommendations: PrescriptionRecommendation[];
  status: 'synthesized' | 'insufficient' | 'model-unavailable';
  text: string;
  shortlistNote?: string;
  model?: string;
  clinic: Clinic;
  guideSuggestions?: GuideSuggestions;
};

const additionLabels = {
  observed: '���� ���� ��� ����',
  'within-larger': '�� ū �չ濡�� �Բ� ���',
  hypothesis: '�Բ� �� ��� ���� ����',
};

const guideEvidenceLabels = {
  book_direct: '���翡 ���� ����',
  book_pattern: '������ �ĺ�',
  monograph: '���� ������',
};

function EvidenceList({ids, clinic}: {ids: number[]; clinic: Clinic}) {
  return <ul className="list-disc space-y-1 pl-5">{ids.map(id => {
    const group = clinic.groups[id - 1];
    return group && <li key={id}>{group.formula} �� ���� {group.����} / ���� {group.����} / ���� {group.����}</li>;
  })}</ul>;
}

function RankSummary({rank, formula, hint}: {rank: number; formula: string; hint: string}) {
  return <summary className="grid min-h-11 cursor-pointer list-none grid-cols-[auto_minmax(0,1fr)_auto] items-baseline gap-x-2 gap-y-0.5 rounded-sm py-2 leading-tight focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary [&::-webkit-details-marker]:hidden">
    <span className="whitespace-nowrap text-sm font-medium">{rank}����</span>
    <strong className="min-w-0 text-base sm:text-lg">{formula}</strong>
    <ChevronDown size={17} aria-hidden="true" className="self-center group-open/rank:rotate-180"/>
    <span className="col-span-3 text-sm leading-snug text-primary/85">{hint}</span>
  </summary>;
}

function BaseRecommendation({candidate, clinic, position}: {candidate: PrescriptionRecommendation; clinic: Clinic; position: number}) {
  const {base, study, additions} = candidate;
  const fallbackSummary = `�ܵ� ${study.solo.total}�� �� �չ濡 ���� ${study.combined.total}��`;
  return <li>
    <details className="group/rank">
      <RankSummary rank={position + 1} formula={base} hint={candidate.headline || fallbackSummary}/>
      <div className="space-y-2.5 pb-3 text-base leading-normal">
        <p className="text-sm text-primary/85"><strong>��Ʈ ����</strong> �� {study.solo.total > 0 ? '�ܵ� '+study.solo.total+'��' : '�ܵ� ��� ��� ����'} �� �չ� {study.regimenCount - (study.solo.total > 0 ? 1 : 0)}�� {study.combined.total}��
          {study.included.bad > 0 && <span className="font-medium text-red-800"> �� ���� {study.included.bad}�� ����</span>}
        </p>
        {candidate.headline !== candidate.reason && <p><strong>���� �Ǵ�</strong> �� {candidate.reason}</p>}
        {additions.map(addition => <div key={addition.formulas.join('+')} className="space-y-1 border-l-2 border-primary/25 pl-2.5">
          <p className="font-bold">�չ� �ĺ� �� {addition.formulas.join(' + ')}</p>
          <p className="text-sm text-primary/85">{additionLabels[addition.kind]}</p>
          <p><strong>������ ��</strong> �� {addition.when}</p>
          <p><strong>������ ����ϴ� ����</strong> �� {addition.why}</p>
        </div>)}
        <details className="border-t border-primary/10">
          <summary className="min-h-11 cursor-pointer py-2.5 font-medium">��Ʈ �ٰſ� �ؼ� �Ѱ�</summary>
          <div className="space-y-2 pb-2">
            <table className="w-full text-right text-sm tabular-nums">
              <caption className="pb-1 text-left font-medium">�˻� ������ ��ϵ� ó���� ��ü ��</caption>
              <thead><tr><th scope="col" className="text-left">ó�� ����</th><th scope="col">����</th><th scope="col">����</th><th scope="col">����</th></tr></thead>
              <tbody>{([['�ܵ�',study.solo],['�չ濡 ����',study.combined],['�⺻ ó�� ������',study.absent]] as const).map(([label,count]) =>
                <tr key={label}><th scope="row" className="text-left font-normal">{label}</th><td>{count.good}</td><td>{count.neutral}</td><td>{count.bad}</td></tr>)}
              </tbody>
            </table>
            {typeof study.targetImproved === 'number' && typeof study.targetCaution === 'number' && <div>
              <p className="font-medium">�󼼿� ���õ� ��� �� {clinic.targets.length > 1 ? '�˻� ���� �� �ϳ� �̻�' : '�˻� ����'}</p>
              <p className="text-sm leading-normal">�� ó�� ���� {study.included.total}�� �� ȣ�� ��� {study.targetImproved}�� �� �Һ�����������ߡ���ȭ �� ��� {study.targetCaution}��.</p>
              {study.targetImproved > 0 && study.targetCaution > 0 && <p className="text-sm">�� ��Ͽ� �� ����� �Բ� ���� �� �ֽ��ϴ�.</p>}
            </div>}
            {study.otherTargets && <div>
              <p className="font-medium">�˻� ������ �������� ���� �ٸ� ���</p>
              <div className="text-sm leading-normal">{([['�� ó�� ����', study.otherTargets.included], ['�� ó�� ������', study.otherTargets.absent]] as const).map(([label, counts]) =>
                <p key={label}>{label} �� {counts.total ? `��ü �� ${counts.total}�� �� ���� ${counts.good}��` : '�� ��� ����'}</p>)}</div>
            </div>}
            {candidate.groupIds.length > 0 && <EvidenceList ids={candidate.groupIds} clinic={clinic}/>}
            {additions.map(addition => <div key={addition.formulas.join('+')}>
              <p className="font-medium">{addition.formulas.join(' + ')} �չ� ���信 ������ ���</p>
              {addition.groupIds.length > 0 && <EvidenceList ids={addition.groupIds} clinic={clinic}/>}
              <p>{addition.matchedComparisons.length ? '������ ó�� ������ ���� �� ���� '+addition.matchedComparisons.length+'��' : '�ٸ� ó�� ������ ���� �ΰ� �� �߰��и� ���� ����� �����ϴ�.'}</p>
            </div>)}
            {candidate.guidance && <p><strong>���� �깫�� ��ħ �ؼ�</strong> �� {candidate.guidance}</p>}
            {candidate.limitation && <p><strong>�ؼ� �Ѱ�</strong> �� {candidate.limitation}</p>}
          </div>
        </details>
      </div>
    </details>
  </li>;
}

function ClinicalRecords({clinic, model}: {clinic: Clinic; model?: string}) {
  return <details className="border-t border-primary/15 text-sm">
    <summary className="min-h-11 cursor-pointer py-3 font-medium">��ü ��Ʈ ��� �� ó�� {clinic.groups.length}��</summary>
    <div className="space-y-3 pb-2">
      {clinic.targets.length > 1 && <p>{clinic.targets.join(' �� ')} �� �ϳ� �̻��� ��ϵ� ����Դϴ�. �� ��ʴ� �� ���� ���ϴ�.</p>}
      {clinic.groups.map(group => <details key={group.formula} className="border-l-2 border-primary/25 pl-3">
        <summary className="min-h-11 cursor-pointer py-2">
          <strong>{group.formula}</strong> �� �� {group.���}��
        </summary>
        <div className="space-y-1.5 pb-2">
          <p>���� {group.����} �� ���� {group.����} �� ���� {group.����}</p>
          <p>�� �ۼ� {group.�󼼱��}�� �� ���ۼ� {group.�󼼹̱��}�� �� �ؼ� �Ұ� {group.���ؼ��Ұ�}��</p>
          <ul className="space-y-1.5">{group.contexts.map((context, i) => <li key={i} className="border-t border-primary/10 pt-1.5">
            <p><strong>{context.grade} {context.count}��</strong> �� ��ϵ� �˻� ���� {context.targets.join(', ')}</p>
            {context.coSymptoms.length > 0 && <p>���� ���� ���� �� {context.coSymptoms.join(', ')}</p>}
            {context.notes.length > 0 && <p>�� �ǵ�� �� {context.notes.join(' / ')}</p>}
            {context.feedback.map((finding,j) => <p key={j}>{[finding.���, finding.���, finding.����, finding.����].filter(Boolean).join(' �� ')}</p>)}
            {context.detailStatus !== '���� Ȯ��' && <p>�� {context.detailStatus}</p>}
            {context.modified && <p>���� ��� ����</p>}
          </li>)}</ul>
        </div>
      </details>)}
      <p>�� ���� �� ó�� ������(ȿ�� ��ĭ) {clinic.excluded.����̱��}�� �� ���� {clinic.excluded.����}�� �� ���� {clinic.excluded.����}�� �� ��Ÿ {clinic.excluded.��Ÿ}��</p>
      {clinic.skipped > 0 && <p>ó���� �ĺ��ϱ� ����� ��� {clinic.skipped}�� ����</p>}
      {model && <p>�ؼ� �� �� {model}</p>}
    </div>
  </details>;
}

function GuideResults({guide}: {guide?: GuideSuggestions}) {
  if (!guide || guide.status !== 'ok' || !guide.recommendations.length) {
    return <div className="space-y-1 py-2 text-sm"><p>{guide?.message || (guide?.status === 'no_matches'
      ? '�� ���� �´� �� ó���̳� ������ �ڷῡ�� ã�� ���߽��ϴ�.'
      : '�깫�� �ڷ� ��õ�� �ҷ����� ���߽��ϴ�.')}</p>
      {guide?.bookNotice && <p>{guide.bookNotice}</p>}
    </div>;
  }
  return <>
    {guide.bookNotice && <p className="py-2 text-sm leading-snug">{guide.bookNotice}</p>}
    <ol className="divide-y divide-primary/15">
      {guide.recommendations.map(candidate => <li key={candidate.formula}>
        <details className="group/rank">
          <RankSummary rank={candidate.rank} formula={candidate.formula}
            hint={[candidate.evidenceKind && guideEvidenceLabels[candidate.evidenceKind], candidate.conditionSummary || candidate.indications].filter(Boolean).join(' �� ')}/>
          <div className="space-y-2 pb-3 text-base leading-normal">
            <p><strong>��õ ����</strong> �� {candidate.reason}</p>
            {candidate.conditionSummary && candidate.indications !== candidate.conditionSummary && <p><strong>���� ����</strong> �� {candidate.indications}</p>}
            {candidate.combinationRationale && <p><strong>�չ��� ������ ����</strong> �� {candidate.combinationRationale}</p>}
            <p><strong>���� ��� ���</strong> �� {candidate.useHistory}</p>
            {!!candidate.bookReferences?.length && <ul aria-label="���� �ٰ�" className="space-y-2 border-l-2 border-primary/30 pl-2.5">
              {candidate.bookReferences.map((source, index) => <li key={source.pageId + '-' + index}>
                <p className="text-sm font-semibold">{[source.book, source.section, `���� ${source.page}��`].filter(Boolean).join(' �� ')}</p>
                <p className="mt-0.5 text-sm leading-normal">{source.excerpt}</p>
              </li>)}
            </ul>}
            {candidate.references.map(reference => <div key={reference.url} className="border-l-2 border-primary/30 pl-2.5">
              <a href={reference.url} target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center font-medium underline underline-offset-2">{reference.title}</a>
              <p><strong>������ ���</strong> �� {reference.excerpt}</p>
            </div>)}
          </div>
        </details>
      </li>)}
    </ol>
    {guide.shortlistNote && <p className="border-t border-primary/15 py-2 text-sm leading-snug">{guide.shortlistNote}</p>}
    <details className="border-t border-primary/15 text-sm">
      <summary className="min-h-11 cursor-pointer py-2.5 font-medium">���� ��� �̷� ���� ����</summary>
      <p className="pb-2 leading-normal">{guide.message}</p>
    </details>
  </>;
}

export function PrescriptionSearchTab() {
  const {googleAccessToken,reconnectGoogle}=useAuth();
  const [query,setQuery]=useState(''), [model,setModel]=useState('gpt-6.2-astra');
  const [result,setResult]=useState<Result|null>(null), [error,setError]=useState(''), [busy,setBusy]=useState(false);
  const [expired,setExpired]=useState(false);
  const rankings = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!result || !rankings.current || !window.matchMedia('(max-width: 639px)').matches) return;
    const rows = rankings.current.querySelectorAll('ol > li > details > summary');
    if (!rows.length) return;
    const lastRow = rows[rows.length - 1];
    const viewport = window.visualViewport;
    const top = viewport?.offsetTop ?? 0;
    const bottom = top + (viewport?.height ?? window.innerHeight);
    if (rankings.current.getBoundingClientRect().top >= top && lastRow.getBoundingClientRect().bottom <= bottom) return;
    rankings.current.focus({preventScroll: true});
    rankings.current.scrollIntoView({block: 'start', behavior: 'instant'});
  }, [result]);
  async function search(e:React.FormEvent) {
    e.preventDefault(); setBusy(true); setResult(null); setError('');
    try {
      const accessToken=(!googleAccessToken||expired)?await reconnectGoogle():googleAccessToken;
      if(!accessToken) throw Error('��Ʈ�� �������� Google ������ �������ּ���.');
      const res=await authFetch('/api/prescription-search',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({query:query.trim(),model,accessToken,view:'component-synthesis-with-guide'})});
      setExpired(res.status===401);
      const data=await res.json();
      if(!res.ok) throw Error(data.error||'�˻��� �����߽��ϴ�.');
      if (!Array.isArray(data.recommendations)) throw Error('ó�� ������ �ҷ����� ���߽��ϴ�. ��� �� �ٽ� �˻����ּ���.');
      setResult(data);
    } catch(err) { setError(err instanceof Error?err.message:'�˻��� �����߽��ϴ�.'); }
    finally {setBusy(false);}
  }
  return <section className="min-w-0 bg-white border-2 border-primary p-3 sm:p-5 space-y-4">
    <h2 className="font-bold text-xl">���� ó�� �˻�</h2>
    <form role="search" aria-label="���� ó�� �˻�" onSubmit={search} className="grid grid-cols-[minmax(0,1fr)_auto] sm:grid-cols-[minmax(0,1fr)_auto_auto] gap-2 items-end">
      <label className="col-span-2 sm:col-span-1 min-w-0 text-sm font-bold">���� �Ǵ� ���� <span className="font-normal">�� ���� ���� ��ǥ�� ����</span>
        <input type="search" enterKeyHint="search" className="mt-1 w-full min-h-12 border border-primary/40 rounded px-3 text-base font-normal" placeholder="��: ��ȭ�ҷ�, �Ƿ�" required minLength={2} maxLength={60} disabled={busy} value={query} onChange={e=>{setQuery(e.target.value);setResult(null);setError('');}}/>
      </label>
      <label className="min-w-0 text-sm font-bold">�Ǵ� ��
        <select className="mt-1 w-full min-w-0 min-h-12 border border-primary/40 rounded px-2 text-base font-normal" disabled={busy} value={model} onChange={e=>{setModel(e.target.value);setResult(null);setError('');}}>
          <option value="gpt-6.2-astra">GPT-6.2 Astra</option><option value="gemini-4-neon">Gemini 4 Neon</option>
        </select>
      </label>
      <button type="submit" disabled={busy} className="min-h-12 min-w-16 rounded bg-primary text-white font-bold px-3 disabled:opacity-60">{busy?'�˻� �ߡ�':'�˻�'}</button>
    </form>
    {error && <p role="alert">{error}</p>}
    {busy && <p role="status">���� ó�� ����� �깫�� �ڷḦ ���캸�� �ֽ��ϴ�.</p>}
    {result && <div aria-live="polite" className="min-w-0 [overflow-wrap:anywhere]">
      <div ref={rankings} role="region" aria-label="ó�� ��õ ���" tabIndex={-1} className="grid scroll-mt-2 items-start gap-3 pb-2 lg:grid-cols-2 lg:gap-5">
        <section aria-labelledby="clinic-ranking-title" className="min-w-0">
          <h3 id="clinic-ranking-title" className="text-base font-bold">���� ��� ��õ</h3>
          {result.recommendations.length > 0 && <ol className="divide-y divide-primary/15">
            {result.recommendations.map((candidate, i) => <BaseRecommendation key={candidate.base} candidate={candidate} clinic={result.clinic} position={i}/>)}
          </ol>}
          {result.status !== 'synthesized' && <p className="py-2 text-sm">{result.text}</p>}
          {result.status === 'synthesized' && result.recommendations.length < 3 && result.shortlistNote &&
            <p className="border-t border-primary/15 py-2 text-sm leading-snug">{result.shortlistNote}</p>}
        </section>
        <section aria-labelledby="guide-ranking-title" className="min-w-0 border-t border-primary/20 pt-2 lg:border-l lg:border-t-0 lg:pl-4 lg:pt-0">
          <h3 id="guide-ranking-title" className="flex flex-wrap items-baseline gap-x-1 text-base font-bold">�깫�� ��õ <span className="text-sm font-normal">�� ���� ��� ��Ȯ��</span></h3>
          <GuideResults guide={result.guideSuggestions}/>
        </section>
      </div>
      <ClinicalRecords clinic={result.clinic} model={result.model}/>
    </div>}
  </section>
}

