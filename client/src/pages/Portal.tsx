import React, { useCallback, useEffect, useState } from 'react';
import { Link, NavLink, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { Building2, ClipboardList, ExternalLink, FileText, KeyRound, LayoutDashboard, LogOut, Moon, Save, Sun } from 'lucide-react';
import { api } from '../api';
import { ANGGOTA_KEYS, BerlakuInput, Badge, DOC_TYPES, LEGAL_DOC, LEGAL_NAME, ADART, COMPANY_PROFILE, CompanyProfileGuide, CpStatus, DOKUMENTASI, DokumenStatusBadge, LegalDocField, LegalStatusFields, SktoStatusFields, TemplateWajib, legalVerifikasiLabel, docAccept, docTypeOk, ErrorBox, KEMANTREN, LinkInputs, Loading, MemberInputs, Modal, Spinner, fmtDate, fmtSize, useFetch, useToast } from '../ui';
import { onLive } from '../live';
import { ChangePassword, PasswordInput, Shell } from './AdminAuth';
import { ConfirmPasswordStatus, PasswordChecklist, usePasswordForm } from '../password';
import { useTheme } from '../theme';

export function PortalLogin() {
  const nav = useNavigate(); const [u, setU] = useState(''); const [p, setP] = useState(''); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  const go = async (e: React.FormEvent) => { e.preventDefault(); if (busy) return; setBusy(true); setErr(''); try { await api('/portal/login', { body: { username: u.trim(), password: p } }); nav('/portal/dashboard'); } catch (x: any) { setErr(x.message); } finally { setBusy(false); } };
  return (
    <Shell title="Login Ormas">
      <p className="note-info mb-4 !text-xs">Khusus untuk mengubah data dan dokumen ormas Anda sendiri. Akun ini digunakan untuk portal ormas; dokumen di katalog publik dapat dibuka tanpa akun.</p>
      <form onSubmit={go} className="space-y-4">
        <div><label className="lbl" htmlFor="pu">Username ormas</label><input id="pu" className="inp" autoComplete="username" placeholder="Contoh: ormas009" required value={u} onChange={(e) => setU(e.target.value)} /></div>
        <PasswordInput id="pp" label="Password" value={p} onChange={setP} />
        {err && <p className="note-bad !text-bad" role="alert">{err}</p>}
        <button className="btn-p w-full" disabled={busy}>{busy ? <><Spinner /> Memeriksa…</> : 'Login'}</button>
        <Link to="/ormas-login/lupa" className="txt-link block text-center text-sm">Lupa Password?</Link>
      </form>
    </Shell>
  );
}

export function PortalForgot() {
  const [email, setEmail] = useState(''); const [done, setDone] = useState(false); const [busy, setBusy] = useState(false); const [err, setErr] = useState('');
  const go = async (e: React.FormEvent) => { e.preventDefault(); if (busy) return; setBusy(true); setErr(''); try { await api('/portal/forgot', { body: { email } }); setDone(true); } catch (x: any) { setErr(x.message); } finally { setBusy(false); } };
  return (
    <Shell title="Pemulihan Password Ormas">
      {done ? <p className="text-sm text-body">Jika email tersebut terdaftar sebagai email ormas, tautan pemulihan sudah dikirim dan berlaku 30 menit. Periksa kotak masuk dan folder spam.</p> : (
        <form onSubmit={go} className="space-y-4"><div><label className="lbl" htmlFor="pe">Email ormas yang terdaftar</label><input id="pe" type="email" className="inp" required value={email} onChange={(e) => setEmail(e.target.value)} /></div>
          {err && <p className="note-bad !text-bad" role="alert">{err}</p>}<button className="btn-p w-full" disabled={busy}>Kirim tautan pemulihan</button></form>)}
      <Link to="/ormas-login" className="txt-link mt-4 block text-center text-sm">Kembali ke login</Link>
    </Shell>
  );
}

export function PortalReset() {
  const [sp] = useSearchParams(); const nav = useNavigate(); const toast = useToast();
  const [p, setP] = useState(''); const [c, setC] = useState(''); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  const [ctx, setCtx] = useState<string[]>([]);
  useEffect(() => { let live = true; const token = sp.get('token'); if (token) api<any>(`/portal/reset-context?token=${encodeURIComponent(token)}`).then((x) => live && setCtx([x.username].filter(Boolean))).catch(() => {}); return () => { live = false; }; }, [sp]);
  const pw = usePasswordForm(p, c, ctx);
  const go = async (e: React.FormEvent) => {
    e.preventDefault(); if (busy || !pw.ready) return; setBusy(true); setErr('');
    try { await api('/portal/reset', { body: { token: sp.get('token'), password: p } }); toast('Password berhasil diubah. Silakan login.'); nav('/ormas-login'); } catch (x: any) { setErr(x.message); } finally { setBusy(false); }
  };
  return (
    <Shell title="Buat Password Baru">
      <form onSubmit={go} className="space-y-4">
        <PasswordInput id="rp" label="Password baru" value={p} onChange={setP} />
        <PasswordChecklist value={p} ctx={ctx} />
        <PasswordInput id="rc" label="Konfirmasi password" value={c} onChange={setC} />
        <ConfirmPasswordStatus value={p} confirm={c} />
        {err && <p className="note-bad !text-bad" role="alert">{err}</p>}
        <button className="btn-p w-full" disabled={busy || !pw.ready}>Simpan password</button>
      </form>
    </Shell>
  );
}

const KEYS = ['bentuk', 'bidang_kegiatan', 'kemantren', 'nama_ketua', 'sekretaris', 'bendahara', 'nomor_whatsapp_ketua', 'telepon_ormas', 'email_ormas', 'alamat', 'legal_status', 'legal_jenis', 'nomor_sk', 'legal_tahun', 'legal_berlaku_sd', 'skto_status', 'skto_nomor', 'skto_tahun', 'skto_berlaku_sd', ...ANGGOTA_KEYS, 'link_dokumentasi', 'link_instagram', 'link_youtube', 'link_tiktok', 'cp_bagian'];

// Sesi portal memakai cookie httpOnly; halaman baru memakai hook yang sama dengan halaman form.
export function usePortalAuth() {
  const nav = useNavigate();
  const [me, setMe] = useState<any>(null); const [err, setErr] = useState('');
  const load = useCallback(() => api('/portal/me')
    .then((x: any) => setMe((prev: any) => (JSON.stringify(prev) === JSON.stringify(x) ? prev : x)))
    .catch((e: any) => (e.status === 401 ? nav('/ormas-login', { replace: true }) : setErr(e.message))), [nav]);
  const aktif = !!me;
  useEffect(() => {
    load();
    // Hanya segarkan bila sesi sudah aktif; data yang identik tidak mengubah state,
    // sehingga formulir yang sedang disunting tidak ikut ter-reset.
    if (!aktif) return;
    return onLive(load);
  }, [load, aktif]);
  return { me, err, load };
}

const PORTAL_MENU: [string, string, any][] = [
  ['/portal/dashboard', 'Dashboard', LayoutDashboard],
  ['/portal/data', 'Data Ormas', ClipboardList],
  ['/portal/laporan', 'Laporan Tahunan', FileText],
];

export function PortalHeader() {
  const nav = useNavigate(); const [theme, toggleTheme] = useTheme(); const [pw, setPw] = useState(false);
  const logout = async () => { await api('/portal/logout', { method: 'POST', body: {} }).catch(() => {}); nav('/ormas-login'); };
  return (
    <header className="sticky top-0 z-30 px-3 pt-3">
      <div className="topbar mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-2 rounded-2xl px-3 py-2.5">
        <Link to="/portal/dashboard" className="flex items-center gap-2.5"><span className="brand-mark h-9 w-9"><Building2 size={18} /></span><span><span className="block text-sm font-extrabold leading-tight tracking-wide text-ink">SIDOMAS</span><span className="eyebrow block !text-[10px]">Portal Ormas</span></span></Link>
        <nav className="order-3 flex w-full gap-1 overflow-x-auto border-t border-line pt-2 sm:order-none sm:w-auto sm:border-0 sm:pt-0" aria-label="Navigasi portal">
          {PORTAL_MENU.map(([to, label, Icon]) => <NavLink key={to} to={to} className={({ isActive }) => `nav-item !py-1.5 !text-xs ${isActive ? 'active' : ''}`}><Icon size={14} /> {label}</NavLink>)}
        </nav>
        <div className="flex gap-2">
          <button type="button" className="icon-btn" onClick={toggleTheme} aria-label={theme === 'dark' ? 'Pakai tema terang' : 'Pakai tema gelap'} title={theme === 'dark' ? 'Tema terang' : 'Tema gelap'}>{theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}</button>
          <button type="button" className="btn-o" onClick={() => setPw(true)} aria-label="Ganti password"><KeyRound size={15} /> <span className="hidden sm:inline">Ganti password</span></button>
          <button type="button" className="btn-o" onClick={logout} aria-label="Keluar"><LogOut size={15} /> <span className="hidden sm:inline">Keluar</span></button>
        </div>
      </div>
      {pw && <PwModal onClose={() => setPw(false)} />}
    </header>
  );
}

export function PortalHome() {
  const toast = useToast(); const { me, err, load } = usePortalAuth();
  const loc = useLocation();
  const { data: meta } = useFetch<any>('/public/meta');
  const [f, setF] = useState<any>({}); const [logo, setLogo] = useState<File | null>(null); const [rmLogo, setRmLogo] = useState(false);
  const [files, setFiles] = useState<Record<string, File>>({}); const [busy, setBusy] = useState(false); const [view, setView] = useState<any>(null);
  useEffect(() => { if (me) setF(Object.fromEntries(KEYS.map((k) => [k, me[k] ?? '']))); }, [me]);
  useEffect(() => {
    if (!me || !loc.hash) return;
    const id = decodeURIComponent(loc.hash.slice(1));
    const t = window.setTimeout(() => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 120);
    return () => window.clearTimeout(t);
  }, [me, loc.hash]);
  if (err) return <div className="p-6"><ErrorBox text={err} retry={load} /></div>;
  if (!me) return <Loading />;
  if (me.must_change) return <ChangePassword path="/portal/change-password" onDone={load} ctx={[me.username].filter(Boolean)} />;
  const maxMb = meta?.max_pdf_mb || 20;
  // Setiap kolom/file yang diusulkan punya status masing-masing. Yang sudah disetujui terkunci.
  const itemOf = (k: string) => me.perubahan_items?.find((x: any) => x.item_key === k);
  // Usulan baru boleh dibuat walau nilai lama sudah disetujui; yang diblokir hanya usulan yang masih menunggu.
  const bisaUbah = (k: string) => itemOf(k)?.status !== 'menunggu';
  const statusItem = (k: string) => {
    const it = itemOf(k); if (!it) return null;
    const kode = it.status === 'terverifikasi' ? 'disetujui' : it.status === 'perlu_perbaikan' ? 'perlu_perbaikan' : it.perlu_verifikasi_ulang ? 'menunggu_ulang' : 'menunggu';
    return <span className="ml-2 inline-flex flex-wrap items-center gap-1"><DokumenStatusBadge status={kode} />{it.status === 'perlu_perbaikan' && it.catatan && <span className="text-xs text-bad">Perlu perbaikan: {it.catatan}</span>}</span>;
  };
  const statusDok = (d: any) => {
    const kode = d.status_verifikasi === 'perlu_perbaikan' ? 'perlu_perbaikan'
      : !d.pending && (d.status_verifikasi === 'terverifikasi' || !d.status_verifikasi) ? 'disetujui'
      : d.perlu_verifikasi_ulang ? 'menunggu_ulang' : 'menunggu';
    return <DokumenStatusBadge status={kode} />;
  };
  // Berkas resmi yang sudah disetujui tetap bisa diusulkan versi baru; berkas lama tidak berubah sampai admin menyetujui.
  const bisaGantiDok = (d?: any) => !d || !d.pending || d.status_verifikasi === 'perlu_perbaikan';
  const set = (k: string, v: any) => setF((p: any) => ({ ...p, [k]: v }));
  const L = (k: string, label: any) => <>{label}{statusItem(k)}</>;
  const T = (k: string, label: string, o: any = {}) => <div className={o.span ? 'md:col-span-2' : ''}><label className="lbl" htmlFor={k}>{L(k, label)}</label><input id={k} type={o.type || 'text'} className="inp" placeholder={o.ph} maxLength={o.max} value={f[k] ?? ''} disabled={!bisaUbah(k)} onChange={(e) => set(k, e.target.value)} /></div>;
  const H = (t: string) => <h3 className="form-h">{t}</h3>;
  const pick = (j: string, x?: File) => {
    if (!x) return; if (!docTypeOk(j, x)) return toast(`"${x.name}" format tidak didukung${j === 'company_profile' ? ' (PDF, PPT, atau PPTX)' : ' (harus PDF)'}`, false); if (x.size > maxMb * 1048576) return toast(`"${x.name}" melebihi ${maxMb} MB`, false);
    setFiles((p) => ({ ...p, [j]: x }));
  };
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); if (busy) return;
    const tot = f.anggota_total === '' ? null : +f.anggota_total; const rinci = ['anggota_perempuan', 'anggota_lansia', 'anggota_disabilitas'];
    if (tot == null && rinci.some((k) => f[k] !== '')) return toast('Isi juga jumlah total anggota', false);
    if (tot != null && rinci.some((k) => f[k] !== '' && +f[k] > tot)) return toast('Rincian anggota tidak boleh lebih besar dari jumlah total', false);
    if (String(f.legal_status ?? '') === 'ya' && !files.legal && !me.docs?.some((d: any) => d.jenis_dokumen === LEGAL_DOC[0] || d.jenis_dokumen === 'badan_hukum')) return toast(`PDF ${LEGAL_NAME} wajib diunggah oleh ormas untuk status "Sudah Memiliki".`, false);
    setBusy(true);
    const fd = new FormData(); KEYS.forEach((k) => fd.append(k, String(f[k] ?? ''))); Object.entries(files).forEach(([j, x]) => fd.append(j, x)); if (logo) fd.append('logo', logo); if (rmLogo) fd.append('remove_logo', '1');
    try {
      const r = await api('/portal/profile', { method: 'PUT', form: fd });
      toast(r.changed ? 'Perubahan terkirim dan menunggu verifikasi admin. Katalog baru berubah setelah diverifikasi.' : 'Tidak ada perubahan untuk disimpan');
      setFiles({}); setLogo(null); setRmLogo(false); await load();
    } catch (x: any) { toast(x.message, false); } finally { setBusy(false); }
  };
  return (
    <div className="min-h-screen">
      <PortalHeader />
      <main className="stagger mx-auto max-w-5xl space-y-4 px-3 py-5 sm:px-4">
        <div className="card flex flex-wrap items-center gap-4 p-4">
          {me.has_logo ? <img src={`/api/logo/${me.kode_ormas}?${me.logo_pending ? 'pending=1&' : ''}v=${encodeURIComponent(me.updated_at)}`} alt="" className="h-16 w-16 rounded-2xl object-cover" /> : <span className="brand-mark h-16 w-16 !rounded-2xl"><Building2 /></span>}
          <div className="min-w-0 flex-1"><p className="eyebrow">{me.kode_ormas} · {me.nama_kategori}</p><h1 className="text-xl font-bold text-ink">{me.nama_ormas}</h1><div className="mt-1 flex flex-wrap items-center gap-2 text-xs"><Badge s={me.status_dokumen} /><span className="text-muted">Diperbarui {fmtDate(me.updated_at)}</span></div></div>
        </div>
        {me.pending && <p className="note-info"><b>Perubahan Anda menunggu verifikasi admin.</b> Katalog publik dan penyimpanan dokumen masih memakai data lama sampai admin memverifikasinya. Anda masih bisa menyunting dan menyimpan ulang perubahan ini.</p>}
        {!me.pending && me.catatan_penolakan && <p className="note-bad"><b>Perubahan terakhir Anda ditolak admin.</b> {me.catatan_penolakan}</p>}
        <p className="note-warn">Anda hanya dapat mengubah data ormas Anda sendiri. Setiap kali Anda menyimpan perubahan, status dokumen otomatis menjadi <b>Perlu Diverifikasi</b>, dan data baru tampil di katalog setelah admin memverifikasinya. Nama ormas, kategori, dan status hanya dapat diubah admin.</p>
        <form onSubmit={save} className="card-solid grid gap-4 p-4 sm:p-6 md:grid-cols-2">
          <div className="note-info md:col-span-2">Laporan Kegiatan Tahunan cukup diunggah sebagai <b>satu file PDF per tahun</b> pada menu <Link className="txt-link" to="/portal/laporan">Laporan Tahunan</Link>. Tidak perlu mengisi kolom satu per satu. Laporan yang sudah dikirim tersimpan sebagai arsip.</div>
          {H('Identitas')}
          <div id="sec-identitas" className="md:col-span-2 scroll-mt-28" />
          {T('bentuk', 'Bentuk', { ph: 'Mis. Perkumpulan, Yayasan' })}
          <div><label className="lbl" htmlFor="km">{L('kemantren', 'Kemantren')}</label><select id="km" className="inp" value={f.kemantren ?? ''} disabled={!bisaUbah('kemantren')} onChange={(e) => set('kemantren', e.target.value)}><option value="">Pilih kemantren</option>{KEMANTREN.map((k) => <option key={k}>{k}</option>)}</select></div>
          {T('bidang_kegiatan', 'Bidang kegiatan', { span: true, max: 300 })}
          <div className="md:col-span-2"><label className="lbl" htmlFor="lg">{L('logo', 'Logo ormas')}</label><input id="lg" type="file" accept="image/png,image/jpeg,image/webp" className="text-sm" disabled={!bisaUbah('logo')} onChange={(e) => setLogo(e.target.files?.[0] || null)} />{me.has_logo && !logo && <label className="mt-1 flex items-center gap-2 text-xs"><input type="checkbox" checked={rmLogo} disabled={!bisaUbah('logo')} onChange={(e) => setRmLogo(e.target.checked)} />Hapus logo saat ini</label>}</div>
          {H('Nama Pengurus')}
          <div id="sec-pengurus" className="md:col-span-2 scroll-mt-28" />
          {T('nama_ketua', 'Ketua')}{T('sekretaris', 'Sekretaris')}{T('bendahara', 'Bendahara')}
          {H('Kontak dan Alamat')}
          <div id="sec-kontak" className="md:col-span-2 scroll-mt-28" />
          {T('nomor_whatsapp_ketua', 'Nomor telepon pribadi ketua', { type: 'tel', ph: '081234567890', max: 25 })}
          {T('telepon_ormas', 'Nomor telepon resmi ormas', { type: 'tel', ph: '0274 000 0000', max: 25 })}
          <p className="text-xs text-muted md:col-span-2">Nomor pribadi ketua tidak dipublikasikan di katalog; hanya nomor telepon resmi ormas yang tampil. Admin tetap dapat melihat nomor ketua untuk keperluan verifikasi.</p>
          {T('email_ormas', 'Email ormas (dipakai untuk pemulihan password)', { type: 'email', span: true })}
          <div className="md:col-span-2"><label className="lbl" htmlFor="al">{L('alamat', <>Alamat kantor / sekretariat <span className="font-normal text-muted">(tulis selengkap mungkin, dipakai untuk peta di halaman publik)</span></>)}</label><textarea id="al" rows={2} maxLength={500} className="inp" value={f.alamat ?? ''} disabled={!bisaUbah('alamat')} onChange={(e) => set('alamat', e.target.value)} /></div>
          {H('Jumlah Anggota')}
          <div id="sec-anggota" className="md:col-span-2 scroll-mt-28" />
          <MemberInputs f={f} set={set} bisaUbah={bisaUbah} />
          {H(LEGAL_NAME)}
          <div id="sec-legal" className="md:col-span-2 scroll-mt-28" />
          <LegalStatusFields f={f} set={set} bisaUbah={bisaUbah} statusOf={statusItem} />
          {String(f.legal_status ?? '') === 'ya' && <>
            {!files.legal && !me.docs?.some((d: any) => d.jenis_dokumen === LEGAL_DOC[0] || d.jenis_dokumen === 'badan_hukum') && <p className="note-warn md:col-span-2 !text-xs"><b>Sudah Memiliki — Perlu Diunggah.</b> Status kepemilikan tidak menggantikan PDF {LEGAL_NAME}. Unggah berkas di bawah; setelah itu status menjadi <b>Menunggu Verifikasi</b> sampai admin memeriksanya.</p>}
            <LegalDocField dokumen={me.docs?.find((d: any) => d.jenis_dokumen === LEGAL_DOC[0] || d.jenis_dokumen === 'badan_hukum')} selected={files.legal} maxMb={maxMb}
              onPick={(x) => setFiles((p: any) => ({ ...p, legal: x }))}
              onRemove={() => setFiles((p: any) => { const n = { ...p }; delete n.legal; return n; })}
              readUrl={(docId) => `/api/portal/files/${docId}`} />
          </>}
          {H('SKTO')}
          <div id="sec-skto" className="md:col-span-2 scroll-mt-28" />
          <SktoStatusFields f={f} set={set} bisaUbah={bisaUbah} statusOf={statusItem} />
          {String(f.skto_status ?? '').trim().toLowerCase() === 'ya' && !files.skto && !me.docs?.some((d: any) => d.jenis_dokumen === 'skto') && <p className="note-warn md:col-span-2 !text-xs"><b>Sudah Memiliki — Perlu Diunggah.</b> Unggah PDF SKTO di bagian dokumen di bawah; setelah itu status menjadi <b>Menunggu Verifikasi</b> sampai admin memeriksanya.</p>}
          {H(`Dokumen PDF (maks. ${maxMb} MB per file)`)}
          <div id="sec-dokumen" className="md:col-span-2 scroll-mt-28" />
          <div className="grid gap-3 md:col-span-2 md:grid-cols-2">
            {DOC_TYPES.filter(([j]) => j !== 'badan_hukum').map(([j, l]) => { const cur = me.docs.find((d: any) => d.jenis_dokumen === j); const bisa = bisaGantiDok(cur); return (
              <div key={j} className={`drop ${files[j] || cur ? 'drop-on' : ''}`}>
                <label className="lbl" htmlFor={'f_' + j}>{l} {cur && statusDok(cur)}</label>
                <input id={'f_' + j} type="file" accept="application/pdf" className="w-full text-xs" disabled={!bisa} onChange={(e) => { pick(j, e.target.files?.[0]); e.target.value = ''; }} />
                <p className="mt-1 text-xs text-muted">{files[j] ? <>Akan diunggah: <b>{files[j].name}</b> ({fmtSize(files[j].size)}) <button type="button" className="text-bad underline" onClick={() => setFiles((p) => { const n = { ...p }; delete n[j]; return n; })}>batal</button></>
                  : cur ? <>Tersimpan: {cur.nama_file} ({fmtSize(cur.ukuran_file)}). {bisa ? 'Pilih file baru untuk mengusulkan versi baru (berkas resmi tetap dipakai sampai disetujui admin).' : 'Masih menunggu verifikasi admin.'}</>
                    : 'Belum diunggah'}</p>
                {cur?.status_verifikasi === 'perlu_perbaikan' && cur.catatan && <p className="note-bad mt-1 !text-xs"><b>Perlu perbaikan:</b> {cur.catatan}</p>}
                {cur && <button type="button" className="mt-1 text-xs font-semibold text-link underline" onClick={() => setView(view?.id === cur.id ? null : cur)}><ExternalLink size={12} className="mr-1 inline" />{view?.id === cur.id ? 'Tutup PDF' : 'Lihat PDF tersimpan'}</button>}
              </div>); })}
          </div>
          {H('Dokumen AD/ART dan Company Profile')}
          <div id="sec-dokumen-tambahan" className="md:col-span-2 scroll-mt-28" />
          <div id="sec-company-profile" className="md:col-span-2 scroll-mt-28" />
        <div className="grid gap-3 md:col-span-2 md:grid-cols-2">
          {[ADART, COMPANY_PROFILE].map(([j, l]) => { const cur = me.docs.find((d: any) => d.jenis_dokumen === j); const bisa = bisaGantiDok(cur); return (
            <div key={j} className={`drop ${files[j] || cur ? 'drop-on' : ''}`}>
              <label className="lbl" htmlFor={'f_' + j}>{l}{j === 'company_profile' ? ' (PDF / PPT / PPTX, tampil terbuka di katalog)' : ' (PDF)'} {cur && statusDok(cur)}</label>
              <input id={'f_' + j} type="file" accept={docAccept(j)} className="w-full text-xs" disabled={!bisa} onChange={(e) => { pick(j, e.target.files?.[0]); e.target.value = ''; }} />
              <p className="mt-1 text-xs text-muted">{files[j] ? <>Akan diunggah: <b>{files[j].name}</b> ({fmtSize(files[j].size)}) <button type="button" className="text-bad underline" onClick={() => setFiles((p) => { const n = { ...p }; delete n[j]; return n; })}>batal</button></>
                : cur ? <>Tersimpan: {cur.nama_file} ({fmtSize(cur.ukuran_file)}). {bisa ? 'Pilih file baru untuk mengusulkan versi baru (berkas resmi tetap dipakai sampai disetujui admin).' : 'Masih menunggu verifikasi admin.'}</> : 'Belum diunggah'}</p>
              {cur?.status_verifikasi === 'perlu_perbaikan' && cur.catatan && <p className="note-bad mt-1 !text-xs"><b>Perlu perbaikan:</b> {cur.catatan}</p>}
            </div>); })}
        </div>
        <TemplateWajib />
        <CompanyProfileGuide />
        <div className="md:col-span-2"><CpStatus hasFile={me.docs.some((d: any) => d.jenis_dokumen === 'company_profile')} /></div>
        {H('Tautan Dokumentasi dan Media Sosial (opsional)')}
          <LinkInputs f={f} set={set} bisaUbah={bisaUbah} />

          {view && <iframe title={view.nama_file} src={`/api/portal/files/${view.id}`} className="h-[60vh] w-full rounded-xl border border-line bg-white md:col-span-2" />}
          <div className="flex justify-end md:col-span-2"><button className="btn-p" disabled={busy}><Save size={16} /> {busy ? 'Menyimpan…' : 'Simpan perubahan'}</button></div>
        </form>
      </main>
    </div>
  );
}

