import { NextResponse } from 'next/server';
import { getFunds, createFund } from '@/lib/db';

export async function GET() {
  try {
    const funds = await getFunds();
    return NextResponse.json(funds);
  } catch (e) {
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}

export async function POST(req) {
  try {
    const body = await req.json().catch(() => ({}));
    const fund = await createFund(body.name || 'New Fund', body.thesis || '');
    return NextResponse.json(fund, { status: 201 });
  } catch (e) {
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}
