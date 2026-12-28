'use client';

import { PURCHASE_REASONS, findReason, validateReason } from '@/lib/purchaseReasons';

export interface ReasonValue {
  purchase_reason: string;
  linked_item: string;
  reason: string; // 사유 메모
}
export const EMPTY_REASON: ReasonValue = { purchase_reason: '', linked_item: '', reason: '' };

interface Props {
  value: ReasonValue;
  onChange: (v: ReasonValue) => void;
  suggested?: string | null; // 재고 기준 자동 선택값
  memoLocked?: boolean;      // 과거 건 분류: 이미 적힌 메모는 읽기 전용
  compact?: boolean;         // 표 안에서 쓰는 작은 모양 (필요한 칸만 표시)
}

// 구매 사유 입력 칸 — 구매요청 폼·장바구니·관리자 수정이 함께 쓴다
export default function PurchaseReasonFields({ value, onChange, suggested, memoLocked, compact }: Props) {
  const def = findReason(value.purchase_reason);
  const set = (patch: Partial<ReasonValue>) => onChange({ ...value, ...patch });
  const base = compact ? 'w-full px-1.5 py-1 border rounded text-xs' : 'w-full px-3 py-2 border rounded-lg text-sm';
  const cls = (bad: boolean) => `${base} ${bad ? 'border-red-400 bg-red-50' : 'border-gray-300 bg-white'}`;
  const needItem = def?.requires === 'linked_item';
  const needMemo = def?.requires === 'memo';
  const label = (text: string, required: boolean) => compact ? null : (
    <span className="block text-sm font-medium text-gray-700 mb-1">
      {text} {required && <span className="text-red-500">*</span>}
    </span>
  );

  return (
    <div className={compact ? 'space-y-1 min-w-[150px]' : 'space-y-3'}>
      <label className="block">
        {label('구매 사유', true)}
        <select
          aria-label="구매 사유"
          value={value.purchase_reason}
          onChange={e => set({ purchase_reason: e.target.value })}
          className={cls(!value.purchase_reason)}
        >
          <option value="">사유를 선택하세요</option>
          {PURCHASE_REASONS.filter(r => !r.hidden || r.code === value.purchase_reason).map(r => (
            <option key={r.code} value={r.code}>{r.label}</option>
          ))}
        </select>
        {!compact && suggested && suggested === value.purchase_reason && (
          <span className="block text-xs text-blue-600 mt-1">재고가 안전재고 이하라 자동으로 선택했어요. 다르면 바꿔주세요.</span>
        )}
      </label>
      {(!compact || needItem) && (
        <label className="block">
          {label('연결 품목/시험명', needItem)}
          <input
            aria-label="연결 품목/시험명"
            value={value.linked_item}
            onChange={e => set({ linked_item: e.target.value })}
            placeholder={compact ? '연결 품목/시험명' : '예: 알렌시캡슐 함량시험'}
            className={cls(needItem && !value.linked_item.trim())}
          />
        </label>
      )}
      {(!compact || needMemo) && (
        <label className="block">
          {label('사유 메모', needMemo)}
          <input
            aria-label="사유 메모"
            value={value.reason}
            readOnly={memoLocked}
            onChange={e => set({ reason: e.target.value })}
            placeholder={compact ? '사유 메모' : '보충 설명이 있으면 적어주세요'}
            className={`${cls(needMemo && !value.reason.trim())} ${memoLocked ? 'text-gray-500 cursor-not-allowed' : ''}`}
          />
        </label>
      )}
    </div>
  );
}

export const isReasonValid = (v: ReasonValue) => validateReason(v) === null;
