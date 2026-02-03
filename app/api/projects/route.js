import { NextResponse } from 'next/server';
import { getProjects, createProject } from '@/lib/db';
import { DEFAULT_INPUTS } from '@/lib/defaults';

export async function GET() {
  try {
    const projects = await getProjects();
    return NextResponse.json(projects);
  } catch (e) {
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}

export async function POST(req) {
  try {
    const body = await req.json().catch(() => ({}));
    const name = body.name || 'New Project';
    const description = body.description || '';
    const inputs = { ...DEFAULT_INPUTS, siteName: name, siteDesc: description, ...body.inputs };
    const project = await createProject(name, description, inputs);
    return NextResponse.json(project, { status: 201 });
  } catch (e) {
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}
