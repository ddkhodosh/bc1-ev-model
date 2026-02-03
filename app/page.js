'use client';

import { useState, useEffect, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { runMini, fmtD, fmtPct } from '@/lib/engine';
import { DEFAULT_INPUTS } from '@/lib/defaults';
import Nav from '@/components/Nav';

export default function ProjectsDashboard() {
  const router = useRouter();
  const [projects, setProjects] = useState([]);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState('');
  const [newDesc, setNewDesc] = useState('');

  const fetchProjects = useCallback(async () => {
    try {
      const res = await fetch('/api/projects');
      const data = await res.json();
      setProjects(data);
    } catch (e) {
      console.error('Failed to fetch projects:', e);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { fetchProjects(); }, [fetchProjects]);

  const createProject = async () => {
    const name = newName.trim() || 'New Project';
    const res = await fetch('/api/projects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, description: newDesc }),
    });
    const project = await res.json();
    setCreating(false);
    setNewName('');
    setNewDesc('');
    router.push(`/project/${project.id}`);
  };

  const duplicateProject = async (id, e) => {
    e.stopPropagation();
    const res = await fetch(`/api/projects/${id}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'duplicate' }),
    });
    if (res.ok) fetchProjects();
  };

  const archiveProject = async (id, e) => {
    e.stopPropagation();
    if (!confirm('Archive this project?')) return;
    await fetch(`/api/projects/${id}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'archive' }),
    });
    fetchProjects();
  };

  return (
    <div className="min-h-screen">
      <Nav active="projects" />
      
      <div className="max-w-6xl mx-auto px-8 py-8">
        {/* Header */}
        <div className="flex items-center justify-between mb-8">
          <div>
            <h1 className="text-3xl font-bold tracking-tight">Projects</h1>
            <p className="text-bc-t3 mt-1">EV charging site models — create, compare, and optimize</p>
          </div>
          <button
            onClick={() => setCreating(true)}
            className="px-5 py-2.5 bg-bc-blue text-white rounded-xl font-semibold text-sm hover:opacity-90 active:scale-95 transition-all shadow-sm"
          >
            + New Project
          </button>
        </div>

        {/* Create Modal */}
        {creating && (
          <div className="fixed inset-0 bg-black/30 backdrop-blur-sm z-50 flex items-center justify-center" onClick={() => setCreating(false)}>
            <div className="bg-white rounded-2xl shadow-2xl p-8 w-full max-w-md" onClick={e => e.stopPropagation()}>
              <h2 className="text-xl font-bold mb-4">New Project</h2>
              <div className="space-y-4">
                <div>
                  <label className="block text-xs font-medium text-bc-t3 mb-1">Project Name</label>
                  <input
                    value={newName}
                    onChange={e => setNewName(e.target.value)}
                    placeholder="e.g. Flushing, NY — 108 units"
                    className="w-full px-4 py-2.5 rounded-lg border border-bc-borderLight bg-bc-bg text-sm focus:outline-none focus:ring-2 focus:ring-bc-blue/30 focus:border-bc-blue"
                    autoFocus
                    onKeyDown={e => e.key === 'Enter' && createProject()}
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-bc-t3 mb-1">Description</label>
                  <input
                    value={newDesc}
                    onChange={e => setNewDesc(e.target.value)}
                    placeholder="e.g. 108-unit multifamily garage, L2 dedicated"
                    className="w-full px-4 py-2.5 rounded-lg border border-bc-borderLight bg-bc-bg text-sm focus:outline-none focus:ring-2 focus:ring-bc-blue/30 focus:border-bc-blue"
                  />
                </div>
                <div className="flex gap-3 pt-2">
                  <button onClick={() => setCreating(false)} className="flex-1 px-4 py-2.5 rounded-lg border border-bc-borderLight text-sm font-medium text-bc-t2 hover:bg-bc-bg">Cancel</button>
                  <button onClick={createProject} className="flex-1 px-4 py-2.5 rounded-lg bg-bc-blue text-white text-sm font-semibold hover:opacity-90">Create</button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Loading State */}
        {loading && (
          <div className="text-center py-20 text-bc-t3">Loading projects...</div>
        )}

        {/* Empty State */}
        {!loading && projects.length === 0 && (
          <div className="text-center py-20">
            <div className="text-5xl mb-4">⚡</div>
            <h2 className="text-xl font-semibold mb-2">No projects yet</h2>
            <p className="text-bc-t3 mb-6">Create your first EV charging model to get started</p>
            <button
              onClick={() => setCreating(true)}
              className="px-6 py-3 bg-bc-blue text-white rounded-xl font-semibold hover:opacity-90"
            >
              + Create First Project
            </button>
          </div>
        )}

        {/* Project Grid */}
        {!loading && projects.length > 0 && (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            {projects.map(p => {
              // Run mini model on each project's inputs for live metrics
              let metrics = null;
              try {
                const inputs = typeof p.inputs === 'string' ? JSON.parse(p.inputs) : (p.inputs || DEFAULT_INPUTS);
                metrics = runMini({ ...DEFAULT_INPUTS, ...inputs });
              } catch (e) { /* ignore */ }
              
              return (
                <div
                  key={p.id}
                  onClick={() => router.push(`/project/${p.id}`)}
                  className="bg-white rounded-2xl border border-bc-borderLight p-6 cursor-pointer hover:shadow-lg hover:border-bc-blue/30 transition-all group"
                >
                  {/* Card Header */}
                  <div className="flex items-start justify-between mb-4">
                    <div className="flex-1 min-w-0">
                      <h3 className="font-semibold text-base truncate group-hover:text-bc-blue transition-colors">{p.name}</h3>
                      <p className="text-xs text-bc-t3 mt-0.5 truncate">{p.description || p.site_name || '—'}</p>
                    </div>
                    <div className="flex gap-1 opacity-0 group-hover:opacity-100 transition-opacity ml-2">
                      <button
                        onClick={(e) => duplicateProject(p.id, e)}
                        className="p-1.5 rounded-lg hover:bg-bc-bg text-bc-t3 hover:text-bc-blue"
                        title="Duplicate"
                      >⊕</button>
                      <button
                        onClick={(e) => archiveProject(p.id, e)}
                        className="p-1.5 rounded-lg hover:bg-red-50 text-bc-t3 hover:text-bc-neg"
                        title="Archive"
                      >✕</button>
                    </div>
                  </div>

                  {/* Quick Metrics */}
                  {metrics && (
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <div className="text-[10px] text-bc-t4 uppercase tracking-wider">IRR</div>
                        <div className={`text-lg font-bold tracking-tight ${metrics.irr >= 0.08 ? 'text-bc-pos' : metrics.irr >= 0.04 ? 'text-bc-text' : 'text-bc-neg'}`}>
                          {fmtPct(metrics.irr)}
                        </div>
                      </div>
                      <div>
                        <div className="text-[10px] text-bc-t4 uppercase tracking-wider">NPV</div>
                        <div className={`text-lg font-bold tracking-tight ${metrics.npv >= 0 ? 'text-bc-pos' : 'text-bc-neg'}`}>
                          {fmtD(metrics.npv)}
                        </div>
                      </div>
                      <div>
                        <div className="text-[10px] text-bc-t4 uppercase tracking-wider">Chargers</div>
                        <div className="text-sm font-semibold">{p.total_chargers || metrics.tc}</div>
                      </div>
                      <div>
                        <div className="text-[10px] text-bc-t4 uppercase tracking-wider">Equity</div>
                        <div className="text-sm font-semibold">{fmtD(metrics.eq)}</div>
                      </div>
                    </div>
                  )}

                  {/* Footer */}
                  <div className="flex items-center justify-between mt-4 pt-3 border-t border-bc-borderLight">
                    <span className="text-[10px] text-bc-t4">
                      Updated {new Date(p.updated_at).toLocaleDateString()}
                    </span>
                    <span className="text-[10px] font-medium text-bc-blue opacity-0 group-hover:opacity-100 transition-opacity">
                      Open →
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
