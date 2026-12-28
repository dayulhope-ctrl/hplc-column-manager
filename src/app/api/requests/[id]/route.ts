import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth';
import { createServerClient } from '@/lib/supabase';
import { validateReason, reasonEditState } from '@/lib/purchaseReasons';

// 각 처리를 할 수 있는 현재 상태. 입고된 건을 되돌려 원자료를 고치는 우회를 막는다.
const REQUIRED_STATUS: Record<string, string> = {
  approve: 'pending', reject: 'pending', order: 'approved', receive: 'ordered', cancel_order: 'ordered',
};

// 구매 사유 변경 이력 - 관리자만
export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  try {
    await requireAdmin();
    const { data, error } = await createServerClient()
      .from('activity_logs')
      .select('actor, created_at, details')
      .eq('target_id', params.id)
      .eq('action', 'change_purchase_reason')
      .order('created_at', { ascending: false });
    if (error) throw error;
    return NextResponse.json({
      history: (data || []).map(l => ({ at: l.created_at, actor: l.actor, before: l.details.before, after: l.details.after })),
    });
  } catch (e: any) {
    if (e.message?.includes('관리자')) {
      return NextResponse.json({ error: e.message }, { status: 403 });
    }
    return NextResponse.json({ error: '조회 실패' }, { status: 500 });
  }
}

