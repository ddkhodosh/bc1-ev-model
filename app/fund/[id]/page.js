'use client';

import { useState, useEffect, useCallback, useMemo } from 'react';
import { useRouter, useParams } from 'next/navigation';
import { runMini, calcIRR, fmtD, fmtPct, fmtM } from '@/lib/engine';
import { DEFAULT_INPUTS } from '@/lib/defaults';
import Nav from '@/components/Nav';

export default function FundPage() {
  const router = useRouter();
  const params = useParams();
  const fundId = params.id;

  const [fund, setFund] = useState(null);
  const [allProjects, setAllProjects] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [showAddDeal, setShowAddDeal] = useState(false);

  const load = useCallback(async () => {
    try {
      const [fundRes, projRes] = await Promise.all([
        fetch(`/api/funds/${fundId}`),
        fetch('/api/projects'),
      ]);
      if (!fundRes.ok) { router.push('/funds'); return; }
      const fundData = await fundRes.json();
      const projData = await projRes.json();
      setFund(fundData);
      setAllProjects(projData);
    } catch (e) {
      console.error(e);
    } finally {
      setLoading(false);
    }
  }, [fundId, router]);

  useEffect(() => { load(); }, [load]);

  const updateField = async (field, value) => {
    setFund(prev => ({ ...prev, [field]: value }));
    setSaving(true);
    await fetch(`/api/funds/${fundId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ [field]: value }),
    });
    setSaving(false);
  };

  const addDeal = async (projectId) => {
    await fetch(`/api/funds/${fundId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ addProject: projectId }),
    });
    setShowAddDeal(false);
    load();
  };

  const removeDeal = async (projectId) => {
    if (!confirm('Remove this project from the fund?')) return;
    await fetch(`/api/funds/${fundId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ removeProject: projectId }),
    });
    load();
  };

  // Compute portfolio rollup from included projects
  const rollup = useMemo(() => {
    if (!fund?.projects?.length) return null;

    const deals = fund.projects.map(p => {
      const inputs = { ...DEFAULT_INPUTS, ...(p.inputs || {}) };
      const m = runMini(inputs);
      return { ...p, inputs, m };
    });

    const totalEq = deals.reduce((s, d) => s + d.m.eq, 0);
    const totalDebt = deals.reduce((s, d) => s + d.m.debt, 0);
    const totalCost = deals.reduce((s, d) => s + d.m.cost, 0);
    const totalChargers = deals.reduce((s, d) => s + d.m.tc, 0);
    const totalYr1Rev = deals.reduce((s, d) => s + d.m.yr1Rev, 0);
    const totalYr1EB = deals.reduce((s, d) => s + d.m.yr1EB, 0);

    // Weighted average IRR
    const weightedIRR = totalEq > 0
      ? deals.reduce((s, d) => s + d.m.irr * d.m.eq, 0) / totalEq
      : 0;

    // Fund-level IRR with deployment timing
    const maxYrs = Math.max(...deals.map(d => d.inputs.operationalLife));
    const fundCFs = Array.from({ length: maxYrs + 1 }, (_, yr) =>
      deals.reduce((s, d) => s + (d.m.cfs[yr] || 0), 0)
    );
    const fundIRR = calcIRR(fundCFs, 0.08);

    // LP economics
    const targetRaise = Number(fund.target_raise) || 10000000;
    const carry = Number(fund.carry) || 0.20;
    const hurdle = Number(fund.hurdle) || 0.08;
    const mgmtFee = Number(fund.mgmt_fee) || 0.02;
    const gpCommit = Number(fund.gp_commit) || 0.02;
    const totalDistributions = deals.reduce((s, d) => s + Math.max(0, d.m.totalEB), 0);
    const lpCommit = targetRaise * (1 - gpCommit);
    const gpCommitAmt = targetRaise * gpCommit;
    const mgmtFeeTotal = targetRaise * mgmtFee * maxYrs;
    const totalReturn = totalDistributions - mgmtFeeTotal - Number(fund.fund_expenses || 0);
    const lpMOIC = lpCommit > 0 ? (lpCommit + totalReturn * (1 - carry)) / lpCommit : 0;

    // Concentration
    const concMax = Number(fund.concentration_max) || 0.35;
    const concentrationBreaches = deals.filter(d => totalEq > 0 && d.m.eq / totalEq > concMax);

    return {
      deals, totalEq, totalDebt, totalCost, totalChargers,
      totalYr1Rev, totalYr1EB, weightedIRR, fundIRR,
      lpMOIC, totalReturn, mgmtFeeTotal, lpCommit, gpCommitAmt,
      concentrationBreaches, maxYrs,
    };
  }, [fund]);

  const includedIds = new Set((fund?.projects || []).map(p => p.id));
  const availableProjects = allProjects.filter(p => !includedIds.has(p.id));

  if (loading) return (
    <div className="min-h-screen">
      <Nav active="funds" />
      <div className="text-center py-20 text-bc-t3">Loading fund...</div>
    </div>
  );
  if (!fund) return null;

  return (
    <div className="min-h-screen">
      <Nav active="funds" />

      {/* Fund Header */}
      <div className="bg-white border-b border-bc-borderLight px-8 py-3">
        <div className="max-w-6xl mx-auto flex items-center justify-between">
          <div className="flex items-center gap-4">
            <button onClick={() => router.push('/funds')} className="text-bc-t3 hover:text-bc-text text-sm">← Funds</button>
            <div className="w-px h-5 bg-bc-borderLight" />
            <input value={fund.name} onChange={e => updateField('name', e.target.value)}
              className="text-lg font-semibold bg-transparent border-none outline-none" placeholder="Fund name" />
          </div>
          <div className="text-xs text-bc-t4">
            {saving ? <span className="text-bc-blue">Saving...</span> : `${fund.projects?.length || 0} deals`}
          </div>
        </div>
      </div>

      <div className="max-w-6xl mx-auto px-8 py-8 space-y-6">
        {/* Key Metrics */}
        {rollup && (
          <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
            {[
              { label: 'Fund IRR', value: fmtPct(rollup.fundIRR), color: rollup.fundIRR >= 0.08 ? 'text-bc-pos' : 'text-bc-neg' },
              { label: 'Total Equity', value: fmtD(rollup.totalEq) },
              { label: 'LP MOIC', value: `${rollup.lpMOIC.toFixed(2)}x`, color: rollup.lpMOIC >= 1.5 ? 'text-bc-pos' : '' },
              { label: 'Chargers', value: rollup.totalChargers },
              { label: 'Yr 1 Revenue', value: fmtD(rollup.totalYr1Rev) },
            ].map(m => (
              <div key={m.label} className="bg-white rounded-xl border border-bc-borderLight p-4">
                <div className="text-[10px] text-bc-t4 uppercase tracking-wider">{m.label}</div>
                <div className={`text-2xl font-bold tracking-tight mt-1 ${m.color || ''}`}>{m.value}</div>
              </div>
            ))}
          </div>
        )}

        {/* Fund Economics */}
        <div className="bg-white rounded-2xl border border-bc-borderLight p-6">
          <h2 className="text-sm font-semibold text-bc-t2 uppercase tracking-wider mb-4">Fund Economics</h2>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            {[
              { label: 'Target Raise', field: 'target_raise', prefix: '$', step: 500000 },
              { label: 'Management Fee', field: 'mgmt_fee', suffix: '%', mult: 100, step: 0.25 },
              { label: 'Carry', field: 'carry', suffix: '%', mult: 100, step: 1 },
              { label: 'Hurdle Rate', field: 'hurdle', suffix: '%', mult: 100, step: 0.5 },
              { label: 'GP Commit', field: 'gp_commit', suffix: '%', mult: 100, step: 0.5 },
              { label: 'Fund Expenses', field: 'fund_expenses', prefix: '$', step: 10000 },
              { label: 'Max Concentration', field: 'concentration_max', suffix: '%', mult: 100, step: 5 },
              { label: 'Target IRR', field: 'target_irr', suffix: '%', mult: 100, step: 0.5 },
            ].map(f => (
              <div key={f.field}>
                <label className="block text-xs text-bc-t3 mb-1">{f.label}</label>
                <div className="flex items-center gap-1">
                  {f.prefix && <span className="text-xs text-bc-t3">{f.prefix}</span>}
                  <input
                    type="number"
                    value={f.mult ? ((Number(fund[f.field]) || 0) * f.mult).toFixed(1) : (Number(fund[f.field]) || 0)}
                    onChange={e => updateField(f.field, f.mult ? parseFloat(e.target.value) / f.mult : parseFloat(e.target.value))}
                    step={f.step}
                    className="w-full px-3 py-2 rounded-lg border border-bc-borderLight bg-bc-bg text-sm text-right focus:outline-none focus:ring-2 focus:ring-bc-blue/30"
                  />
                  {f.suffix && <span className="text-xs text-bc-t3">{f.suffix}</span>}
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Deals Table */}
        <div className="bg-white rounded-2xl border border-bc-borderLight p-6">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-sm font-semibold text-bc-t2 uppercase tracking-wider">Included Deals</h2>
            <button onClick={() => setShowAddDeal(true)}
              className="px-4 py-2 bg-bc-blue text-white text-xs font-semibold rounded-lg hover:opacity-90">
              + Add Deal
            </button>
          </div>

          {(!fund.projects || fund.projects.length === 0) ? (
            <div className="text-center py-12 text-bc-t3">
              <p className="text-lg mb-2">No deals in this fund yet</p>
              <p className="text-sm">Add projects from your Projects dashboard to build the portfolio</p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-bc-borderLight">
                    {['Project', 'Chargers', 'Investment', 'Equity', 'IRR', 'NPV', 'DSCR', 'Yr 1 Rev', 'Yr 1 EBITDA', 'Margin', ''].map(h => (
                      <th key={h} className="text-[10px] text-bc-t4 uppercase tracking-wider font-medium text-left px-3 py-2">{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rollup?.deals.map(d => (
                    <tr key={d.id} className="border-b border-bc-borderLight hover:bg-bc-bg/50 cursor-pointer"
                      onClick={() => router.push(`/project/${d.id}`)}>
                      <td className="px-3 py-3 font-medium text-bc-blue">{d.name}</td>
                      <td className="px-3 py-3">{d.m.tc}</td>
                      <td className="px-3 py-3">{fmtD(d.m.cost)}</td>
                      <td className="px-3 py-3">{fmtD(d.m.eq)}</td>
                      <td className={`px-3 py-3 font-semibold ${d.m.irr >= 0.08 ? 'text-bc-pos' : d.m.irr >= 0.04 ? '' : 'text-bc-neg'}`}>{fmtPct(d.m.irr)}</td>
                      <td className={`px-3 py-3 ${d.m.npv >= 0 ? 'text-bc-pos' : 'text-bc-neg'}`}>{fmtD(d.m.npv)}</td>
                      <td className="px-3 py-3">{d.m.avgDSCR.toFixed(2)}x</td>
                      <td className="px-3 py-3">{fmtD(d.m.yr1Rev)}</td>
                      <td className="px-3 py-3">{fmtD(d.m.yr1EB)}</td>
                      <td className="px-3 py-3">{fmtPct(d.m.ebMargin)}</td>
                      <td className="px-3 py-3">
                        <button onClick={(e) => { e.stopPropagation(); removeDeal(d.id); }}
                          className="text-bc-t4 hover:text-bc-neg text-xs">Remove</button>
                      </td>
                    </tr>
                  ))}
                  {/* Totals Row */}
                  {rollup && (
                    <tr className="bg-bc-bg font-semibold">
                      <td className="px-3 py-3">Portfolio Total</td>
                      <td className="px-3 py-3">{rollup.totalChargers}</td>
                      <td className="px-3 py-3">{fmtD(rollup.totalCost)}</td>
                      <td className="px-3 py-3">{fmtD(rollup.totalEq)}</td>
                      <td className="px-3 py-3 text-bc-blue">{fmtPct(rollup.weightedIRR)}</td>
                      <td className="px-3 py-3" />
                      <td className="px-3 py-3" />
                      <td className="px-3 py-3">{fmtD(rollup.totalYr1Rev)}</td>
                      <td className="px-3 py-3">{fmtD(rollup.totalYr1EB)}</td>
                      <td className="px-3 py-3">{rollup.totalYr1Rev > 0 ? fmtPct(rollup.totalYr1EB / rollup.totalYr1Rev) : '—'}</td>
                      <td />
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          )}

          {/* Concentration Warnings */}
          {rollup?.concentrationBreaches.length > 0 && (
            <div className="mt-4 p-3 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-800">
              ⚠ Concentration limit ({(Number(fund.concentration_max) * 100).toFixed(0)}%) exceeded by: {rollup.concentrationBreaches.map(d => d.name).join(', ')}
            </div>
          )}
        </div>
      </div>

      {/* Add Deal Modal */}
      {showAddDeal && (
        <div className="fixed inset-0 bg-black/30 backdrop-blur-sm z-50 flex items-center justify-center" onClick={() => setShowAddDeal(false)}>
          <div className="bg-white rounded-2xl shadow-2xl p-8 w-full max-w-lg max-h-[80vh] overflow-y-auto" onClick={e => e.stopPropagation()}>
            <h2 className="text-xl font-bold mb-4">Add Deal to Fund</h2>
            {availableProjects.length === 0 ? (
              <div className="text-center py-8 text-bc-t3">
                <p>All projects are already in this fund, or no projects exist yet.</p>
                <button onClick={() => router.push('/')} className="mt-4 px-4 py-2 bg-bc-blue text-white rounded-lg text-sm font-semibold">Go to Projects</button>
              </div>
            ) : (
              <div className="space-y-2">
                {availableProjects.map(p => {
                  let m = null;
                  try { m = runMini({ ...DEFAULT_INPUTS, ...(p.inputs || {}) }); } catch (e) {}
                  return (
                    <button key={p.id} onClick={() => addDeal(p.id)}
                      className="w-full text-left p-4 rounded-xl border border-bc-borderLight hover:border-bc-blue/30 hover:bg-bc-blueSoft/30 transition-all">
                      <div className="flex justify-between items-start">
                        <div>
                          <div className="font-semibold">{p.name}</div>
                          <div className="text-xs text-bc-t3">{p.description || p.site_name || '—'}</div>
                        </div>
                        {m && (
                          <div className="text-right text-xs">
                            <div className={`font-semibold ${m.irr >= 0.08 ? 'text-bc-pos' : ''}`}>{fmtPct(m.irr)} IRR</div>
                            <div className="text-bc-t3">{m.tc} chargers</div>
                          </div>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
