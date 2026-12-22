'use client';

import { useEffect, useState } from 'react';
import { PieChart } from 'lucide-react';
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Legend } from 'recharts';
import type { summarizeReasons } from '@/lib/purchaseReasons';

type Stats = ReturnType<typeof summarizeReasons>;

const GROUP_COLORS: Record<string, string> = {
  '정상 운영': '#10b981', '손실성': '#ef4444', '확장·변경': '#3b82f6', '기타': '#a78bfa', '미분류': '#cbd5e1',
};
const won = (v: number) => `₩${v.toLocaleString()}`;
const pct = (v: number) => `${(v * 100).toFixed(1)}%`;

export default function ReasonStatsTab() {
  const [year, setYear] = useState(new Date().getFullYear());
  const [stats, setStats] = useState<Stats | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let stale = false;
    setError('');
    fetch(`/api/stats/purchase-reasons?year=${year}`)
      .then(async r => { const d = await r.json(); if (!r.ok) throw new Error(d.error); return d; })
      .then(d => { if (!stale) setStats(d); })
      .catch(e => { if (!stale) setError(e.message || '집계 조회 실패'); });
    return () => { stale = true; };
  }, [year]);

  if (error) return <div className="p-3 rounded-lg text-sm bg-red-100 text-red-800">{error}</div>;
  if (!stats) return <div className="bg-white rounded-xl p-12 text-center text-gray-400">로딩 중...</div>;

  const th = 'px-4 py-2.5';
  const Dot = ({ g }: { g: string }) => (
    <span className="inline-block w-2.5 h-2.5 rounded-sm mr-2" style={{ background: GROUP_COLORS[g] }} />
  );

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <h2 className="text-lg font-bold text-gray-900 flex items-center gap-2">
          <PieChart className="w-5 h-5" /> 구매 사유별 집계
        </h2>
        <select aria-label="연도" value={year} onChange={e => setYear(Number(e.target.value))}
          className="px-3 py-1.5 border border-gray-300 rounded-lg text-sm bg-white">
          {stats.years.map(y => <option key={y} value={y}>{y}년</option>)}
        </select>
      </div>
      <p className="text-sm text-gray-600">
        {stats.year}년 입고 <b>{stats.total.count}건 · {won(stats.total.amount)}</b> (입고일·입고 금액 기준)
        <span className="text-gray-400"> · 자동 선택 {stats.auto.kept + stats.auto.changed}건 중 신청자가 변경 {stats.auto.changed}건</span>
      </p>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
        <div className="bg-white rounded-xl border border-gray-200 overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 text-xs text-gray-600 border-b">
              <tr><th className={`${th} text-left`}>대분류</th><th className={`${th} text-right`}>건수</th>
                <th className={`${th} text-right`}>금액</th><th className={`${th} text-right`}>비중</th></tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {stats.groups.map(g => (
                <tr key={g.name}>
                  <td className={`${th} font-medium whitespace-nowrap`}><Dot g={g.name} />{g.name}</td>
                  <td className={`${th} text-right`}>{g.count}</td>
                  <td className={`${th} text-right font-semibold`}>{won(g.amount)}</td>
                  <td className={`${th} text-right text-gray-500`}>{pct(g.share)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="bg-white rounded-xl border border-gray-200 overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 text-xs text-gray-600 border-b">
              <tr><th className={`${th} text-left`}>구매 사유</th><th className={`${th} text-right`}>건수</th>
                <th className={`${th} text-right`}>금액</th><th className={`${th} text-right`}>비중</th></tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {stats.reasons.map(r => (
                <tr key={r.code ?? 'none'}>
                  <td className={`${th} font-medium whitespace-nowrap`}><Dot g={r.group} />{r.label}</td>
                  <td className={`${th} text-right`}>{r.count}</td>
                  <td className={`${th} text-right font-semibold`}>{won(r.amount)}</td>
                  <td className={`${th} text-right text-gray-500`}>{pct(r.share)}</td>
                </tr>
              ))}
              <tr className="bg-gray-50 font-bold">
                <td className={th}>합계</td><td className={`${th} text-right`}>{stats.total.count}</td>
                <td className={`${th} text-right text-blue-700`}>{won(stats.total.amount)}</td><td />
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <div className="bg-white rounded-xl p-4 border border-gray-200">
        <h3 className="text-sm font-semibold text-gray-700 mb-4">{stats.year}년 월별 추이</h3>
        <ResponsiveContainer width="100%" height={240}>
          <BarChart data={stats.monthly.map(m => ({ label: m.label, ...m.amounts }))}>
            <CartesianGrid strokeDasharray="3 3" stroke="#f0f0f0" />
            <XAxis dataKey="label" tick={{ fontSize: 11 }} />
            <YAxis tickFormatter={(v: number) => `₩${(v / 10000).toFixed(0)}만`} tick={{ fontSize: 11 }} width={65} />
            <Tooltip formatter={(v: any) => won(Number(v))} />
            <Legend wrapperStyle={{ fontSize: 12 }} />
            {stats.groups.map(g => <Bar key={g.name} dataKey={g.name} stackId="a" isAnimationActive={false} fill={GROUP_COLORS[g.name]} />)}
          </BarChart>
        </ResponsiveContainer>
        <div className="overflow-x-auto mt-4">
          <table className="w-full text-xs">
            <thead className="bg-gray-50 text-gray-600">
              <tr><th className="px-3 py-2 text-left">월</th><th className="px-3 py-2 text-right">건수</th>
                {stats.groups.map(g => <th key={g.name} className="px-3 py-2 text-right whitespace-nowrap">{g.name}</th>)}
                <th className="px-3 py-2 text-right">합계</th></tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {stats.monthly.map(m => (
                <tr key={m.label}>
                  <td className="px-3 py-1.5">{m.label}</td><td className="px-3 py-1.5 text-right">{m.count}</td>
                  {stats.groups.map(g => (
                    <td key={g.name} className="px-3 py-1.5 text-right">{m.amounts[g.name] ? won(m.amounts[g.name]) : '-'}</td>
                  ))}
                  <td className="px-3 py-1.5 text-right font-semibold">{won(m.total)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
