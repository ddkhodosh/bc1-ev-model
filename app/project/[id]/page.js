'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { useRouter, useParams } from 'next/navigation';
import { DEFAULT_INPUTS } from '@/lib/defaults';
import Nav from '@/components/Nav';
import ModelEditor from '@/components/ModelEditor';

export default function ProjectPage() {
  const router = useRouter();
  const params = useParams();
  const projectId = params.id;
  
  const [project, setProject] = useState(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [lastSaved, setLastSaved] = useState(null);
  const saveTimeout = useRef(null);

  // Load project
  useEffect(() => {
    async function load() {
      try {
        const res = await fetch(`/api/projects/${projectId}`);
        if (!res.ok) { router.push('/'); return; }
        const data = await res.json();
        // Merge stored inputs with defaults for any new fields
        data.inputs = { ...DEFAULT_INPUTS, ...(data.inputs || {}) };
        data.notes = data.notes || {};
        data.share_periods = data.share_periods || [{ fromYr: 1, toYr: 3, pct: 0.25 }, { fromYr: 4, toYr: 7, pct: 0.35 }, { fromYr: 8, toYr: 10, pct: 0.45 }];
        data.bull_overrides = data.bull_overrides || {};
        data.bear_overrides = data.bear_overrides || {};
        setProject(data);
        setLastSaved(new Date());
      } catch (e) {
        console.error('Failed to load project:', e);
        router.push('/');
      } finally {
        setLoading(false);
      }
    }
    load();
  }, [projectId, router]);

  // Auto-save with debounce (2 seconds after last change)
  const autoSave = useCallback((updates) => {
    if (saveTimeout.current) clearTimeout(saveTimeout.current);
    saveTimeout.current = setTimeout(async () => {
      setSaving(true);
      try {
        await fetch(`/api/projects/${projectId}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(updates),
        });
        setLastSaved(new Date());
      } catch (e) {
        console.error('Auto-save failed:', e);
      } finally {
        setSaving(false);
      }
    }, 2000);
  }, [projectId]);

  // Handler for input changes from the model editor
  const onInputsChange = useCallback((newInputs) => {
    setProject(prev => ({ ...prev, inputs: newInputs }));
    autoSave({ inputs: newInputs });
  }, [autoSave]);

  const onNotesChange = useCallback((newNotes) => {
    setProject(prev => ({ ...prev, notes: newNotes }));
    autoSave({ notes: newNotes });
  }, [autoSave]);

  const onNameChange = useCallback((newName) => {
    setProject(prev => ({ ...prev, name: newName }));
    autoSave({ name: newName });
  }, [autoSave]);

  const onSharePeriodsChange = useCallback((periods) => {
    setProject(prev => ({ ...prev, share_periods: periods }));
    autoSave({ share_periods: periods });
  }, [autoSave]);

  const onOverridesChange = useCallback((bull, bear) => {
    setProject(prev => ({ ...prev, bull_overrides: bull, bear_overrides: bear }));
    autoSave({ bull_overrides: bull, bear_overrides: bear });
  }, [autoSave]);

  if (loading) {
    return (
      <div className="min-h-screen">
        <Nav active="projects" />
        <div className="flex items-center justify-center py-20 text-bc-t3">Loading project...</div>
      </div>
    );
  }

  if (!project) return null;

  return (
    <div className="min-h-screen">
      <Nav active="projects" />
      
      {/* Project Header Bar */}
      <div className="bg-white border-b border-bc-borderLight px-8 py-3">
        <div className="max-w-6xl mx-auto flex items-center justify-between">
          <div className="flex items-center gap-4">
            <button onClick={() => router.push('/')} className="text-bc-t3 hover:text-bc-text text-sm">← Projects</button>
            <div className="w-px h-5 bg-bc-borderLight" />
            <input
              value={project.name}
              onChange={e => onNameChange(e.target.value)}
              className="text-lg font-semibold bg-transparent border-none outline-none focus:ring-0 min-w-0"
              placeholder="Project name"
            />
          </div>
          <div className="flex items-center gap-3 text-xs text-bc-t4">
            {saving && <span className="text-bc-blue">Saving...</span>}
            {!saving && lastSaved && <span>Saved {lastSaved.toLocaleTimeString()}</span>}
            <span className="px-2 py-1 rounded-md bg-bc-bg text-bc-t3 font-mono">ID: {projectId}</span>
          </div>
        </div>
      </div>

      {/* Model Editor — contains the full financial model UI */}
      <ModelEditor
        inputs={project.inputs}
        notes={project.notes}
        sharePeriods={project.share_periods}
        bullOverrides={project.bull_overrides}
        bearOverrides={project.bear_overrides}
        onInputsChange={onInputsChange}
        onNotesChange={onNotesChange}
        onSharePeriodsChange={onSharePeriodsChange}
        onOverridesChange={onOverridesChange}
      />
    </div>
  );
}
