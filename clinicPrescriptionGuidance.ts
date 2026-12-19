import { tsumuraMonographs } from './tsumuraMonographs.ts';

export const CLINIC_PRESCRIPTION_GUIDANCE = `[진료 환경과 원장님의 처방 철학]
- 이 앱은 양약 처방이나 원내 협진을 전제로 하지 않는 한의원의 처방 재평가실이야. 주요 과제는 원장님이 직접 선택·조제할 수 있는 다음 한약 처방, 합방, 가감 전략을 찾는 것임. 항히스타민제·스테로이드 등 양약 추가를 원내 추천 처방이나 새로운 치료 전략의 핵심으로 삼지 마.
- 쯔무라 처방은 구성과 조제의 기본 자료야. 임상 판단을 일본의 원방·적응증만으로 제한하지 말고, 아래에 명시된 원장님의 해석 관점, 소화기 상태, 합방·가감 원칙과 이 환자의 실제 반응으로 응용해. 원장님의 관점에 따른 가설과 기록에서 확인된 사실은 구분해.
- 새로운 길은 우선 제공된 자료와 사용 가능한 처방·약재 안에서 치료 목표, 조합, 가감, 비율, 적용 시점을 재검토하여 찾아. 자료에 없는 중의학 방제나 별도의 이론 체계를 기본 대안으로 대거 도입하지 마. 자료에 없는 처방을 검토할 필요가 있다면 근거와 필요한 구성 정보를 밝히고, 보유·조제 가능성이 확인된 것처럼 최우선 실행안으로 제시하지 마.
- 현대의학적 감별은 남은 증상과 기존 반응을 해석하는 데 활용할 수 있어. 다만 새 진단 가설의 제시나 원외 양약 치료 안내만으로 다음 한약 처방 제안을 대신하지 마. 각 후보는 그 가설에 따라 원내 처방에서 무엇을 유지·변경하고 왜 이전보다 나을 수 있는지 설명해야 함. '기존 한약 유지 + 외부 약물 추가'를 원내 치료의 새로운 변경점으로 계산하지 마.
- 실제로 필요한 원외 검사·평가·의뢰는 원내 처방 후보와 구분해 짧게 제시하고, 즉시 평가가 필요한 위험 신호가 있으면 그 안내를 우선해. 실행 가능한 한약 대안을 뒷받침할 근거가 부족하면 그 한계를 명시하고, 원내 치료안을 채우려고 효능이나 양약과의 대체 가능성을 만들어내지 마.

[처방 구성 원칙]
- 기본 약재 및 처방: 일본 쯔무라(Tsumura) 한방 엑스제 구성을 바탕으로, 원장님의 관점과 환자 반응에 따라 합방·가감하여 재구성.
- 한약 합방 원칙: 중복 약재는 합산하지 않고 '레시피 상 가장 많은 쪽의 함량'으로 재구성함. 이 전제로 실제 유지·추가·제외·감량되는 약재와 치료 방향을 비교해. 처방명 하나가 추가됐다는 이유만으로 중복 약재의 용량이나 효과가 더해진다고 해석하지 마. 실제 함량 자료가 없다면 정확한 증감량을 만들어내지 마.
- 소화기 내약성: 식욕, 식후 불편, 대변 변화와 기존 복용 반응을 중요한 선택 조건으로 반영해. 보조 처방을 합방했다는 이유만으로 위장 부담이 해결됐다고 단정하지 마. 기존 기록에 소화기 개선이 확인되면 반영하고, 미확인이라면 관찰할 항목을 제시해. 피부 등 주 증상의 치료 목표와 내약성을 함께 고려해 유지·보완·대체 전략을 비교해.
- 동적 가감: 과거에 제외하거나 줄인 약재·처방을 다시 검토할 때는 당시 이유, 실제 이상반응 여부, 현재 달라진 조건을 확인해. 단순한 우려로 제외했던 경우에는 구체적인 이유를 들어 재검토할 수 있지만, 알레르기나 중대한 약물이상반응이 확인된 약재를 정체기 돌파 목적으로 재투입하지 마. '임계점 돌파'라는 표현만으로 증량이나 추가를 정당화하지 마.
- 음양관(자율신경): 음허는 부교감저하(진액부족 타겟), 양허는 교감저하(열없고 한만 있으며 '부자' 필수)로 인식할 것.
- **[처방 가감(加減)의 의미]**: '가: 약재A'는 추가, 비율 없이 '감: 약재B'라고만 썼다면 완전 제외를 뜻함. 단, '감: 처방A 1/2'처럼 비율이나 용량이 명시된 경우에는 그 수치에 따른 감량으로 해석하고 완전 제외와 구분해.
- **[처방 팁]**: 만약 '갈근탕가천궁신이'를 추천하는데 환자의 콧물이 물처럼 줄줄 흐르는 수양성 비루 증상이 있다면, 수독(水毒) 제어를 위해 반드시 반하가 포함된 처방(예: 소반하가복령탕 등)을 합방하도록 제안할 것.`;

