import { CLINIC_PRESCRIPTION_GUIDANCE } from './clinicPrescriptionGuidance.ts';
import { generateFollowUpResponse } from './followUpEngine.ts';
import { componentEvidence } from './prescriptionSearch.ts';
import { prescriptionSynthesisSchema } from './prescriptionSynthesisSchema.ts';
import { guideHistoryKey, recommendFromGuide } from './guideSuggestions.ts';
import { tsumuraMonographs } from './tsumuraMonographs.ts';
import type { clinicalEvidence } from './prescriptionSearch.ts';
import type { PrivateBookSource } from './privateBookCorpus.ts';

type Clinic = ReturnType<typeof clinicalEvidence>;
type Component = ReturnType<typeof componentEvidence>[number];
type Counts = Component['included'];
type SearchModel = 'gpt-6.2-astra' | 'gemini-4-neon';
type MatchedComparison = { baseGroupId: number, addedGroupId: number };
type Addition = {
  formulas: string[], when: string, why: string, kind: 'observed' | 'within-larger' | 'hypothesis',
  groupIds: number[], matchedComparisons: MatchedComparison[],
};
export type PrescriptionRecommendation = {
  base: string, headline: string, reason: string, limitation: string, guidance: string, groupIds: number[],
  study: { included: Counts, solo: Counts, combined: Counts, absent: Counts, regimenCount: number,
    targetImproved: number, targetCaution: number, otherTargets: Component['otherTargets'] },
  additions: Addition[],
};
type Synthesis = {
  status: 'synthesized' | 'insufficient' | 'model-unavailable',
  recommendations: PrescriptionRecommendation[], text: string, model?: string, shortlistNote?: string,
};

function object(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw Error('Invalid object');
  return value as Record<string, unknown>;
}

function sentence(value: unknown, optional = false): string {
  if (typeof value !== 'string' || (!optional && !value.trim()) || value.length > 180 || /[\r\n<>]/.test(value)) {
    throw Error('Invalid explanation');
  }
  return value.trim();
}

function idList(value: unknown, range: number, limit: number): number[] {
  if (!Array.isArray(value) || !value.length || value.length > limit ||
      value.some(id => !Number.isInteger(id) || id < 1 || id > range) || new Set(value).size !== value.length) {
    throw Error('Invalid evidence reference');
  }
  return value as number[];
}

const regimenKey = (names: string[]) => JSON.stringify([...names].sort());

function hasSupport(group: Clinic['groups'][number]): boolean {
  if (group.���� > 0) return true;
  // An overall neutral grade may still document relief of one of several treatment targets.
  return group.contexts.some(context => context.grade === '����' && context.feedback.some(finding =>
    (finding.��� === '�˻� ����' || context.targets.some(term => finding.��� === '�˻� ����: ' + term)) &&
    (finding.��� === 'ȣ��' || (finding.��� === '��ġ ����' && finding.����.startsWith('���� ')))
  ));
}

function readAddition(value: unknown, base: Component, clinic: Clinic, components: Component[],
  groupIdByRegimen: Map<string, number>): Addition {
  const item = object(value);
  const formulas = idList(item.componentIds, components.length, 2).map(id => components[id - 1].formula);
  if (formulas.includes(base.formula)) throw Error('Base repeated in addition');
  const groupIds = idList(item.groupIds, clinic.groups.length, 12);
  const cited = groupIds.map(id => clinic.groups[id - 1]);
  const members = [base.formula, ...formulas];
  if (cited.some(group => !members.some(name => group.components.includes(name)))) throw Error('Unrelated regimen');
  const exactId = groupIdByRegimen.get(regimenKey(members));
  const withAll = clinic.groups.filter(group => members.every(name => group.components.includes(name)));
  const kind = exactId ? 'observed' : withAll.length ? 'within-larger' : 'hypothesis';
  if (kind === 'hypothesis') {
    // Independent positive records motivate a hypothesis. They never count as a trial of the new combination.
    if (!members.every(name => cited.some(group => hasSupport(group) && group.components.includes(name)))) {
      throw Error('Unsupported combination hypothesis');
    }
  } else {
    const relevant = exactId ? [clinic.groups[exactId - 1]] : withAll;
    if (!relevant.some(group => hasSupport(group) && cited.includes(group))) throw Error('No supported cited joint use');
  }
  const matchedComparisons: MatchedComparison[] = [];
  for (const group of withAll) {
    const without = group.components.filter(name => !formulas.includes(name));
    const baseGroupId = groupIdByRegimen.get(regimenKey(without));
    if (baseGroupId) matchedComparisons.push({baseGroupId, addedGroupId: groupIdByRegimen.get(regimenKey(group.components))!});
  }
  return { formulas, when: sentence(item.when), why: sentence(item.why), kind, groupIds, matchedComparisons };
}

