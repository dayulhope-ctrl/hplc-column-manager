import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth';
import { createServerClient } from '@/lib/supabase';
import { summarizeReasons, ReasonStatRow } from '@/lib/purchaseReasons';

export const dynamic = 'force-dynamic';

// 구매 사유별 집계 (읽기 전용). 예산 소진 현황과 같은 기준: 입고일·입고 금액.
export async function GET(req: NextRequest) {
  try {
    await requireAdmin();
    const y = new URL(req.url).searchParams.get('year');
    if (y && !/^\d{4}$/.test(y)) return NextResponse.json({ error: '연도 형식이 올바르지 않습니다' }, { status: 400 });
    const year = y ? Number(y) : new Date().getFullYear();

    const { data, error } = await createServerClient()
      .from('receiving_records')
      .select('receiving_date, total_price, purchase_requests(purchase_reason, reason_source)');
    if (error) throw error;

    return NextResponse.json(summarizeReasons((data || []) as ReasonStatRow[], year));
  } catch (e: any) {
    if (e.message?.includes('관리자')) return NextResponse.json({ error: e.message }, { status: 403 });
    console.error('Purchase reason stats error:', e);
    return NextResponse.json({ error: '집계 조회 실패' }, { status: 500 });
  }
}
