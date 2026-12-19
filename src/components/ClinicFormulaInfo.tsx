import { useAuth } from '../contexts/AuthContext';
import { mentionsFormula } from '../../clinicPrescriptionGuidance';

export function ClinicFormulaInfo({ prescription, expanded = false }: { prescription?: string; expanded?: boolean }) {
  const { clinicFormula } = useAuth();
  if (!clinicFormula || (prescription !== undefined && !mentionsFormula(prescription, clinicFormula))) return null;
  const { name, formulas, herb } = clinicFormula;
  const description = <div className="space-y-1 break-keep text-sm leading-relaxed">
    <p className="font-bold">환자 설명 예시</p>
    <p className="text-base">{clinicFormula.example}</p>
    <p className="pt-2 font-bold">원내 조제 참고</p>
    <p>{formulas.join(' + ')} + <strong>{herb}</strong> (단미)</p>
    <p>{clinicFormula.note}</p>
    <p className="text-primary/80">실제 약재량은 약재 시트에 등록된 {name} 함량과 개별 가감을 기준으로 계산합니다.</p>
  </div>;
  if (expanded) return <div className="mt-3 border-t border-primary/20 pt-2">
    <p className="mb-1 font-bold">{name} 설명과 구성</p>
    {description}
  </div>;
  return <details className="mt-1 text-sm">
    <summary className="cursor-pointer py-2 font-bold">{name} 설명과 구성</summary>
    {description}
  </details>;
}
