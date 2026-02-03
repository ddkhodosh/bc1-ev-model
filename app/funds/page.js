'use client';

import { useState, useEffect, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import Nav from '@/components/Nav';

export default function FundsDashboard() {
  const router = useRouter();
  const [funds, setFunds] = useState([]);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState('');
  const [newThesis, setNewThesis] = useState('');

  const fetchFunds = useCallback(async () => {
    try {
      const res = await fetch('/api/funds');
      const data = await res.json();
      setFunds(data);
    } catch (e) {
      console.error('Failed to fetch funds:', e);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { fetchFunds(); }, [fetchFunds]);

  const createFund = async () => {
    const res = await fetch('/api/funds', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: newName.trim() || 'New Fund', thesis: newThesis }),
    });
    const fund = await res.json();
    setCreating(false);
    setNewName('');
    setNewThesis('');
    router.push(`/fund/${fund.id}`);
  };

  const deleteFund = async (id, e) => {
    e.stopPropagation();
    if (!confirm('Delete this fund? Projects will not be affected.')) return;
    await fetch(`/api/funds/${id}`, { method: 'DELETE' });
    fetchFunds();
  };

  const fmtM = (v) => {
    const n = Number(v) || 0;
    return n >= 1e6 ? `$${(n / 1e6).toFixed(1)}M` : `$${(n / 1e3).toFixed(0)}K`;
  };

  return (
    <div className="min-h-screen">
      <Nav active="funds" />
      
      <div className="max-w-6xl mx-auto px-8 py-8">
        <div className="flex items-center justify-between mb-8">
          <div>
            <h1 className="text-3xl font-bold tracking-tight">Funds</h1>
            <p className="text-bc-t3 mt-1">Group projects into funds — track portfolio performance and LP economics</p>
          </div>
          <button
            onClick={() => setCreating(true)}
            className="px-5 py-2.5 bg-bc-blue text-white rounded-xl font-semibold text-sm hover:opacity-90 active:scale-95 transition-all shadow-sm"
          >
            + New Fund
          </button>
        </div>

        {/* Create Modal */}
        {creating && (
          <div className="fixed inset-0 bg-black/30 backdrop-blur-sm z-50 flex items-center justify-center" onClick={() => setCreating(false)}>
            <div className="bg-white rounded-2xl shadow-2xl p-8 w-full max-w-md" onClick={e => e.stopPropagation()}>
              <h2 className="text-xl font-bold mb-4">New Fund</h2>
              <div className="space-y-4">
                <div>
                  <label className="block text-xs font-medium text-bc-t3 mb-1">Fund Name</label>
                  <input value={newName} onChange={e => setNewName(e.target.value)} placeholder="e.g. BC1 EV Infrastructure Fund I"
                    className="w-full px-4 py-2.5 rounded-lg border border-bc-borderLight bg-bc-bg text-sm focus:outline-none focus:ring-2 focus:ring-bc-blue/30" autoFocus onKeyDown={e => e.key === 'Enter' && createFund()} />
                </div>
                <div>
                  <label className="block text-xs font-medium text-bc-t3 mb-1">Investment Thesis</label>
                  <textarea value={newThesis} onChange={e => setNewThesis(e.target.value)} placeholder="NYC multifamily EV charging..."
                    className="w-full px-4 py-2.5 rounded-lg border border-bc-borderLight bg-bc-bg text-sm focus:outline-none focus:ring-2 focus:ring-bc-blue/30 resize-none" rows={3} />
                </div>
                <div className="flex gap-3 pt-2">
                  <button onClick={() => setCreating(false)} className="flex-1 px-4 py-2.5 rounded-lg border border-bc-borderLight text-sm font-medium text-bc-t2 hover:bg-bc-bg">Cancel</button>
                  <button onClick={createFund} className="flex-1 px-4 py-2.5 rounded-lg bg-bc-blue text-white text-sm font-semibold hover:opacity-90">Create</button>
                </div>
              </div>
            </div>
          </div>
        )}

        {loading && <div className="text-center py-20 text-bc-t3">Loading funds...</div>}

        {!loading && funds.length === 0 && (
          <div className="text-center py-20">
            <div className="text-5xl mb-4">🏦</div>
            <h2 className="text-xl font-semibold mb-2">No funds yet</h2>
            <p className="text-bc-t3 mb-6">Create a fund to group projects and model LP/GP economics</p>
            <button onClick={() => setCreating(true)} className="px-6 py-3 bg-bc-blue text-white rounded-xl font-semibold hover:opacity-90">+ Create First Fund</button>
          </div>
        )}

        {!loading && funds.length > 0 && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            {funds.map(f => (
              <div key={f.id} onClick={() => router.push(`/fund/${f.id}`)}
                className="bg-white rounded-2xl border border-bc-borderLight p-6 cursor-pointer hover:shadow-lg hover:border-bc-blue/30 transition-all group">
                <div className="flex items-start justify-between mb-4">
                  <div className="flex-1 min-w-0">
                    <h3 className="font-semibold text-base truncate group-hover:text-bc-blue transition-colors">{f.name}</h3>
                    <p className="text-xs text-bc-t3 mt-0.5 truncate">{f.thesis || '—'}</p>
                  </div>
                  <button onClick={(e) => deleteFund(f.id, e)} className="p-1.5 rounded-lg hover:bg-red-50 text-bc-t3 hover:text-bc-neg opacity-0 group-hover:opacity-100 transition-opacity" title="Delete">✕</button>
                </div>
                <div className="grid grid-cols-3 gap-4">
                  <div>
                    <div className="text-[10px] text-bc-t4 uppercase tracking-wider">Deals</div>
                    <div className="text-xl font-bold">{f.deal_count || 0}</div>
                  </div>
                  <div>
                    <div className="text-[10px] text-bc-t4 uppercase tracking-wider">Target</div>
                    <div className="text-xl font-bold">{fmtM(f.target_raise)}</div>
                  </div>
                  <div>
                    <div className="text-[10px] text-bc-t4 uppercase tracking-wider">Chargers</div>
                    <div className="text-xl font-bold">{f.total_chargers || 0}</div>
                  </div>
                </div>
                <div className="flex items-center justify-between mt-4 pt-3 border-t border-bc-borderLight">
                  <span className="text-[10px] text-bc-t4">Updated {new Date(f.updated_at).toLocaleDateString()}</span>
                  <span className="text-[10px] font-medium text-bc-blue opacity-0 group-hover:opacity-100 transition-opacity">Open →</span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
