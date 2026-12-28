'use client';

import { useEffect, useState } from 'react';
import { Lock, Pencil, X } from 'lucide-react';
import PurchaseReasonFields, { ReasonValue, isReasonValid } from '@/components/PurchaseReasonFields';
import { reasonLabel, describeReason, reasonEditState } from '@/lib/purchaseReasons';
import { PurchaseRequest } from '@/types';

// 사유 표시 (+ 관리자면 눌러서 수정, 발주 이후에는 이력만 조회)
export function ReasonCell({ request, onEdit }: { request: PurchaseRequest; onEdit?: (r: PurchaseRequest) => void }) {
  const detail = [request.linked_item, request.reason].filter(Boolean).join(' / ');
  const locked = reasonEditState(request) === 'locked';
  const Icon = locked ? Lock : Pencil;
  const body = (
    <>
      <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium whitespace-nowrap ${
        request.purchase_reason ? 'bg-gray-100 text-gray-700' : 'bg-red-50 text-red-600'
      }`}>
        {reasonLabel(request.purchase_reason)}
        {onEdit && <Icon className="w-3 h-3 opacity-60" />}
      </span>
      {detail && <span className="block text-xs text-gray-500 mt-0.5">{detail}</span>}
    </>
  );
  return onEdit
    ? <button type="button" onClick={() => onEdit(request)} title={locked ? '구매 사유 보기 (발주 이후 수정 불가)' : '구매 사유 수정'} className="text-left hover:opacity-70">{body}</button>
    : <div>{body}</div>;
}

interface HistoryRow { at: string; actor: string; before: any; after: any }

export default function ReasonEditDialog({ request, onClose, onSaved }: {
  request: PurchaseRequest;
  onClose: () => void;
  onSaved: () => void;
}) {
  const editState = reasonEditState(request);
  const [value, setValue] = useState<ReasonValue>({
    purchase_reason: request.purchase_reason || '',
    linked_item: request.linked_item || '',
    reason: request.reason || '',
  });
  const [history, setHistory] = useState<HistoryRow[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    fetch(`/api/requests/${request.id}`).then(r => r.json()).then(d => setHistory(d.history || [])).catch(() => {});
  }, [request.id]);

  const save = async () => {
    setSaving(true);
    setError('');
    try {
      const res = await fetch(`/api/requests/${request.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'update_reason', ...value }),
      });
      if (!res.ok) throw new Error((await res.json()).error);
      onSaved();
    } catch (e: any) {
      setError(e.message || '저장 실패');
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
      <div className="bg-white rounded-xl max-w-md w-full max-h-[90vh] overflow-y-auto shadow-xl">
        <div className="flex items-center justify-between p-5 border-b">
          <div>
            <h2 className="text-lg font-bold text-gray-900">{{ open: '구매 사유 수정', classify: '구매 사유 분류', locked: '구매 사유' }[editState]}</h2>
            <p className="text-xs text-gray-500">{request.column_models?.model_name} · {request.column_models?.cat_no}</p>
          </div>
          <button onClick={onClose} aria-label="닫기" className="p-1 hover:bg-gray-100 rounded"><X className="w-5 h-5" /></button>
        </div>
        <div className="p-5 space-y-4">
          {editState === 'locked' ? (
            <div className="text-sm">
              <p className="font-medium text-gray-900">{describeReason(request)}</p>
              <p className="mt-2 flex items-center gap-1 text-xs text-gray-500">
                <Lock className="w-3 h-3" /> 발주 이후에는 구매 사유를 수정할 수 없어요.
              </p>
            </div>
          ) : (
            <PurchaseReasonFields value={value} onChange={setValue} memoLocked={editState === 'classify' && !!request.reason} />
          )}
          {editState === 'classify' && (
            <p className="text-xs text-amber-700 bg-amber-50 p-2 rounded">
              이미 발주된 건이라 <b>한 번만</b> 분류할 수 있어요. 저장하면 다시 바꿀 수 없으니 확인 후 저장해주세요.
            </p>
          )}
          {error && <div className="text-sm text-red-600 bg-red-50 p-2 rounded">{error}</div>}
          {editState !== 'locked' && <div className="flex gap-2">
            <button onClick={onClose} className="flex-1 px-4 py-2.5 border rounded-lg text-sm">취소</button>
            <button onClick={save} disabled={saving || !isReasonValid(value)}
              className="flex-1 px-4 py-2.5 bg-blue-600 text-white rounded-lg text-sm hover:bg-blue-700 disabled:opacity-50">
              {saving ? '저장 중...' : '저장'}
            </button>
          </div>}
          {history.length > 0 && (
            <div className="border-t pt-3">
              <p className="text-xs font-semibold text-gray-600 mb-1">변경 이력</p>
              <ul className="space-y-1.5 text-xs text-gray-600">
                {history.map((h, i) => (
                  <li key={i}>
                    <span className="text-gray-400">{new Date(h.at).toLocaleString('ko-KR')} · {h.actor}</span><br />
                    {describeReason(h.before) || '미분류'} → {describeReason(h.after)}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