// The model selects which evidence made the difference in rank; the chart supplies the numbers and wording.
function evidenceHeadline(focus: unknown, base: Component, clinic: Clinic) {
  const groups=base.groupIds.map(id=>clinic.groups[id-1]);
  const solo=groups.find(g=>g.components.length===1);
  const goodCombinations=groups.filter(g=>g.components.length>1 && g.����>0).length;
  const label=clinic.targets.length===1?clinic.targets[0]:'�˻� ��ǥ �� �� ���� �̻�';
  if (focus==='backgroundUse') {
    const backgroundTotal=base.otherTargets.included.total+base.otherTargets.absent.total;
    if (backgroundTotal>0) {
      return `��� �� �� �˻� ��ǥ ${base.included.total}/${base.included.total+base.absent.total}��, �ٸ� ��ǥ ${base.otherTargets.included.total}/${backgroundTotal}��`;
    }
  }
  if (focus==='contrast' && base.absent.total) {
    return `��ü �� ���� �� ���� ${base.included.good}/${base.included.total}��, ������ ${base.absent.good}/${base.absent.total}��`;
  }
  if (focus==='solo' && solo?.����) {
    const single=solo.�������===0?'������ �ܵ�':'�ܵ�(���� ����)';
    return `${single} ${solo.���}�� �� ${solo.����}�� ����`;
  }
  if (focus==='recurrence' && goodCombinations>0 && (solo?.���� || goodCombinations>1)) {
    const uses=solo?.����?'�ܵ��� �չ�':'���� �ٸ� �չ�';
    return `${uses} ${goodCombinations}������ ���� ���`;
  }
  if (base.targetImproved>0 && (focus==='targetFeedback' || !base.included.good)) {
    return `�󼼿� ${label} ȣ�� ���� ${base.targetImproved}��`;
  }
  return `${label} ���� ��ü �� ${base.included.total}�� �� ${base.included.good}�� ����`;
}

function readRecommendations(raw: string, clinic: Clinic, components: Component[]) {
  const payload = object(JSON.parse(raw.trim().replace(/^\x60\x60\x60(?:json)?\s*([\s\S]*?)\s*\x60\x60\x60$/i, '$1')));
  if (!Array.isArray(payload.recommendations) || payload.recommendations.length > 3) throw Error('Invalid clinical options');
  const used = new Set<number>();
  const groupIdByRegimen = new Map(clinic.groups.map((group, i) => [regimenKey(group.components), i + 1]));
  const recommendations:PrescriptionRecommendation[]=payload.recommendations.map(value => {
    const item = object(value);
    const [id] = idList([item.baseId], components.length, 1);
    if (used.has(id)) throw Error('Repeated base');
    used.add(id);
    const base = components[id - 1];
    const groupIds = idList(item.groupIds, clinic.groups.length, 12);
    if (groupIds.some(groupId => !base.groupIds.includes(groupId)) ||
        !groupIds.some(groupId => hasSupport(clinic.groups[groupId - 1]))) throw Error('Unsupported base');
    if (!Array.isArray(item.additions) || item.additions.length > 2) throw Error('Invalid additions');
    const additions = item.additions.map(option => readAddition(option, base, clinic, components, groupIdByRegimen));
    const distinctOptions = new Set(additions.map(option => regimenKey(option.formulas)));
    if (distinctOptions.size !== additions.length) throw Error('Repeated add-on option');
    return {
      base: base.formula, headline: evidenceHeadline(item.rankBasis,base,clinic), reason: sentence(item.reason), limitation: sentence(item.limitation),
      guidance: sentence(item.guidance, true), groupIds, additions,
      study: { included: base.included, solo: base.solo, combined: base.combined, absent: base.absent, regimenCount: base.groupIds.length,
        targetImproved: base.targetImproved, targetCaution: base.targetCaution, otherTargets: base.otherTargets },
    };
  });
  let shortlistNote='';
  if (recommendations.length>0 && recommendations.length<3) {
    const eligible=components.filter(c=>c.groupIds.some(id=>hasSupport(clinic.groups[id-1]))).length;
    if (eligible===recommendations.length) {
      shortlistNote=`�˻� ��Ͽ��� ���� �ٰŰ� �ִ� �⺻ ó�� �ĺ��� ${eligible}���Դϴ�.`;
    } else {
      shortlistNote=sentence(payload.shortlistNote??'',true) ||
        `���� ��Ͽ� ���Ե� ���� ó�� ${eligible}�� �� ���� ������ �⺻ �ĺ��� ������ ���� ${recommendations.length}���Դϴ�.`;
    }
  }
  return {recommendations,shortlistNote};
}

