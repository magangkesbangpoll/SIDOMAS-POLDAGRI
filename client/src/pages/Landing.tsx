import React, { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { ArrowRight, Bell, Building2, CalendarDays, ChevronRight, FileText, Landmark, LogIn, MapPin, Menu, Search, ShieldCheck, X } from 'lucide-react';
import { CountUp, Reveal } from '../fx';
import { useMeta } from './Public';

// Navigasi publik mengikuti struktur portal: beranda, data ormas, pengumuman,
// regulasi/panduan, informasi, dan kontak. Tautan dengan tanda # akan digulir
// ke bagian terkait di beranda.
const LINKS: [string, string][] = [
  ['/', 'Beranda'],
  ['/katalog', 'Data Ormas'],
  ['/daftar', 'Daftar Ormas'],
  ['/tracking', 'Tracking'],
  ['/#pengumuman', 'Pengumuman'],
  ['/#regulasi', 'Regulasi'],
  ['/tentang', 'Tentang Sistem'],
  ['/admin/login', 'Login Admin'],
];

const tanggal = (iso?: string | null) => {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' });
};

function PengumumanCard({ items }: { items?: any[] }) {
  const latest = items?.[0];
  return (
    <div className="anim-fade-up w-full rounded-2xl border border-white/60 bg-white/95 p-5 text-left shadow-2xl shadow-black/30 backdrop-blur-md transition duration-300 hover:-translate-y-1 hover:shadow-black/40">
      <div className="flex items-center justify-between gap-3">
        <p className="flex items-center gap-2 text-sm font-extrabold text-[#0b1120]"><Bell size={15} className="text-[#b99a5b]" /> Pengumuman</p>
        <Link to="/#pengumuman" className="inline-flex items-center gap-1 text-xs font-semibold text-[#0b2a4a] hover:underline">Lihat semua <ChevronRight size={13} /></Link>
      </div>
      {latest ? (
        <Link to="/#pengumuman" className="mt-4 block rounded-xl border border-slate-200 bg-slate-50/80 p-4 transition hover:border-[#b99a5b]/50 hover:bg-white">
          <p className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-500"><CalendarDays size={12} /> {tanggal(latest.created_at)}</p>
          <p className="mt-2 text-sm font-bold leading-snug text-[#0b1120]">{latest.judul}</p>
          <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-slate-600">{latest.pesan}</p>
        </Link>
      ) : (
        <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50/80 p-4">
          <p className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-500"><CalendarDays size={12} /> {tanggal(new Date().toISOString())}</p>
          <p className="mt-2 text-sm font-bold leading-snug text-[#0b1120]">Selamat datang di Portal Informasi Ormas Kota Yogyakarta</p>
          <p className="mt-1 text-xs leading-relaxed text-slate-600">Akses data, informasi, dan layanan Organisasi Kemasyarakatan dalam satu portal terpadu.</p>
        </div>
      )}
    </div>
  );
}

export function PublicLayout() {
  const { data: meta } = useMeta();
  const { pathname, hash } = useLocation();
  const [open, setOpen] = useState(false);

  useEffect(() => {
    setOpen(false);
    if (hash) {
      const id = hash.slice(1);
      requestAnimationFrame(() => {
        const el = document.getElementById(id);
        if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    } else {
      window.scrollTo(0, 0);
    }
  }, [pathname, hash]);

  const active = (to: string) => (to === '/' ? pathname === '/' : pathname === to);
  const navLinks = LINKS.map(([to, label]) => (
    <Link key={label} to={to} className={`pub-link-dark ${active(to) ? 'active' : ''}`}>{label}</Link>
  ));

  return (
    <div className="flex min-h-screen flex-col">
      <header className="pub-topbar sticky top-0 z-40">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-3 sm:px-6">
          <Link to="/" className="flex min-w-0 items-center gap-3">
            <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-gradient-to-br from-[#efdba9] to-[#b99a5b] text-[#0b1120] shadow-lg shadow-black/30"><Landmark size={22} /></span>
            <span className="min-w-0 leading-tight">
              <span className="block text-[10px] font-bold uppercase tracking-[.2em] text-[#d8bf8a]">Pemerintah Kota</span>
              <span className="block text-[17px] font-extrabold tracking-[.08em] text-white">YOGYAKARTA</span>
              <span className="hidden text-[10px] text-slate-400 sm:block">{meta?.app_name || 'SIDOMAS'} · Bidang Poldagri</span>
            </span>
          </Link>
          <nav className="hidden items-center gap-1 xl:flex" aria-label="Navigasi utama">
            {navLinks}
            <Link to="/ormas-login" className="sheen ml-2 inline-flex items-center gap-2 rounded-xl bg-[#d8bf8a] px-4 py-2 text-sm font-bold text-[#0b1120] shadow-lg shadow-black/20 transition hover:brightness-105"><LogIn size={15} /> Login Ormas</Link>
          </nav>
          <button type="button" className="grid h-10 w-10 place-items-center rounded-xl border border-white/15 bg-white/5 text-white xl:hidden" aria-label={open ? 'Tutup menu' : 'Buka menu'} aria-expanded={open} onClick={() => setOpen(!open)}>{open ? <X size={18} /> : <Menu size={18} />}</button>
        </div>
        {open && (
          <nav className="border-t border-white/10 bg-[#03142b] px-4 pb-4 pt-2 xl:hidden" aria-label="Navigasi utama">
            <div className="flex flex-col gap-1">{navLinks}</div>
            <div className="mt-3">
              <Link to="/ormas-login" className="btn-g w-full"><LogIn size={15} /> Login Ormas</Link>
            </div>
          </nav>
        )}
      </header>
      <main className="flex-1"><Outlet /></main>
      <footer id="kontak" className="scroll-mt-24 border-t border-white/10 bg-[#03142b] px-4 py-10 text-center text-xs text-slate-300">
        <p className="text-sm font-extrabold tracking-[.22em] text-[#e3cd9b]">{meta?.app_name || 'SIDOMAS'}</p>
        <p className="mt-3">{meta?.app_name || 'SIDOMAS'} adalah sistem administrasi dan dokumentasi internal dengan katalog publik. Bukan situs resmi Pemerintah Kota Yogyakarta.</p>
        <div className="mt-5 flex flex-wrap items-center justify-center gap-x-6 gap-y-2 text-slate-400">
          <span className="inline-flex items-center gap-1.5"><Landmark size={13} /> Pemerintah Kota Yogyakarta</span>
          <span className="inline-flex items-center gap-1.5"><MapPin size={13} /> Bidang Poldagri</span>
          <Link to="/tracking" className="hover:text-white">Tracking</Link>
          <Link to="/ormas-login" className="hover:text-white">Login Ormas</Link>
          <Link to="/admin/login" className="hover:text-white">Login Admin</Link>
        </div>
        <p className="mt-4">Dibuat Oleh Muhammad Hilmi Zaidan Rafi - Universitas AMIKOM Yogyakarta.</p>
      </footer>
    </div>
  );
}

const STEPS: any[] = [
  [Search, 'Cari ormas', 'Cari berdasarkan nama atau ID Ormas, lalu saring menurut kategori bidang.'],
  [Building2, 'Buka data ormas', 'Pilih ormas yang dicari, lalu lihat dokumen yang tersedia di katalog.'],
  [FileText, 'Baca dokumen', 'PDF dapat dibaca langsung di browser tanpa harus diunduh.'],
];

export function Home() {
  const { data: meta } = useMeta();
  const nav = useNavigate();
  const [q, setQ] = useState('');
  const cats = (meta?.categories || []).filter((c: any) => c.status_aktif);
  const pengumuman = (meta?.pengumuman || []) as any[];
  const cari = (e: React.FormEvent) => { e.preventDefault(); nav(q.trim() ? `/katalog?q=${encodeURIComponent(q.trim())}` : '/katalog'); };

  return (
    <>
      <section className="relative isolate overflow-hidden bg-[#03142b]">
        <div className="photo kenburns -z-20" style={{ backgroundImage: "url('/hero-yogyakarta.jpg')", backgroundPosition: 'center 58%' }} aria-hidden="true" />
        <div className="absolute inset-0 -z-10" aria-hidden="true" style={{ background: 'linear-gradient(90deg, #03142b 0%, #03142b 34%, rgba(3,20,43,.94) 48%, rgba(3,20,43,.46) 70%, rgba(3,20,43,.16) 100%)' }} />
        <div className="absolute inset-0 -z-10 bg-[#03142b]/65 lg:hidden" aria-hidden="true" />
        <div className="absolute inset-x-0 bottom-0 -z-10 h-44 bg-gradient-to-t from-[#03142b] to-transparent" aria-hidden="true" />

        <div className="anim-fade-up anim-d2 pointer-events-none absolute right-8 top-16 hidden text-right xl:block">
          <p className="font-serif text-5xl font-medium tracking-wide text-white/90 drop-shadow-lg">TUGU YOGYAKARTA</p>
          <p className="mt-1 text-[11px] uppercase tracking-[.32em] text-white/70">Kota Yogyakarta</p>
        </div>

        <div className="mx-auto grid max-w-7xl gap-10 px-4 pb-12 pt-12 sm:px-6 md:pb-16 md:pt-16 lg:grid-cols-[minmax(0,1.18fr)_minmax(0,.82fr)] lg:items-end">
          <div className="max-w-3xl">
            <p className="hero-chip anim-fade-up"><span className="h-1.5 w-1.5 animate-pulse rounded-full bg-gold-soft" /> Portal Informasi · Bidang Poldagri</p>
            <h1 className="display anim-fade-up anim-d1 mt-5 text-[2.55rem] leading-[1.04] text-white sm:text-6xl lg:text-[3.5rem]">
              Portal Informasi<br />
              <span className="text-[#e3cd9b]">Organisasi Kemasyarakatan</span><br />
              Kota Yogyakarta
            </h1>
            <p className="anim-fade-up anim-d2 mt-5 max-w-xl text-base leading-relaxed text-slate-200 md:text-lg">Satu portal terpadu untuk mengakses data, informasi, dan layanan terkait Organisasi Kemasyarakatan (Ormas) di Kota Yogyakarta.</p>

            <form onSubmit={cari} role="search" className="anim-fade-up anim-d3 mt-7 flex max-w-xl items-center gap-2 rounded-2xl bg-white p-2 shadow-2xl shadow-black/30">
              <label className="relative min-w-0 flex-1">
                <span className="sr-only">Cari ormas, kegiatan, atau informasi</span>
                <Search size={17} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input className="w-full rounded-xl bg-transparent py-2.5 pl-10 pr-3 text-sm text-[#0b1120] placeholder:text-slate-500 focus:outline-none" placeholder="Cari Ormas, kegiatan, atau informasi..." value={q} onChange={(e) => setQ(e.target.value)} />
              </label>
              <button className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl bg-[#0b2a4a] px-4 py-2.5 text-sm font-bold text-white transition hover:bg-[#123a63]">Cari</button>
            </form>

            <div className="anim-fade-up anim-d3 mt-4 flex flex-wrap gap-3">
              <Link to="/daftar" className="sheen inline-flex items-center justify-center gap-2 rounded-xl bg-gradient-to-br from-[#efdba9] to-[#c0a263] px-4 py-2.5 text-sm font-bold text-[#0b1120] shadow-lg shadow-black/25 transition hover:-translate-y-0.5 hover:brightness-105">Daftar Ormas <ArrowRight size={16} /></Link>
              <Link to="/tentang" className="inline-flex items-center justify-center gap-2 rounded-xl border border-white/30 bg-white/10 px-4 py-2.5 text-sm font-bold text-white backdrop-blur transition hover:-translate-y-0.5 hover:bg-white/20"><ShieldCheck size={16} /> Panduan &amp; Regulasi</Link>
            </div>

            <dl className="anim-fade-up anim-d3 mt-10 grid max-w-xl grid-cols-3 gap-4 border-t border-white/15 pt-6">
              <div><dd className="text-3xl font-extrabold leading-none text-white"><CountUp value={meta?.total_public ?? null} /></dd><dt className="mt-2 text-[10px] font-semibold uppercase tracking-[.14em] text-slate-300">Total Ormas</dt></div>
              <div><dd className="text-3xl font-extrabold leading-none text-[#e3cd9b]"><CountUp value={meta?.total_aktif ?? null} /></dd><dt className="mt-2 text-[10px] font-semibold uppercase tracking-[.14em] text-slate-300">Ormas Aktif</dt></div>
              <div><dd className="text-3xl font-extrabold leading-none text-white"><CountUp value={meta?.total_kegiatan ?? null} /></dd><dt className="mt-2 text-[10px] font-semibold uppercase tracking-[.14em] text-slate-300">Kegiatan Terbaru</dt></div>
            </dl>

            <div className="mt-6 lg:hidden"><PengumumanCard items={pengumuman} /></div>
          </div>

          <div className="hidden lg:flex lg:items-end lg:justify-end">
            <div className="w-full max-w-md"><PengumumanCard items={pengumuman} /></div>
          </div>
        </div>
      </section>

      <section id="pengumuman" className="mx-auto max-w-6xl scroll-mt-24 px-4 py-14">
        <Reveal className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="eyebrow">Informasi terbaru</p>
            <h2 className="display mt-3 text-3xl md:text-4xl">Pengumuman</h2>
            <p className="mt-3 max-w-2xl text-muted">Kabar resmi seputar Organisasi Kemasyarakatan di Kota Yogyakarta.</p>
          </div>
          <Link to="/katalog" className="btn-o">Lihat data ormas <ArrowRight size={15} /></Link>
        </Reveal>
        <div className="mt-8 grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {pengumuman.length ? pengumuman.map((p: any, i: number) => (
            <Reveal key={p.id} delay={i * 0.06}>
              <article className="pub-card card-lift h-full p-5">
                <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted"><CalendarDays size={12} /> {tanggal(p.created_at)}</p>
                <h3 className="mt-3 text-base font-bold text-ink">{p.judul}</h3>
                <p className="mt-2 text-sm leading-relaxed text-muted">{p.pesan}</p>
                <span className="mt-4 inline-flex items-center gap-1 text-xs font-semibold text-link">Bidang Poldagri <ChevronRight size={13} /></span>
              </article>
            </Reveal>
          )) : (
            <Reveal className="md:col-span-2 lg:col-span-3">
              <div className="pub-card flex flex-col items-start gap-3 p-6 sm:flex-row sm:items-center sm:justify-between">
                <div><p className="text-sm font-bold text-ink">Belum ada pengumuman baru</p><p className="mt-1 text-sm text-muted">Informasi terbaru dari Bidang Poldagri akan tampil di sini.</p></div>
                <Link to="/daftar" className="btn-o">Daftarkan ormas <ArrowRight size={15} /></Link>
              </div>
            </Reveal>
          )}
        </div>
      </section>

      <section id="informasi" className="mx-auto max-w-6xl scroll-mt-24 px-4 py-14">
        <Reveal className="max-w-xl"><p className="eyebrow">Informasi akses dokumen</p><h2 className="display mt-3 text-3xl md:text-4xl">Tiga langkah mengakses dokumen</h2><p className="mt-3 text-muted">Katalog terbuka untuk umum. Dokumen ormas dapat dibaca langsung atau diunduh tanpa username/password tambahan.</p></Reveal>
        <ol className="mt-10 grid gap-4 md:grid-cols-3">
          {STEPS.map(([I, t, d], i) => (
            <li key={t}><Reveal delay={i * 0.08} className="h-full">
              <div className="pub-card card-lift h-full p-6">
                <div className="flex items-center justify-between"><span className="font-serif text-4xl text-gold">0{i + 1}</span><I size={21} strokeWidth={1.6} className="text-muted" /></div>
                <h3 className="mt-8 text-base font-bold">{t}</h3><p className="mt-2 text-sm leading-relaxed text-muted">{d}</p>
              </div>
            </Reveal></li>
          ))}
        </ol>
      </section>

      <section id="regulasi" className="scroll-mt-24 px-3 py-4">
        <Reveal className="mx-auto max-w-6xl">
          <div className="relative overflow-hidden rounded-[28px] border border-gold/25 bg-gradient-to-br from-[#0b1b34] via-[#102a4a] to-[#173d63] p-7 text-white shadow-xl shadow-navy/20 sm:p-10">
            <div aria-hidden="true" className="absolute -right-20 -top-24 h-64 w-64 rounded-full bg-gold/15 blur-3xl" />
            <div className="relative grid gap-6 md:grid-cols-[1fr_auto] md:items-center">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-[.18em] text-gold-soft">Panduan &amp; Regulasi</p>
                <h2 className="display mt-3 text-3xl text-white">Lengkapi legalitas ormas Anda</h2>
                <p className="mt-3 max-w-2xl text-sm leading-relaxed text-slate-200">Pahami dokumen wajib, Salinan Badan Hukum / Legal Standing, dan alur pendaftaran sebelum mengajukan ormas ke katalog.</p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Link to="/tentang" className="btn-glass">Tentang sistem</Link>
                <Link to="/daftar" className="btn-g">Daftar ormas <ArrowRight size={15} /></Link>
              </div>
            </div>
          </div>
        </Reveal>
      </section>

      <section className="px-3 pt-6">
        <Reveal className="mx-auto max-w-6xl">
          <div className="cinema grid items-center gap-6 rounded-[28px] p-7 transition duration-300 hover:-translate-y-1 sm:p-12 md:grid-cols-[1fr_auto]">
            <div className="photo kenburns -z-20" style={{ backgroundImage: "url('/hero-yogyakarta.jpg')", backgroundPosition: 'center 58%' }} aria-hidden="true" />
            <div className="absolute inset-0 -z-10 bg-gradient-to-r from-[#03142b]/95 via-[#03142b]/80 to-[#03142b]/20" aria-hidden="true" />
            <div className="absolute inset-x-0 top-0 -z-10 h-px bg-gradient-to-r from-transparent via-gold/70 to-transparent" aria-hidden="true" />
            <div className="drop-shadow-[0_2px_14px_rgba(0,0,0,.55)]"><h2 className="display text-3xl text-white">Ormas Anda belum ada di katalog?</h2><p className="mt-3 max-w-xl text-slate-100">Ajukan pendaftaran lewat formulir online. Admin akan memverifikasi data Anda sebelum ormas tampil di katalog.</p></div>
            <Link to="/daftar" className="btn-g">Daftar Ormas Baru <ArrowRight size={16} /></Link>
          </div>
        </Reveal>
      </section>
    </>
  );
}
