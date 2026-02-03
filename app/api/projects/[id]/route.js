import { NextResponse } from 'next/server';
import { getProject, updateProject, duplicateProject, archiveProject, deleteProject } from '@/lib/db';

export async function GET(req, { params }) {
  try {
    const project = await getProject(params.id);
    if (!project) return NextResponse.json({ error: 'Not found' }, { status: 404 });
    return NextResponse.json(project);
  } catch (e) {
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}

export async function PATCH(req, { params }) {
  try {
    const body = await req.json();
    const result = await updateProject(params.id, body);
    return NextResponse.json(result);
  } catch (e) {
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}

export async function POST(req, { params }) {
  try {
    const body = await req.json();
    if (body.action === 'duplicate') {
      const dup = await duplicateProject(params.id);
      return NextResponse.json(dup, { status: 201 });
    }
    if (body.action === 'archive') {
      await archiveProject(params.id);
      return NextResponse.json({ ok: true });
    }
    return NextResponse.json({ error: 'Unknown action' }, { status: 400 });
  } catch (e) {
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}

export async function DELETE(req, { params }) {
  try {
    await deleteProject(params.id);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}
