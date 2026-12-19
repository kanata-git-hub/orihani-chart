import { useAuth } from '../contexts/AuthContext';
import { mentionsFormula, type RecipeReference } from '../../clinicPrescriptionGuidance';

type Props = { prescription?: string; expanded?: boolean; recipe?: boolean };

export function ClinicFormulaInfo({ prescription, expanded, recipe }: Props) {
  const { clinicFormulas, role } = useAuth();
  const products = prescription === undefined ? clinicFormulas
    : clinicFormulas.filter(product => mentionsFormula(prescription, product));
  return <>{products.map(product => <ProductDetails key={product.name} product={product}
    expanded={expanded} showAmounts={recipe && role === 'admin'} />)}</>;
}

function ProductDetails({ product, expanded, showAmounts }: {
  product: RecipeReference; expanded?: boolean; showAmounts?: boolean;
}) {
  const { name, formulas, herb, note, example, amounts } = product;
  const description = <div className="space-y-1 break-keep text-sm leading-relaxed">
    <p className="font-bold">환자 설명 예시</p>
    <p className="text-base">{example}</p>
    <p className="pt-2 font-bold">원내 조제 참고</p>
    <p>{formulas.join(' + ')}{herb && <> + <strong>{herb}</strong> (단미)</>}</p>
    <p>{note}</p>
    {showAmounts && amounts && <>
      <p className="pt-2 font-bold">원내 기준 배합 (참고용)</p>
      <ul className="grid grid-cols-2 gap-x-4 gap-y-1 sm:grid-cols-3 lg:grid-cols-4">
        {amounts.split(',').map(pair => <li key={pair} className="tabular-nums">{pair.trim()}</li>)}
      </ul>
    </>}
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
