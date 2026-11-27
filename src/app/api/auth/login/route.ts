import { NextResponse } from 'next/server';
import { hashPassword, isPasswordHash, verifyPassword } from '@/lib/password';
import { signSessionToken, resolveAuthenticatedUser } from '@/lib/server-auth';
import { supabaseAdmin } from '@/lib/supabase';

/**
 * GET /api/auth/login
 * Verifies whether the current browser has a valid server session cookie/token.
 */
export async function GET(req: Request) {
  try {
    const user = await resolveAuthenticatedUser(req);
    if (!user) {
      return NextResponse.json(
        { success: false, authenticated: false, user: null },
        { status: 401 }
      );
    }
    const { password_hash: _pw, ...safeUser } = user as unknown as Record<string, unknown>;
    return NextResponse.json({
      success: true,
      authenticated: true,
      user: safeUser,
    });
  } catch {
    return NextResponse.json(
      { success: false, authenticated: false, user: null },
      { status: 500 }
    );
  }
}

export async function POST(req: Request) {
  try {
    if (!supabaseAdmin) {
      return NextResponse.json(
        { success: false, message: 'Layanan autentikasi belum terkonfigurasi' },
        { status: 503 }
      );
    }

    const body = await req.json().catch(() => null);
    if (!body || typeof body !== 'object') {
      return NextResponse.json(
        { success: false, message: 'Format permintaan tidak valid' },
        { status: 400 }
      );
    }

    const { email, password } = body;

    if (!email || !password || typeof email !== 'string' || typeof password !== 'string') {
      return NextResponse.json(
        { success: false, message: 'Email dan password wajib diisi' },
        { status: 400 }
      );
    }

    const cleanEmail = email.trim().toLowerCase();
    // Validate email format and length
    const emailRegex = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;
    if (!emailRegex.test(cleanEmail) || cleanEmail.length > 254 || password.length > 256) {
      return NextResponse.json(
        { success: false, message: 'Email atau kata sandi tidak valid' },
        { status: 401 }
      );
    }

    const { data: user, error } = await supabaseAdmin
      .from('users')
      .select('*')
      .ilike('email', cleanEmail)
      .single();

    // Prevent User Enumeration by using identical timing & message
    if (error || !user) {
      // Perform a dummy timing match to normalize response time
      await verifyPassword(password, '');
      return NextResponse.json(
        { success: false, message: 'Email atau kata sandi tidak valid' },
        { status: 401 }
      );
    }

    const isMatch = await verifyPassword(password, user.password_hash || '');
    if (!isMatch) {
      return NextResponse.json(
        { success: false, message: 'Email atau kata sandi tidak valid' },
        { status: 401 }
      );
    }

    if (user.is_active === false) {
      return NextResponse.json(
        { success: false, message: 'Akun Anda telah dinonaktifkan. Silakan hubungi administrator.' },
        { status: 403 }
      );
    }

    if (!isPasswordHash(user.password_hash)) {
      const { data: migrated, error: migrationError } = await supabaseAdmin.from('users')
        .update({ password_hash: await hashPassword(password) })
        .eq('id', user.id).eq('password_hash', user.password_hash).eq('is_active', true)
        .select('id');
      if (migrationError || !migrated?.length) {
        return NextResponse.json({ success: false, message: 'Silakan ulangi login.' }, { status: 503 });
      }
    }

    // Exclude password_hash from response
    const { password_hash, ...safeUser } = user;

    // Issue signed session token
    const token = signSessionToken({
      id: user.id,
      email: user.email,
      role_name: user.role_name,
    });

    const response = NextResponse.json({
      success: true,
      user: safeUser,
      token,
    });

    // Set HTTP-only secure cookie
    response.cookies.set('cmoms_session', token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/',
      maxAge: 86400 * 7, // 7 days
    });

    return response;
  } catch (err: any) {
    // Log internally, do not leak stack trace or internal details to client
    console.error('Authentication error:', err?.message || 'Unknown error');
    return NextResponse.json(
      { success: false, message: 'Terjadi kesalahan sistem pada proses login' },
      { status: 500 }
    );
  }
}