// 구매 요청 처리 (승인/거부/발주/입고) - 관리자만
export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const admin = await requireAdmin();
    const body = await req.json();
    const { action, notes, unit_price, receiving_date, quantity } = body;

    if (!['approve', 'reject', 'order', 'receive', 'cancel_order', 'update_reason'].includes(action)) {
      return NextResponse.json({ error: '잘못된 액션' }, { status: 400 });
    }

    const sb = createServerClient();

    // 요청 조회
    const { data: request, error: reqError } = await sb
      .from('purchase_requests')
      .select('*, column_models(*)')
      .eq('id', params.id)
      .single();

    if (reqError || !request) {
      return NextResponse.json({ error: '요청을 찾을 수 없습니다' }, { status: 404 });
    }

    // 구매 사유 수정 (관리자만, 발주 전까지. 변경 이력은 DB 함수가 함께 남긴다)
    if (action === 'update_reason') {
      const editState = reasonEditState(request);
      if (editState === 'locked') {
        return NextResponse.json({ error: '발주 이후에는 구매 사유를 수정할 수 없습니다' }, { status: 409 });
      }
      const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '') || null;
      const next = {
        purchase_reason: text(body.purchase_reason),
        linked_item: text(body.linked_item),
        // 과거 건을 분류할 때 이미 적혀 있던 메모는 그대로 둔다
        reason: (editState === 'classify' && request.reason) || text(body.reason),
      };
      const reasonError = validateReason(next);
      if (reasonError) return NextResponse.json({ error: reasonError }, { status: 400 });
      const { error: changeError } = await sb.rpc('change_purchase_reason', {
        req_id: params.id,
        new_code: next.purchase_reason,
        new_item: next.linked_item,
        new_memo: next.reason,
        changed_by: admin.username,
      });
      if (changeError) throw changeError;
      return NextResponse.json({ ok: true });
    }

    if (request.status !== REQUIRED_STATUS[action]) {
      return NextResponse.json({ error: '이미 처리된 요청입니다. 새로고침 후 확인해주세요' }, { status: 409 });
    }

    // 사유 없이는 발주할 수 없다 (기능 추가 전에 들어온 요청 포함)
    if (action === 'order' && !request.purchase_reason) {
      return NextResponse.json({ error: '구매 사유를 먼저 선택해주세요' }, { status: 400 });
    }

    const updateData: any = {
      reviewed_by: admin.username,
      reviewed_at: new Date().toISOString(),
      review_notes: notes || null,
    };

    if (action === 'approve') {
      updateData.status = 'approved';
      // draft 칼럼이면 대시보드에 공개 + 구매 승인 상태 설정
      await sb
        .from('column_models')
        .update({ purchase_status: '구매 승인', is_draft: false })
        .eq('id', request.column_model_id);
    } else if (action === 'reject') {
      updateData.status = 'rejected';
      const col = request.column_models;
      if (col?.is_draft) {
        // draft 칼럼이면 삭제 (요청으로 만들어진 임시 칼럼)
        await sb
          .from('column_models')
          .delete()
          .eq('id', request.column_model_id);
      } else {
        // 기존 칼럼이면 상태만 초기화 → 대시보드 "구매 필요"로 복귀
        await sb
          .from('column_models')
          .update({ purchase_status: null })
          .eq('id', request.column_model_id);
      }
    } else if (action === 'order') {
      updateData.status = 'ordered';
      updateData.ordered_at = new Date().toISOString();
      // 장바구니에서 수정된 수량/단가 반영
      const finalQuantity = quantity ?? request.quantity;
      if (quantity !== undefined) updateData.quantity = finalQuantity;
      // 칼럼 발주 상태 업데이트
      const colUpdate: any = {
        purchase_status: '발주 완료',
        purchase_quantity: finalQuantity,
        order_date: new Date().toISOString().split('T')[0],
      };
      if (unit_price !== undefined && unit_price > 0) colUpdate.unit_price = unit_price;
      await sb
        .from('column_models')
        .update(colUpdate)
        .eq('id', request.column_model_id);
    } else if (action === 'receive') {
      updateData.status = 'received';
      updateData.received_at = new Date().toISOString();

      const col = request.column_models;
      const finalUnitPrice = unit_price ?? col?.unit_price ?? 0;
      const finalReceivingDate = receiving_date ?? new Date().toISOString().split('T')[0];

      // 재고 원자적 증가 (RPC 사용 - race condition 방지)
      const { error: rpcError } = await sb.rpc('increment_column_stock', {
        col_id: request.column_model_id,
        qty: request.quantity,
      });
      if (rpcError) throw rpcError;

      // 발주 상태 초기화
      await sb
        .from('column_models')
        .update({
          purchase_status: null,
          purchase_quantity: null,
          order_date: null,
        })
        .eq('id', request.column_model_id);

      // 입고 기록 생성
      await sb.from('receiving_records').insert({
        column_model_id: request.column_model_id,
        purchase_request_id: request.id,
        order_date: col?.order_date,
        kep_code: col?.kep_code,
        model_name: col?.model_name,
        cat_no: col?.cat_no,
        size: col?.size,
        particle_size: col?.particle_size,
        quantity: request.quantity,
        unit_price: finalUnitPrice,
        total_price: finalUnitPrice * request.quantity,
        receiving_date: finalReceivingDate,
        received_by: admin.username,
      });
    }

    if (action === 'cancel_order') {
      updateData.status = 'approved';
      updateData.ordered_at = null;
      // 칼럼 발주 취소 → '구매 승인' 상태로 복귀 (장바구니에 다시 표시됨)
      await sb
        .from('column_models')
        .update({ purchase_status: '구매 승인', purchase_quantity: null, order_date: null })
        .eq('id', request.column_model_id);
    }

    const { data, error } = await sb
      .from('purchase_requests')
      .update(updateData)
      .eq('id', params.id)
      .select('*, column_models(*)')
      .single();

    if (error) throw error;

    await sb.from('activity_logs').insert({
      actor: admin.username,
      actor_type: 'admin',
      action: `request_${action}`,
      target_type: 'purchase_request',
      target_id: params.id,
      details: { notes },
    });

    return NextResponse.json({ request: data });
  } catch (e: any) {
    if (e.message?.includes('관리자')) {
      return NextResponse.json({ error: e.message }, { status: 403 });
    }
    console.error('Request PATCH error:', e);
    return NextResponse.json({ error: '처리 실패: ' + e.message }, { status: 500 });
  }
}

// 구매 요청 취소 (관리자)
export async function DELETE(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const admin = await requireAdmin();
    const sb = createServerClient();

    // 발주·입고된 요청은 원자료이므로 삭제할 수 없다 (화면과 같은 규칙)
    const { data: target } = await sb.from('purchase_requests').select('status').eq('id', params.id).maybeSingle();
    if (target && ['ordered', 'received'].includes(target.status)) {
      return NextResponse.json({ error: '발주·입고된 요청은 삭제할 수 없습니다' }, { status: 409 });
    }

    const { error } = await sb
      .from('purchase_requests')
      .delete()
      .eq('id', params.id);

    if (error) throw error;

    await sb.from('activity_logs').insert({
      actor: admin.username,
      actor_type: 'admin',
      action: 'delete_request',
      target_type: 'purchase_request',
      target_id: params.id,
    });

    return NextResponse.json({ ok: true });
  } catch (e: any) {
    if (e.message?.includes('관리자')) {
      return NextResponse.json({ error: e.message }, { status: 403 });
    }
    return NextResponse.json({ error: '삭제 실패' }, { status: 500 });
  }
}
