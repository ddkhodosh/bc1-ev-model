import { NextResponse } from 'next/server';
import { getFund, updateFund, addProjectToFund, removeProjectFromFund, deleteFund } from '@/lib/db';

export async function GET(req, { params }) {
  try {
    const fund = await getFund(params.id);
    if (!fund) return NextResponse.json({ error: 'Not found' }, { status: 404 });
    return NextResponse.json(fund);
  } catch (e) {
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}

export async function PATCH(req, { params }) {
  try {
    const body = await req.json();
    
    // Add/remove projects from fund
    if (body.addProject) {
      await addProjectToFund(params.id, body.addProject);
      return NextResponse.json({ ok: true });
    }
    if (body.removeProject) {
      await removeProjectFromFund(params.id, body.removeProject);
      return NextResponse.json({ ok: true });
    }
    
    // Update fund economics
    const result = await updateFund(params.id, body);
    return NextResponse.json(result);
  } catch (e) {
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}

export async function DELETE(req, { params }) {
  try {
    await deleteFund(params.id);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}
