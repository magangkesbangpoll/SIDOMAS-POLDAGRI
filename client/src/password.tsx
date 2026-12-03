import React, { useEffect, useState } from 'react';
import { Check, X } from 'lucide-react';

export interface PasswordPolicy {
  min: number; max: number; upper: boolean; lower: boolean; digit: boolean; special: boolean;
  weak: string[]; sequence: boolean; repeat: boolean; context: boolean; message: string;
}

// Nilai awal identical dengan server/hardening.js. Selalu diganti oleh hasil GET
// /api/public/password-policy bila API tersedia, sehingga aturan frontend = backend.
export const DEFAULT_POLICY: PasswordPolicy = {
  min: 8, max: 100, upper: true, lower: true, digit: true, special: true,
  weak: ['password', 'passw0rd', 'qwerty', 'admin', 'sidomas', 'welcome', 'letmein', 'iloveyou', 'ormas', 'kesbang', 'poldagri'],
  sequence: true, repeat: true, context: true,
  message: 'Password minimal 8 karakter, mengandung huruf besar, huruf kecil, angka, dan simbol (mis. !@#$), serta tidak boleh memuat username/email atau pola umum',
};

let cached: PasswordPolicy | null = null;
export async function getPasswordPolicy(): Promise<PasswordPolicy> {
  if (cached) return cached;
  try {
    const r = await fetch('/api/public/password-policy');
    if (r.ok) cached = { ...DEFAULT_POLICY, ...(await r.json()) };
  } catch { /* pakai aturan bawaan saat API belum tersedia */ }
  return cached || DEFAULT_POLICY;
}

export interface PasswordCheck { key: string; label: string; ok: boolean }
export interface PasswordResult { checks: PasswordCheck[]; valid: boolean; error: string }

const SEQ = /(0123|1234|2345|3456|4567|5678|6789|7890|abcd|bcde|cdef|qwer|wert|asdf|zxcv)/i;

export function checkPassword(value: string, policy: PasswordPolicy = DEFAULT_POLICY, ctx: string[] = []): PasswordResult {
  const p = String(value || '');
  const low = p.toLowerCase();
  const umum = !(policy.weak || []).some((w) => low.includes(String(w).toLowerCase()))
    && !(policy.sequence && SEQ.test(p))
    && !(policy.repeat && /(.)\1{3,}/.test(p))
    && !(policy.context && ctx.some((c) => { const t = String(c || '').toLowerCase().split('@')[0]; return t.length >= 3 && low.includes(t); }));
  const checks: PasswordCheck[] = [
    { key: 'min', label: `Minimal ${policy.min} karakter`, ok: p.length >= policy.min && p.length <= policy.max },
    { key: 'upper', label: 'Huruf besar (A-Z)', ok: !policy.upper || /[A-Z]/.test(p) },
    { key: 'lower', label: 'Huruf kecil (a-z)', ok: !policy.lower || /[a-z]/.test(p) },
    { key: 'digit', label: 'Angka (0-9)', ok: !policy.digit || /\d/.test(p) },
    { key: 'special', label: 'Simbol (mis. !@#$)', ok: !policy.special || /[^A-Za-z0-9]/.test(p) },
    { key: 'umum', label: 'Bukan pola umum / username / email', ok: umum },
  ];
  const valid = checks.every((c) => c.ok);
  return { checks, valid, error: valid ? '' : policy.message };
}

export function usePasswordPolicy() {
  const [policy, setPolicy] = useState<PasswordPolicy>(cached || DEFAULT_POLICY);
  useEffect(() => { let live = true; getPasswordPolicy().then((p) => live && setPolicy(p)); return () => { live = false; }; }, []);
  return policy;
}

export function PasswordChecklist({ value, ctx = [] }: { value: string; ctx?: string[] }) {
  const policy = usePasswordPolicy();
  const { checks } = checkPassword(value, policy, ctx);
  return (
    <ul className="mt-2 grid gap-x-4 gap-y-1 text-[11px] sm:grid-cols-2" aria-live="polite">
      {checks.map((c) => <li key={c.key} className={`flex items-center gap-1 ${c.ok ? 'text-ok' : 'text-muted'}`}>
        {c.ok ? <Check size={12} className="shrink-0" /> : <span className="grid h-3 w-3 shrink-0 place-items-center rounded-full border border-current text-[9px]">·</span>}
        {c.label}
      </li>)}
    </ul>
  );
}

export function ConfirmPasswordStatus({ value, confirm }: { value: string; confirm: string }) {
  if (!confirm) return null;
  const cocok = !!value && value === confirm;
  return <p className={`mt-1 flex items-center gap-1 text-xs font-semibold ${cocok ? 'text-ok' : 'text-bad'}`} role="status">
    {cocok ? <Check size={13} /> : <X size={13} />}{cocok ? 'Password cocok' : 'Password tidak cocok'}
  </p>;
}

// Dipakai semua formulir password admin/ormas: nilai valid + konfirmasi cocok.
export function usePasswordForm(value: string, confirm: string, ctx: string[] = []) {
  const policy = usePasswordPolicy();
  const result = checkPassword(value, policy, ctx);
  const confirmValid = !!value && value === confirm;
  return { policy, ...result, confirmValid, ready: result.valid && confirmValid };
}
