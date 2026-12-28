// 구매 사유 목록과 규칙 — 화면·서버·집계가 모두 이 파일만 본다.
//
// DB 에는 code 만 저장한다. 그래서 label/group 은 언제 바꿔도 과거 데이터가 깨지지 않는다.
// 사유를 없앨 때는 줄을 지우지 말고 hidden: true 로 둔다 (과거 건의 이름을 계속 보여주기 위해).

export type ReasonGroup = '정상 운영' | '손실성' | '확장·변경' | '기타';

export interface PurchaseReasonDef {
  code: string;
  label: string;
  group: ReasonGroup;
  requires?: 'memo' | 'linked_item'; // 이 사유일 때 꼭 적어야 하는 칸
  hidden?: boolean;                  // 새로 고를 수 없게 숨김
}

export const PURCHASE_REASONS: PurchaseReasonDef[] = [
  { code: 'restock',    label: '재고 보충',             group: '정상 운영' },
  { code: 'urgent',     label: '긴급 대체',             group: '손실성' },
  { code: 'new_item',   label: '신규 품목·시험 대응',   group: '확장·변경', requires: 'linked_item' },
  { code: 'validation', label: '밸리데이션·이관·개발',  group: '확장·변경', requires: 'linked_item' },
  { code: 'in_house',   label: '자사전환',              group: '확장·변경' },
  { code: 'inspection', label: '실사·규정 대응',        group: '확장·변경' },
  { code: 'etc',        label: '기타',                  group: '기타',      requires: 'memo' },
];

export const UNCLASSIFIED = '미분류';

export const findReason = (code?: string | null) => PURCHASE_REASONS.find(r => r.code === code);
export const reasonLabel = (code?: string | null) => (code ? findReason(code)?.label ?? code : UNCLASSIFIED);

export interface ReasonInput {
  purchase_reason?: string | null;
  linked_item?: string | null;
  reason?: string | null; // 사유 메모 (기존 '요청사유' 칸)
}

// 문제가 있으면 안내 문구, 없으면 null
export function validateReason(v: ReasonInput): string | null {
  if (!v.purchase_reason) return '구매 사유를 선택해주세요';
  const def = findReason(v.purchase_reason);
  if (!def || def.hidden) return `목록에 없는 구매 사유입니다: ${v.purchase_reason}`;
  if (def.requires === 'linked_item' && !v.linked_item?.trim()) return `'${def.label}'은(는) 연결 품목/시험명을 입력해주세요`;
  if (def.requires === 'memo' && !v.reason?.trim()) return `'${def.label}'은(는) 사유 메모를 입력해주세요`;
  return null;
}

// 발주 이후에는 사유·연결 품목·메모를 잠근다 (최종 차단은 DB 함수 change_purchase_reason)
// open: 수정 가능 / classify: 사유가 비어 있는 과거 건, 최초 1회 분류만 가능 / locked: 수정 불가
export function reasonEditState(r: { status: string; purchase_reason?: string | null }): 'open' | 'classify' | 'locked' {
  if (!['ordered', 'received'].includes(r.status)) return 'open';
  return r.purchase_reason ? 'locked' : 'classify';
}

// 재고가 안전재고 이하이면 '재고 보충'을 자동으로 고른다.
// 안전재고 0(= 보충하지 않는 칼럼)과 아직 승인 전인 신규 칼럼은 자동 선택하지 않는다.
export function suggestReason(
  col?: { total_stock: number; min_safety_stock: number; is_draft?: boolean } | null
): string | null {
  if (!col || col.is_draft || !(col.min_safety_stock > 0)) return null;
  return col.total_stock <= col.min_safety_stock ? 'restock' : null;
}

// auto: 자동 선택 그대로 / changed: 자동 선택을 신청자가 바꿈 / user: 신청자가 직접 선택
export type ReasonSource = 'auto' | 'changed' | 'user';
export function reasonSource(chosen: string, suggested: string | null): ReasonSource {
  if (!suggested) return 'user';
  return chosen === suggested ? 'auto' : 'changed';
}

// "신규 품목·시험 대응 / 알렌시캡슐 / 메모" — 알림·엑셀용 한 줄 설명
export function describeReason(v: ReasonInput): string {
  return [v.purchase_reason ? reasonLabel(v.purchase_reason) : '', v.linked_item, v.reason]
    .map(s => s?.trim()).filter(Boolean).join(' / ');
}

// ── 연말 집계 ──
export interface ReasonStatRow {
  receiving_date: string;
  total_price: number | null;
  purchase_requests: { purchase_reason: string | null; reason_source: string | null } | null;
}

export function summarizeReasons(all: ReasonStatRow[], year: number) {
  const years = [...new Set([year, ...all.map(r => Number(r.receiving_date.slice(0, 4)))])].sort((a, b) => b - a);
  const rows = all.filter(r => r.receiving_date.startsWith(`${year}-`));
  const total = { count: rows.length, amount: rows.reduce((s, r) => s + (r.total_price || 0), 0) };

  const groupNames = [...new Set<string>(PURCHASE_REASONS.map(r => r.group)), UNCLASSIFIED];
  const codeOf = (r: ReasonStatRow) => r.purchase_requests?.purchase_reason || null;
  const groupOf = (code: string | null) => (code ? findReason(code)?.group ?? '기타' : UNCLASSIFIED);

  const sum = (list: ReasonStatRow[]) => {
    const amount = list.reduce((s, r) => s + (r.total_price || 0), 0);
    return { count: list.length, amount, share: total.amount ? amount / total.amount : 0 };
  };

  // 목록에서 빠진 옛 코드가 남아 있어도 합계가 맞도록 데이터에 있는 코드도 포함한다
  const codes = [...new Set<string | null>([
    ...PURCHASE_REASONS.filter(r => !r.hidden).map(r => r.code),
    ...rows.map(codeOf).filter(Boolean),
    null,
  ])];
  const reasons = codes.map(code => ({
    code, label: reasonLabel(code), group: groupOf(code), ...sum(rows.filter(r => codeOf(r) === code)),
  }));
  const groups = groupNames.map(name => ({ name, ...sum(rows.filter(r => groupOf(codeOf(r)) === name)) }));
  const monthly = Array.from({ length: 12 }, (_, i) => {
    const inMonth = rows.filter(r => Number(r.receiving_date.slice(5, 7)) === i + 1);
    const amounts = Object.fromEntries(
      groupNames.map(name => [name, sum(inMonth.filter(r => groupOf(codeOf(r)) === name)).amount])
    );
    return { label: `${i + 1}월`, count: inMonth.length, total: sum(inMonth).amount, amounts };
  });
  const bySource = (s: ReasonSource) => rows.filter(r => r.purchase_requests?.reason_source === s).length;

  return { year, years, total, reasons, groups, monthly, auto: { kept: bySource('auto'), changed: bySource('changed') } };
}
