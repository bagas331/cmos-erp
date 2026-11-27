import { NextResponse } from 'next/server';
import { resolveAuthenticatedUser } from '@/lib/server-auth';
import { supabaseAdmin } from '@/lib/supabase';
import { signActionToken } from '@/lib/action-token';

export async function POST(req: Request) {
  try {
    const actor = await resolveAuthenticatedUser(req);
    if (!actor) return NextResponse.json({ message: 'Silakan login.' }, { status: 401 });
    if (!['ADMIN', 'TEAM_LEAD'].includes(actor.role_name)) return NextResponse.json({ message: 'Akses ditolak.' }, { status: 403 });
    if (!supabaseAdmin) return NextResponse.json({ message: 'Database belum tersedia.' }, { status: 503 });
    const body = await req.json().catch(() => null);
    if (typeof body?.userId !== 'string') return NextResponse.json({ message: 'User wajib diisi.' }, { status: 400 });
    const { data: user, error } = await supabaseAdmin.from('users').select('*').eq('id', body.userId).single();
    if (error) return NextResponse.json({ message: 'Gagal membaca akun.' }, { status: 503 });
    if (!user || user.is_registered !== false || user.is_active !== false || user.password_hash) {
      return NextResponse.json({ message: 'Undangan hanya tersedia untuk akun yang belum diaktivasi.' }, { status: 409 });
    }
    if (actor.role_name !== 'ADMIN' && (user.role_name === 'ADMIN' || user.role_id === 1)) {
      return NextResponse.json({ message: 'Hanya Admin dapat mengundang akun Admin.' }, { status: 403 });
    }
    const token = signActionToken('registration', { userId: user.id, email: user.email, version: user.updated_at }, 86400);
    return NextResponse.json({ token, email: user.email }, { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    return NextResponse.json({ message: 'Gagal membuat undangan.' }, { status: 500 });
  }
}