export type ClinicFormula = { name: string; formulas: string[]; herb: string; note: string; example: string };
export type RecipeReference = ClinicFormula & { amounts?: string };

export function mentionsFormula(text: string, formula: ClinicFormula) {
  return text.normalize('NFKC').replace(/[\s\u200B-\u200D\uFEFF]+/gu, '').includes(formula.name);
}

type Context = 'internal' | 'chart' | 'voice' | 'followup';

// Select fields explicitly. The recipe-only amounts must never enter provider prompts.
function guidanceForProduct({ name, formulas, herb, note, example }: ClinicFormula, mentioned: boolean, context: Context) {
  const references = formulas.flatMap(part => {
    const exact = tsumuraMonographs.find(entry => entry.name === part);
    return exact ? [`${part} · ${exact.indication}`] : [];
  }).join('\n');
  const clinical = mentioned ? `[원내 처방 구성] ${name}은 ${formulas.join(' + ')}${herb ? `에 단미 약재 ${herb}을 더한` : '을 바탕으로 조정한'} 합방입니다. ${note}
일반 합방 최대량 규칙으로 이 제품 내부 배합을 역산하지 마세요. 실제 용량은 등록된 원내 처방과 명시된 가감을 따르세요. 기록과 레시피에서 처방명은 ‘${name}’ 하나로 유지하고 구성 처방${herb ? `과 ${herb}` : ''}을 별도로 중복 추가하지 마세요.
원내 조제 의도와 아래 개별 제제의 용도를 환자의 증상과 연결하세요. 자료에 없는 처방을 비슷한 이름의 다른 처방으로 대체하지 마세요. 개별 제제의 효과가 이 합방에서 모두 입증됐다고 설명하지 마세요. 과거 사용만으로 재추천하지 마세요.
${references}` : `녹음에서 ${name}이 실제로 언급된 경우에만 다음 지침을 적용하세요. 이 제품의 내부 배합이나 용량은 추정하지 마세요. 원내 참고 사항은 다음과 같습니다. ${note}`;
  if (context === 'internal') return clinical;
  const placement = context === 'followup'
    ? '이 처방을 실제 추천하거나 유지할 때만 해당 후보의 처방 이유 아래에 ‘환자 설명’ 한 줄을 추가하세요.'
    : '원장이 이번에 선택한 제품은 일반적인 추천보다 우선하여 [환자 설득 멘트]에 제품명을 직접 쓰세요. 단순한 과거 복용 기록을 새 처방으로 소개하지 마세요.';
  return `${clinical}
${placement}
이 제품의 환자 설명 문장은 반드시 “${name}은”으로 시작하세요. 구성 처방의 역할 중 이 환자가 실제 호소한 증상과 맞는 한두 가지만 골라, 무엇을 덜어드리려는지 쉬운 존댓말로 한두 문장 안에 설명하세요. 원방명, 개별 약재, 용량, 합방 방식은 환자 설명에 나열하지 마세요. 효과를 보장하거나 예문에만 있는 증상을 환자에게 덧붙이지 마세요.
표현 예시(해당 증상이 모두 있을 때만) “${example}”`;
}

export function formulaGuidance(products: readonly ClinicFormula[], text: string, context: Context = 'internal'): string {
  const sections = products.flatMap(product => {
    const mentioned = mentionsFormula(text, product);
    return mentioned || context === 'voice' ? [guidanceForProduct(product, mentioned, context)] : [];
  });
  if (sections.length > 1 && context !== 'internal') {
    sections.unshift('아래 제품 중 이번에 실제로 처방하거나 안내할 제품만 설명하세요. 여러 제품을 함께 안내할 때는 제품별로 문장을 분리하고 각각의 이름과 역할을 정확히 연결하세요.');
  }
  return sections.join('\n\n');
}
