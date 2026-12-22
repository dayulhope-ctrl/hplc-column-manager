import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { createServerClient } from '@/lib/supabase';
import { sendTelegramMessage } from '@/lib/telegram';
import { validateReason, suggestReason, reasonSource, describeReason } from '@/lib/purchaseReasons';

// 구매 요청 목록 (게스트/팀원/관리자 모두 조회 가능)
export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const status = searchParams.get('status'); // pending, approved, all
    
    const sb = createServerClient();
    let query = sb
      .from('purchase_requests')
      .select('*, column_models(*)')
      .order('created_at', { ascending: false });

    if (status && status !== 'all') {
      query = query.eq('status', status);
    }

    const { data, error } = await query;
    if (error) throw error;

    return NextResponse.json({ requests: data || [] });
  } catch (e: any) {
    if (e.message?.includes('로그인')) {
      return NextResponse.json({ error: e.message }, { status: 401 });
    }
    console.error('Requests GET error:', e);
    return NextResponse.json({ error: '조회 실패' }, { status: 500 });
  }
}

// 구매 요청 생성 (게스트/팀원/관리자)
export async function POST(req: NextRequest) {
  try {
    const session = await getSession(); // null이면 게스트
    const body = await req.json();

    // 구매 사유 확인 — 신규 칼럼을 만들기 전에 먼저 거절한다
    const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '') || null;
    const reasonInput = {
      purchase_reason: text(body.purchase_reason),
      linked_item: text(body.linked_item),
      reason: text(body.reason),
    };
    const reasonError = validateReason(reasonInput);
    if (reasonError) {
      return NextResponse.json({ error: reasonError }, { status: 400 });
    }

    const sb = createServerClient();

    // column_model_id 없고 cat_no 있으면 기존 칼럼 조회 or 신규 생성
    let columnModelId = body.column_model_id;
    if (!columnModelId && body.cat_no) {
      const { data: existing } = await sb
        .from('column_models')
        .select('id')
        .eq('cat_no', body.cat_no.trim())
        .maybeSingle();

      if (existing) {
        columnModelId = existing.id;
      } else if (body.model_name) {
        const { data: newCol, error: colErr } = await sb
          .from('column_models')
          .insert({
            model_name: body.model_name.trim(),
            cat_no: body.cat_no.trim(),
            size: body.size || null,
            particle_size: body.particle_size ? parseFloat(body.particle_size) : null,
            total_stock: 0,
            min_safety_stock: 2,
            unit_price: 0,
            is_draft: true, // 승인 전까지 대시보드에 숨김
          })
          .select('id')
          .single();
        if (colErr) throw colErr;
        columnModelId = newCol.id;
      }
    }

    if (!columnModelId || !body.quantity) {
      return NextResponse.json({ error: '필수 항목이 누락되었습니다 (칼럼 또는 수량)' }, { status: 400 });
    }

    // 자동 선택 여부는 화면 값을 믿지 않고 지금 재고로 서버가 판단한다
    const { data: stock } = await sb
      .from('column_models')
      .select('total_stock, min_safety_stock, is_draft')
      .eq('id', columnModelId)
      .maybeSingle();

    // 요청자: 폼에서 지정한 값 우선, 없으면 세션 기반, 그것도 없으면 '익명'
    const sessionName = session
      ? (session.type === 'admin' ? (session as any).username : (session as any).user_name)
      : null;
    const requestedBy = body.requester_name?.trim() || sessionName || '익명';

    const department = session?.type === 'user'
      ? (session as any).department
      : null;

    // 관리자가 장바구니에서 직접 발주하는 경우 → 'ordered' 상태로 바로 생성
    const isAdmin = session?.type === 'admin';
    const initialStatus = (isAdmin && body.initial_status === 'ordered') ? 'ordered' : 'pending';

    const { data, error } = await sb
      .from('purchase_requests')
      .insert({
        column_model_id: columnModelId,
        requested_by: requestedBy,
        department: department,
        quantity: body.quantity,
        ...reasonInput,
        reason_source: reasonSource(reasonInput.purchase_reason!, suggestReason(stock)),
        urgency: body.urgency || 'normal',
        status: initialStatus,
        is_admin_direct: initialStatus === 'ordered',
        ...(initialStatus === 'ordered' ? {
          reviewed_by: (session as any)?.username,
          reviewed_at: new Date().toISOString(),
          ordered_at: new Date().toISOString(),
        } : {}),
      })
      .select('*, column_models(*)')
      .single();

    if (error) throw error;

    // 발주 상태로 생성 시 칼럼 purchase_status 업데이트
    if (initialStatus === 'ordered') {
      await sb.from('column_models').update({
        purchase_status: '발주 완료',
        purchase_quantity: body.quantity,
        order_date: new Date().toISOString().split('T')[0],
      }).eq('id', columnModelId);
    }

    await sb.from('activity_logs').insert({
      actor: requestedBy,
      actor_type: session?.type ?? 'guest',
      action: initialStatus === 'ordered' ? 'direct_order' : 'create_purchase_request',
      target_type: 'purchase_request',
      target_id: data.id,
      details: {
        column: data.column_models?.model_name,
        quantity: body.quantity,
      },
    });

    // ── 텔레그램 알림 (팀원 구매요청 시에만, 관리자 직접 발주 제외) ──
    if (initialStatus === 'pending') {
      const now = new Date().toLocaleString('ko-KR', { timeZone: 'Asia/Seoul' });
      await sendTelegramMessage(
        `🛒 <b>새 구매요청이 접수되었습니다</b>\n\n` +
        `📦 칼럼: ${data.column_models?.model_name || '-'}\n` +
        `🗒️ Cat. No: ${data.column_models?.cat_no || '-'}\n` +
        `👤 요청자: ${requestedBy}\n` +
        `📊 수량: ${body.quantity}개\n` +
        `📝 사유: ${describeReason(reasonInput)}\n` +
        `⏰ 시간: ${now}`
      );
    }

    return NextResponse.json({ request: data });
  } catch (e: any) {
    if (e.message?.includes('로그인')) {
      return NextResponse.json({ error: e.message }, { status: 401 });
    }
    console.error('Request POST error:', e);
    return NextResponse.json({ error: '요청 생성 실패: ' + e.message }, { status: 500 });
  }
}
