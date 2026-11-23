import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';

/**
 * POST /api/auth/register
 * Activates an invited/pre-created account by email.
 */
export async function POST(req: Request) {
  try {
    if (!supabaseAdmin) {
      return NextResponse.json(
        { success: false, message: 'Layanan database belum terkonfigurasi.' },
        { status: 503 }
      );
    }

    const body = await req.json().catch(() => null);
    const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
    const fullName = typeof body?.fullName === 'string' ? body.fullName.trim() : '';
    const password = typeof body?.password === 'string' ? body.password : '';

    if (!email || !fullName || !password) {
      return NextResponse.json(
        { success: false, message: 'Email, nama lengkap, dan kata sandi wajib diisi.' },
        { status: 400 }
      );
    }

    if (password.length < 6 || password.length > 256) {
      return NextResponse.json(
        { success: false, message: 'Kata sandi harus antara 6 hingga 256 karakter.' },
        { status: 400 }
      );
    }

    const avatar_initials = (fullName || email).trim().substring(0, 2).toUpperCase();

    const { data, error } = await supabaseAdmin
      .from('users')
      .update({
        full_name: fullName,
        avatar_initials,
        password_hash: password,
        is_active: true,
        is_registered: true,
        updated_at: new Date().toISOString(),
      })
      .eq('email', email)
      .select();

    if (error || !data || data.length === 0) {
      return NextResponse.json(
        {
          success: false,
          message: 'Pendaftaran gagal. Pastikan email sudah didaftarkan oleh Admin.',
        },
        { status: 404 }
      );
    }

    return NextResponse.json({
      success: true,
      message: 'Akun berhasil diaktivasi.',
    });
  } catch (err: unknown) {
    console.error('[POST /api/auth/register] Error:', err);
    return NextResponse.json(
      { success: false, message: 'Terjadi kesalahan saat mengaktivasi akun.' },
      { status: 500 }
    );
  }
}