function PwModal({ onClose }: { onClose: () => void }) {
  const toast = useToast(); const [o, setO] = useState(''); const [p, setP] = useState(''); const [c, setC] = useState(''); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  const [ctx, setCtx] = useState<string[]>([]);
  useEffect(() => { let live = true; api<any>('/portal/me').then((x) => live && setCtx([x.username].filter(Boolean))).catch(() => {}); return () => { live = false; }; }, []);
  const pw = usePasswordForm(p, c, ctx);
  const go = async (e: React.FormEvent) => {
    e.preventDefault(); if (busy || !pw.ready) return; setBusy(true); setErr('');
    try { await api('/portal/change-password', { body: { old_password: o, new_password: p } }); toast('Password diperbarui'); onClose(); } catch (x: any) { setErr(x.message); setBusy(false); }
  };
  return (
    <Modal title="Ganti Password Portal" onClose={onClose}>
      <form onSubmit={go} className="space-y-4">
        <PasswordInput id="po" label="Password saat ini" value={o} onChange={setO} />
        <PasswordInput id="pn" label="Password baru" value={p} onChange={setP} />
        <PasswordChecklist value={p} ctx={ctx} />
        <PasswordInput id="pc" label="Konfirmasi password baru" value={c} onChange={setC} />
        <ConfirmPasswordStatus value={p} confirm={c} />
        {err && <p className="note-bad !text-bad" role="alert">{err}</p>}
        <div className="flex justify-end gap-2"><button type="button" className="btn-o" onClick={onClose}>Batal</button><button className="btn-p" disabled={busy || !pw.ready}>Simpan</button></div>
      </form>
    </Modal>
  );
}
