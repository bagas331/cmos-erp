'use client';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/lib/auth';
import { Eye, EyeOff, LogIn, AlertTriangle } from 'lucide-react';
import Link from 'next/link';

export default function LoginPage() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(false);
  const [error, setError] = useState('');
  const [isLoggingIn, setIsLoggingIn] = useState(false);

  const { login, user, isAuthenticated, isLoading } = useAuth();
  const router = useRouter();

  useEffect(() => {
    router.prefetch('/dashboard');
    router.prefetch('/dashboard/tasks');
    router.prefetch('/dashboard/capacity');

    const savedEmail = localStorage.getItem('cmoms_saved_email');
    if (savedEmail) {
      setEmail(savedEmail);
      setRememberMe(true);
    }
  }, [router]);

  useEffect(() => {
    if (!isLoading && isAuthenticated && user) {
      router.replace('/dashboard');
    }
  }, [isAuthenticated, isLoading, user, router]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setIsLoggingIn(true);

    const success = await login(email, password);
    if (success) {
      if (rememberMe) {
        localStorage.setItem('cmoms_saved_email', email.trim());
      } else {
        localStorage.removeItem('cmoms_saved_email');
      }
      router.replace('/dashboard');
    } else {
      setError('Email atau kata sandi salah. Silakan periksa kembali kredensial Anda.');
      setIsLoggingIn(false);
    }
  };

  return (
    <div
      style={{
        minHeight: '100vh',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '36px 20px',
        background: 'var(--bg-primary)',
      }}
    >
      <div style={{ width: '100%', maxWidth: '420px' }} className="animate-fade-in">
        {/* Brand Header */}
        <div style={{ textAlign: 'center', marginBottom: '28px' }}>
          <div
            style={{
              width: '52px',
              height: '52px',
              borderRadius: '14px',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              overflow: 'hidden',
              boxShadow: '0 6px 16px rgba(0,0,0,0.08)',
              background: 'var(--bg-secondary)',
              border: '1px solid var(--border-primary)',
              marginBottom: '12px',
            }}
          >
            <img src="/logo.png" alt="CMOS Logo" style={{ width: '100%', height: '100%', objectFit: 'contain' }} />
          </div>
          <h1 style={{ fontSize: '22px', fontWeight: '800', color: 'var(--text-primary)', margin: 0, lineHeight: 1.2 }}>
            CMOS ERP
          </h1>
          <p style={{ fontSize: '12px', color: 'var(--text-muted)', margin: '4px 0 0' }}>
            Creative &amp; Motion Operations System
          </p>
        </div>

        {/* Main Card */}
        <div
          style={{
            background: 'var(--bg-secondary)',
            border: '1px solid var(--border-primary)',
            borderRadius: '16px',
            boxShadow: 'var(--shadow-dropdown)',
            padding: '28px',
          }}
        >
          <div style={{ marginBottom: '20px' }}>
            <h2 style={{ fontSize: '18px', fontWeight: '700', color: 'var(--text-primary)', margin: 0 }}>
              Masuk ke Akun
            </h2>
            <p style={{ fontSize: '12.5px', color: 'var(--text-secondary)', margin: '3px 0 0' }}>
              Masukkan email dan kata sandi Anda untuk melanjutkan.
            </p>
          </div>

          {error && (
            <div
              style={{
                marginBottom: '16px',
                padding: '10px 14px',
                borderRadius: '8px',
                fontSize: '12px',
                background: 'color-mix(in srgb, var(--accent-red) 10%, transparent)',
                border: '1px solid color-mix(in srgb, var(--accent-red) 25%, transparent)',
                color: 'var(--accent-red)',
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
              }}
              className="animate-fade-in"
            >
              <AlertTriangle style={{ width: '14px', height: '14px', flexShrink: 0 }} />
              <span>{error}</span>
            </div>
          )}

          {/* Credentials Form */}
          <form onSubmit={handleLogin} className="space-y-3.5">
            <div>
              <label className="label" style={{ fontSize: '12px', fontWeight: '600' }}>Email Pengguna</label>
              <input
                type="email"
                className="input"
                placeholder="nama@orbiz.id"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                autoComplete="email"
                style={{ fontSize: '13px', padding: '9px 12px' }}
              />
            </div>
            <div>
              <label className="label" style={{ fontSize: '12px', fontWeight: '600' }}>Kata Sandi</label>
              <div style={{ position: 'relative' }}>
                <input
                  type={showPassword ? 'text' : 'password'}
                  className="input"
                  placeholder="••••••••"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  autoComplete="current-password"
                  style={{ fontSize: '13px', padding: '9px 12px' }}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  aria-label={showPassword ? 'Sembunyikan kata sandi' : 'Tampilkan kata sandi'}
                  style={{
                    position: 'absolute',
                    right: '10px',
                    top: '50%',
                    transform: 'translateY(-50%)',
                    background: 'none',
                    border: 'none',
                    cursor: 'pointer',
                    color: 'var(--text-muted)',
                    padding: '4px',
                  }}
                >
                  {showPassword ? <EyeOff style={{ width: '15px', height: '15px' }} /> : <Eye style={{ width: '15px', height: '15px' }} />}
                </button>
              </div>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12px', cursor: 'pointer', color: 'var(--text-secondary)' }}>
                <input
                  type="checkbox"
                  style={{ accentColor: 'var(--accent-blue)' }}
                  checked={rememberMe}
                  onChange={(e) => setRememberMe(e.target.checked)}
                />
                Ingat akun saya
              </label>

              <Link href="/register" style={{ fontSize: '11.5px', fontWeight: '600', color: 'var(--accent-blue)', textDecoration: 'none' }}>
                Setup Akun Baru →
              </Link>
            </div>

            <button
              type="submit"
              className="btn-primary"
              style={{ width: '100%', justifyContent: 'center', padding: '10px 16px', fontWeight: '600', fontSize: '13px', marginTop: '6px' }}
              disabled={isLoggingIn}
            >
              {isLoggingIn ? (
                <div style={{ width: '16px', height: '16px', border: '2px solid rgba(255,255,255,0.3)', borderTopColor: 'white', borderRadius: '50%' }} className="animate-spin" />
              ) : (
                <>
                  <LogIn style={{ width: '15px', height: '15px' }} />
                  Masuk Sekarang
                </>
              )}
            </button>
          </form>
        </div>

        {/* Footer */}
        <p style={{ marginTop: '20px', textAlign: 'center', fontSize: '11px', color: 'var(--text-muted)' }}>
          Orbiz Creative Operations • Monitoring Desain &amp; Motion © 2026
        </p>
      </div>
    </div>
  );
}