async function recommendFromClinic(clinic: Clinic, model: SearchModel,
  generate: typeof generateFollowUpResponse): Promise<Synthesis> {
  if (!clinic.groups.some(hasSupport)) {
    const text = clinic.groups.length ? '������������ ���� ����� ����, �����롯 ����� �󼼶������� �˻� ������ ȣ���� Ȯ������ ���߽��ϴ�.' : '�� �������� �򰡵� ó�� ����� �����ϴ�.';
    return { status: 'insufficient', recommendations: [], text };
  }
  const components = componentEvidence(clinic);
  const evidence = {
    targets: clinic.targets,
    components: components.map((component, i) => ({ id: i + 1, ...component })),
    groups: clinic.groups.map((group, i) => ({
      id: i + 1, formula: group.formula, components: group.components, good: group.����, neutral: group.����,
      bad: group.����, modified: group.�������, missingFeedback: group.�󼼹̱��,
      targetImproved: group.targetImproved, targetCaution: group.targetCaution, contexts: group.contexts,
    })),
  };
  const prompt = [
    '������ �˻��� ���󿡼� �⺻���� ������ ���� ó��� �ʿ��� ���Ǻ� �չ��� �߷��Ѵ�. ��� ��Ʈ ����� �Բ� ���ϰ�, ���� ������ �������̳� �󵵷� �̸� ���� ������ ����. ���� ó���� ���� �ٸ� ���տ��� �ݺ��Ǵ���, Ư�� ¦�� �� ���� ��������, �� ó���� ���� �ٸ� ��ʿ����� ����ϰ� ���������� Ȯ���Ѵ�.',
    '�Ǽ��� ��Ʈ �� ����. ���� ȯ���� ������ ���� �� �־� ���� ȯ�� ���� �ΰ� ȿ���� �ؼ����� �ʴ´�. V�� ������ W���� �� ���� ��ʴ�. ���롤���� �� W���� �˻� ���� ȣ������ȭ������� �Բ� ����. ����� �� �� ��ü ó���� �����̴�. ���� ��ǥ �� ������ ���ߴ����� �� ���� contexts�� Ȯ���Ѵ�. coSymptoms�� ��Ʈ�� ��޵� ��������, ���� ǥ���� ��ĥ �� �ִ�. ��޸����� ���� ���� ��ȯ�̳� �� ������ ȣ���� �������� �ʴ´�. �Ϻ� ��ǥ�� ��ģ ��� ���� ����� ������ ��ġ�� �ʴ´�.',
    '�Ʒ����� ���� �ٰŴ� V�� ����, �Ǵ� V�� �����̸鼭 ���� W���� �˻��� ��ǥ ������ ȣ���� ���õ� ����. ���ڴ� ��ü ����� �������� �����ϰ� ������ ��ǥ�� ���� ������ �����Ѵ�. ���� �ĺ��� ���õ� �̻�������ݱ⡤��ȭ ����� ��� �� limitation�� �ݿ��Ѵ�.',
    '���� �˻� ���󿡼� ���� ó�� ����/������(included/absent), �ܵ�/�չ�(solo/combined), ���� ��ǥ, ���� ���� �� �� ����� �����Ѵ�. otherTargets�� �˻�� �ϳ��� ��ġ���� �ʴ� ���� ��� �� �򰡡�ó�� �ĺ��� ������ ���� ����/������ ��� �����. �ٸ� ���󿡼��� ���� �������� �и�� �Բ� Ȯ���� �ܼ��� ���� ���� �˻� ���󿡼� �ε巯���� ������ �����Ѵ�. ��ǥ��������ǥ���� �ٸ��Ƿ� ������ �ܼ� ���� ���̸� ġ�� ȿ���� ó�� ������ Ȯ������ �ʴ´�. �� ���� ¦�̰ų� ���������� ��ǥ�� �и��� �� ������ limitation�� ª�� ����.',
    '��� ���� V=������ �������� �ݿ��Ѵ�. ���Ƿθ� ��ǥ�� �� 4���� ��ü �������� ���󼼿��� �Ƿ� ��ü ȣ���� ���õ� 4�ǡ��� �����Ѵ�. ���ڴ� ���(included.good), ���ڴ� targetImproved�� ����Ѵ�. ���� �˻����� �� targetImproved�� �ش� �࿡ ��ϵ� �˻� ��ǥ �� �ϳ� �̻��̸� ��� ��ǥ�� �������ٴ� ���� �ƴϴ�. �˻� ��ǥ�� ��ȭ������ �� targetCaution, ���� ���� ���� ���, ���� �ܵ��� ������ �ܵ��� �����Ѵ�. when�� �Ǵ� �����̸� Ȯ�ε��� ���� ���� ������ ���� ȯ���� �Ұ�ó�� ���� �ʴ´�.',
    '���� �⺻ ó�濡 �ٸ� ó���� ���Ϸ��� � ���� ���󡤵��� ���� �Ǵ� �������� ������ �������� when��why�� ������. �����ϸ� ������ ������ ���� ���� ó�游 �ٸ� matched ���� ���Ѵ�. ���� ����� ���̸� �߰� ó���� �ΰ� ȿ���� ���� �ʴ´�. ���� ¦�� ���� ó�濡 ���� ���� ���̸� �ٸ� ������ ���⵵ ���´�. �� ������ �� ������ ������ ������ ���� �ٰŰ� �ְ� ȯ�� ���ǰ� ���� ��ħ���� ���� ������ ������ �� ���� ���� ������ �����Ѵ�. �ѷ��� �߰� ������ ������ additions�� ���� �⺻ ó�游 ������ ������ �߰��� ������ �񱳰� �����ϴٴ� ���� reason �Ǵ� limitation�� ª�� ����.',
    '���� ��Ʈ ������ �ֵ� �ٰŴ�. ���� ó�� ���򰡽� ��ħ�� ������ ���� ������ ������ �� ���� ��ħ���� ���� �ؼ��� guidance�� �����Ѵ�. ��Ʈ ���� ���������깫�� ���� �ο롤�෮������ ġ��Ȯ���� ������ �ʴ´�.',
    CLINIC_PRESCRIPTION_GUIDANCE,
    JSON.stringify(evidence),
    '�⺻ �ĺ��� ���������� 1~3������ ���Ѵ�. ���� �� �ĺ��� ���Ǻη� ���� �ĺ��� �����Ѵ�. reason���� �� �ĺ��� ����� �ٸ� �ĺ����� �� ������ �� �������� �ٰŸ� ����. rankBasis�� ���� �񱳿��� �켱�� �� ������ ������: solo(�ܵ� ���� ��), recurrence(�������� ���� �ٸ� �չ� �Ǵ� �ܵ��� �չ濡 �ݺ�), targetFeedback(�˻� ��ǥ ��ü�� �� ȣ��), contrast(���� ���󿡼� �����Ա��� ��� ��), backgroundUse(�˻� ��ǥ�� �ٸ� ��ǥ ��� ������ ���� ó�� ��� �� ��), overall(���� ���). ��� �� ��ü�� ȿ���� �Ǵ����� �ʴ´�. ���� ���� �� ���� ��ʿ��� ��� ȿ���� �������� �ʴ´�.',
    '�߰� ó���� �չ� ����� ������ �Ͱ� �߰� ȿ���� �����Ѵ�. ���� �ٸ� ���� �ܵ��� �չ��� �������� ���� ���� �񱳰� �ƴϴ�. �� ����� �����̳� ���� �� ���� ���󿡸� ������ �� ���� ���� ���� ���� ������ �����Ѵ�. ���� ID�� ����ȭ�� �������� ���� ���������� ���� ó����� ����. ���� �ĺ��� 3���� �� ��ġ�� 1~2���� �����ϰ� shortlistNote �� ���忡 �������� ���� ��õ�ϱ� ����� �ڷ���� ������ ����. 3�� �Ǵ� 0���� ���� �� ���ڿ��̴�.',
    '���� ����: {"recommendations":[{"baseId":1,"rankBasis":"recurrence","reason":"�ٸ� �ĺ��� ���� ���� �ٰ�","limitation":"�ݷ� �Ǵ� �����ϱ� ����� ȿ��","guidance":"���� ��ħ�� ���� ���� �Ǵ� �� ���ڿ�","groupIds":[1,2],"additions":[{"componentIds":[2],"when":"�߰��� ����","why":"�ش� ������ ���� ������ �߰� ó���� ���� ����","groupIds":[2]}]}],"shortlistNote":"���� �ĺ��� 1~2���� ���� ����"}.',
    'ID�� ������ �ڷῡ�� ������. baseId�� componentIds�� ���� ó�� ID, groupIds�� ���� ���� ��� ID��. �� �⺻ ó���� �� ó���� ���Ե� �ٰ�(���� ��� �ϳ� �̻�)�� �ο��Ѵ�. �� �߰����� 1~2���� ó���̸� �ִ� 2�� ����̴�. ������ ��Ȯ�� ������ ������ �� ���� ��ʸ�, �� ū �չ� �ȿ����� �Բ� �����ٸ� �� ����� ���� �ش� ���� ��ʸ� �ο��Ѵ�. �Բ� �� ���� ���� ������ �⺻ ó��� �߰� ���� ������ ���� ��ʸ� �ο��Ѵ�. �� ������ ���� �ѱ��� �ѵ� ����, 150�� �̳���. ���ǥ�� ��ũ�ٿ� ���� JSON�� ����Ѵ�.',
  ].join('\n\n');
  try {
    const response = await generate(prompt, model === 'gpt-6.2-astra' ? 'gpt-astra' : 'gemini', {
      exactSearchModel: model, responseSchema: prescriptionSynthesisSchema,
    });
    const {recommendations,shortlistNote} = readRecommendations(response.text, clinic, components);
    return {
      status: recommendations.length ? 'synthesized' : 'insufficient',
      model: response.model,
      recommendations,
      shortlistNote,
      text: recommendations.length ? recommendations[0].base + ' �� ' + recommendations[0].reason : '�� ��ϸ����δ� �⺻ ó���� ������ �ٰŰ� �����մϴ�.',
    };
  } catch {
    return { status: 'model-unavailable', recommendations: [], text: '������ AI�� ���� �Ǵ��� Ȯ���� �� �����ϴ�. �ٽ� �˻��ϰų� �Ʒ� ��Ʈ ����� Ȯ�����ּ���.' };
  }
}

type Generator = typeof generateFollowUpResponse;
// Older integrations can inject a single generator for clinic-only synthesis.
// The regular authenticated search runs two independent analyses with the same chosen model.
export async function recommendPrescriptions(clinic: Clinic, _query: string, model: SearchModel,
  generators: Generator | {clinic: Generator, guide: Generator} = {clinic: generateFollowUpResponse, guide: generateFollowUpResponse},
  books?: PrivateBookSource) {
  if (typeof generators === 'function') return recommendFromClinic(clinic, model, generators);
  const [synthesis, guideSuggestions] = await Promise.all([
    recommendFromClinic(clinic, model, generators.clinic),
    recommendFromGuide(clinic[guideHistoryKey], clinic.targets, tsumuraMonographs, model, generators.guide, books?.corpus),
  ]);
  if (books?.notice) guideSuggestions.bookNotice = books.notice;
  return {...synthesis, guideSuggestions};
}

