import React from 'react';
import { Link } from 'react-router-dom';
import { Bar, BarChart, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { ArrowRight, ArrowUpRight, BadgeCheck, Building2, CalendarClock, CalendarX2, ClipboardList, Download, FileWarning, Plus, ShieldCheck, ShieldQuestion, UserPlus } from 'lucide-react';
import { CountUp, LiveClock } from '../fx';
import { Badge, Empty, ErrorBox, LEGAL_NAME, LegalBadge, STATUS_COLOR, fmtDate, legalVerifikasiLabel, tglIndo, useFetch } from '../ui';
import { useAuth } from './Admin';

const WIB = 'Asia/Jakarta';
const salam = () => { const h = +new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hourCycle: 'h23', timeZone: WIB }).format(new Date()); return h < 11 ? 'Selamat pagi' : h < 15 ? 'Selamat siang' : h < 18 ? 'Selamat sore' : 'Selamat malam'; };

const Tip = ({ active, payload }: any) => !active || !payload?.length ? null : (
  <div className="chart-tip"><p className="font-semibold text-ink">{payload[0].payload.name}</p><p className="text-muted">{Number(payload[0].value).toLocaleString('id-ID')} ormas</p></div>
);

function Stat({ label, value, icon: Icon, to, tone = 'text-gold', delay, hint }: any) {
  return (
    <Link to={to} title={hint ? `${label}: ${hint}` : label} className="card card-lift sheen group relative flex min-h-[9.25rem] flex-col justify-between overflow-hidden p-4" style={{ animationDelay: `${delay + 80}ms` }}>
      <span aria-hidden="true" className={`pointer-events-none absolute -right-8 -top-10 h-28 w-28 rounded-full bg-current opacity-[.09] blur-2xl transition duration-500 group-hover:scale-150 group-hover:opacity-20 ${tone}`} />
      <div className="flex items-start justify-between gap-2"><Icon size={18} strokeWidth={1.7} className={`stat-icon ${tone}`} /><ArrowUpRight size={15} className="text-muted opacity-0 transition group-hover:opacity-100" /></div>
      <div>
        <p className="text-[34px] font-extrabold leading-none tracking-tight text-ink"><CountUp value={value} duration={900} /></p>
        <p className="mt-2 text-xs font-medium leading-snug text-muted">{label}</p>
        {hint && <p className="mt-1 text-[10.5px] leading-snug text-muted opacity-80">{hint}</p>}
      </div>
    </Link>
  );
}

const Panel = ({ title, action, children, className = '' }: any) => (
  <section className={`card min-w-0 p-5 ${className}`}><div className="mb-4 flex items-center justify-between gap-3"><h2 className="card-title">{title}</h2>{action}</div>{children}</section>
);
const More = ({ to, children = 'Lihat semua' }: any) => <Link to={to} className="txt-link inline-flex items-center gap-1 text-xs">{children} <ArrowRight size={13} /></Link>;

export function Dashboard() {
  const me = useAuth(); const { data: d, loading, error, reload } = useFetch<any>('/admin/dashboard');
  const can = (p: string) => me.perms.includes(p);
  if (error) return <ErrorBox text={error} retry={reload} />;
  if (loading || !d) return (
    <div className="space-y-4" role="status" aria-label="Memuat dashboard"><div className="skel h-36 !rounded-3xl" /><div className="grid grid-cols-2 gap-4 lg:grid-cols-4">{Array.from({ length: 8 }).map((_, i) => <div key={i} className="skel h-36 !rounded-2xl" />)}</div></div>
  );
  const s = d.stats; const exp = d.dok_kedaluwarsa;
  const status = d.by_status.filter((x: any) => x.value > 0);
  const total = d.by_status.reduce((a: number, x: any) => a + x.value, 0);
  const tahunLaporan = d.laporan?.tahun ?? new Date().getFullYear();
  const laporanDikembalikan = d.laporan?.dikembalikan ?? d.laporan?.revisi ?? 0;
  const laporanSelesai = d.laporan?.selesai ?? 0;
  return (
    <div className="stagger space-y-4">
      {/* Sambutan */}
      <section className="card relative overflow-hidden !rounded-3xl p-5 md:p-7">
        <div aria-hidden="true" className="photo kenburns opacity-[.18]" style={{ backgroundImage: "url('/hero-yogyakarta.jpg')", backgroundPosition: 'center 58%', WebkitMaskImage: 'linear-gradient(90deg, transparent 30%, #000)', maskImage: 'linear-gradient(90deg, transparent 30%, #000)' }} />
        <div className="relative flex flex-wrap items-end justify-between gap-5">
          <div className="min-w-0">
            <p className="eyebrow">{new Date().toLocaleDateString('id-ID', { timeZone: WIB, weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</p>
            <h1 className="page-title mt-2">{salam()}, {me.nama}</h1>
            <p className="page-sub">Ringkasan data organisasi kemasyarakatan dan kelengkapan dokumennya.</p>
            <p className="mt-3 text-xs text-muted">Data terakhir diperbarui: {fmtDate(d.last_update)}</p>
          </div>
          <div className="flex flex-col items-start gap-3 md:items-end">
          <LiveClock />
          <div className="flex flex-wrap gap-2">
            {can('manage_ormas') && <Link to="/admin/ormas?tambah=1" className="btn-p"><Plus size={16} /> Tambah Ormas</Link>}
            <Link to="/admin/pendaftaran" className="btn-o"><UserPlus size={16} /> Tindak lanjuti</Link>
            {can('export') && <Link to="/admin/ekspor" className="btn-o"><Download size={16} /> Ekspor</Link>}
          </div>
          </div>
        </div>
      </section>

      {/* Statistik: dua angka utama + status yang perlu perhatian */}
      <div className="stagger stagger-pop grid grid-cols-2 gap-3 md:gap-4 lg:grid-cols-4">
        <Stat delay={0} label="Ormas Terdaftar" value={s.terdaftar} icon={Building2} to="/admin/ormas" hint="Total seluruh ormas yang tersimpan di sistem." />
        <Stat delay={40} label="Ormas Aktif" value={s.aktif} icon={BadgeCheck} to="/admin/ormas" tone="text-ok" hint="Ormas dengan status operasional Aktif." />
        <Stat delay={80} label="Pendaftaran Baru (Tindak Lanjuti)" value={s.pendaftaran_baru} icon={UserPlus} to="/admin/pendaftaran" tone={s.pendaftaran_baru ? 'text-warn' : 'text-gold'} hint="Pengajuan ormas baru yang belum disetujui/ditolak admin." />
        <Stat delay={120} label="Perlu Diverifikasi" value={s.perlu_verifikasi} icon={ShieldQuestion} to="/admin/ormas?status_dokumen=Perlu%20Diverifikasi" tone="text-info" hint="Ormas yang mengajukan perubahan data/PDF/logo dan belum diputus admin." />
        <Stat delay={160} label="Belum Melengkapi Dokumen" value={s.belum_lengkap} icon={FileWarning} to="/admin/ormas?status_dokumen=Belum%20Lengkap" tone="text-warn" hint="Ormas dengan status dokumen Belum Lengkap." />
        <Stat delay={200} label="Dokumen Sudah Kedaluwarsa" value={exp.sudah} icon={CalendarX2} to="/admin/kedaluwarsa" tone="text-bad" hint={`Berkas SKTO/${LEGAL_NAME} yang masa berlakunya sudah lewat.`} />
        <Stat delay={240} label="Dokumen Segera Berakhir (90 hari)" value={exp.segera} icon={CalendarClock} to="/admin/kedaluwarsa" tone="text-warn" hint="Berkas yang akan kedaluwarsa dalam 90 hari ke depan." />
        <Stat delay={280} label={`Sudah memiliki ${LEGAL_NAME}`} value={d.legal?.ya ?? 0} icon={ShieldCheck} to="/admin/ormas?legal_status=ya" tone="text-ok" hint={`Ormas dengan status kepemilikan ${LEGAL_NAME}: Ya.`} />
        <Stat delay={320} label={`Belum memiliki ${LEGAL_NAME}`} value={(d.legal?.tidak ?? 0) + (d.legal?.belum ?? 0)} icon={ShieldQuestion} to="/admin/ormas?legal_status=belum_milik" tone={(d.legal?.tidak ?? 0) + (d.legal?.belum ?? 0) ? 'text-warn' : 'text-gold'} hint="Status Tidak + status kepemilikan belum dijawab." />
        <Stat delay={360} label={`${LEGAL_NAME} menunggu verifikasi`} value={d.legal?.perhatian?.menunggu ?? 0} icon={ShieldQuestion} to="/admin/ormas?legal_verif=menunggu" tone={d.legal?.perhatian?.menunggu ? 'text-info' : 'text-gold'} hint={`PDF ${LEGAL_NAME} sudah diunggah, tetapi belum disetujui admin.`} />
        <Stat delay={380} label={`${LEGAL_NAME} perlu diunggah/diperbaiki`} value={(d.legal?.perhatian?.belum_upload ?? 0) + (d.legal?.perhatian?.perlu_perbaikan ?? 0)} icon={FileWarning} to="/admin/ormas?legal_verif=perlu" tone={(d.legal?.perhatian?.belum_upload ?? 0) + (d.legal?.perhatian?.perlu_perbaikan ?? 0) ? 'text-bad' : 'text-gold'} hint="Status Ya, tetapi PDF belum ada atau diminta perbaikan admin." />
        <Stat delay={390} label="Ormas sudah memiliki SKTO" value={d.skto?.ya ?? 0} icon={ShieldCheck} to="/admin/ormas?skto_status=ya" tone="text-ok" hint="Ormas dengan status kepemilikan SKTO: Ya." />
        <Stat delay={400} label="Ormas belum memiliki SKTO" value={(d.skto?.tidak ?? 0) + (d.skto?.belum ?? 0)} icon={ShieldQuestion} to="/admin/ormas?skto_status=belum_milik" tone={(d.skto?.tidak ?? 0) + (d.skto?.belum ?? 0) ? 'text-warn' : 'text-gold'} hint="Status SKTO Tidak + belum dijawab." />
        <Stat delay={410} label="SKTO menunggu verifikasi" value={d.skto?.perhatian?.menunggu ?? 0} icon={ShieldQuestion} to="/admin/ormas?skto_verif=menunggu" tone={d.skto?.perhatian?.menunggu ? 'text-info' : 'text-gold'} hint="PDF SKTO sudah diunggah, tetapi belum disetujui admin." />
        <Stat delay={420} label="SKTO perlu diunggah/diperbaiki" value={(d.skto?.perhatian?.belum_upload ?? 0) + (d.skto?.perhatian?.perlu_perbaikan ?? 0)} icon={FileWarning} to="/admin/ormas?skto_verif=perlu" tone={(d.skto?.perhatian?.belum_upload ?? 0) + (d.skto?.perhatian?.perlu_perbaikan ?? 0) ? 'text-bad' : 'text-gold'} hint="Status Ya, tetapi PDF SKTO belum ada atau diminta perbaikan admin." />
        <Stat delay={430} label="SKTO segera berakhir" value={d.skto?.segera ?? 0} icon={CalendarClock} to="/admin/kedaluwarsa?jenis=SKTO" tone={(d.skto?.segera ?? 0) ? 'text-warn' : 'text-gold'} hint="SKTO yang akan kedaluwarsa dalam 90 hari ke depan." />
        <Stat delay={440} label="SKTO sudah kedaluwarsa" value={d.skto?.kedaluwarsa ?? 0} icon={CalendarX2} to="/admin/kedaluwarsa?jenis=SKTO" tone={(d.skto?.kedaluwarsa ?? 0) ? 'text-bad' : 'text-gold'} hint="SKTO yang masa berlakunya sudah lewat." />
        <Stat delay={400} label="Laporan sudah masuk" value={d.laporan?.sudah_mengirim ?? d.laporan?.dikirim ?? 0} icon={ClipboardList} to="/admin/laporan?status=dikirim" tone="text-ok" hint={`PDF laporan tahunan ${tahunLaporan} yang sudah diterima sistem, baik belum maupun sudah ditinjau admin.`} />
        <Stat delay={440} label="Laporan belum mengirim" value={d.laporan?.belum_mengirim ?? ((d.laporan?.belum ?? 0) + (d.laporan?.draft ?? 0))} icon={FileWarning} to="/admin/laporan?status=belum" tone={(d.laporan?.belum_mengirim ?? 0) ? 'text-warn' : 'text-gold'} hint={`Belum ada PDF laporan tahunan ${tahunLaporan} yang dikirim ormas.`} />
        <Stat delay={480} label="Laporan perlu ditinjau admin" value={d.laporan?.menunggu_verifikasi ?? d.laporan?.dikirim ?? 0} icon={ClipboardList} to="/admin/laporan?status=dikirim" tone="text-info" hint={`PDF laporan tahunan ${tahunLaporan} sudah dikirim ormas; keputusan admin belum ada.`} />
        <Stat delay={520} label="Laporan dikembalikan" value={laporanDikembalikan} icon={ClipboardList} to="/admin/laporan?status=dikembalikan" tone="text-bad" hint="Admin meminta revisi; ormas masih perlu memperbaiki dan mengirim ulang PDF." />
        <Stat delay={560} label="Laporan selesai" value={laporanSelesai} icon={ShieldCheck} to="/admin/laporan?status=selesai" tone="text-ok" hint="Admin sudah menyetujui; PDF dipindah ke penyimpanan resmi." />
      </div>

      {/* Visualisasi */}
      <div className="stagger grid gap-4 xl:grid-cols-5">
        <Panel title="Ormas per kategori" className="xl:col-span-3">
          {d.by_kategori.length ? (
            <ResponsiveContainer width="100%" height={Math.max(220, d.by_kategori.length * 36)}>
              <BarChart data={d.by_kategori} layout="vertical" margin={{ left: 0, right: 16 }}>
                <defs><linearGradient id="barFill" x1="0" y1="0" x2="1" y2="0"><stop offset="0%" stopColor="#C6A96B" stopOpacity={0.35} /><stop offset="100%" stopColor="#C6A96B" /></linearGradient></defs>
                <XAxis type="number" allowDecimals={false} axisLine={false} tickLine={false} />
                <YAxis type="category" dataKey="name" width={130} axisLine={false} tickLine={false} tick={{ fontSize: 11.5 }} />
                <Tooltip content={<Tip />} />
                <Bar dataKey="value" name="Jumlah" fill="url(#barFill)" radius={[0, 8, 8, 0]} barSize={14} />
              </BarChart>
            </ResponsiveContainer>
          ) : <Empty text="Belum ada data" />}
        </Panel>
        <Panel title="Distribusi status dokumen" className="xl:col-span-2">
          {total ? (
            <div className="relative">
              <ResponsiveContainer width="100%" height={220}>
                <PieChart><Pie data={status} dataKey="value" nameKey="name" innerRadius={72} outerRadius={96} paddingAngle={status.length > 1 ? 3 : 0} cornerRadius={5} stroke="none">{status.map((x: any) => <Cell key={x.name} fill={STATUS_COLOR[x.name]} />)}</Pie><Tooltip content={<Tip />} wrapperStyle={{ zIndex: 5 }} /></PieChart>
              </ResponsiveContainer>
              <div className="pointer-events-none absolute inset-0 grid place-content-center text-center"><span className="text-3xl font-extrabold text-ink">{total.toLocaleString('id-ID')}</span><span className="text-[11px] uppercase tracking-widest text-muted">ormas</span></div>
            </div>
          ) : <Empty text="Belum ada data" />}
          <ul className="mt-3 space-y-1.5 text-xs">{d.by_status.map((x: any) => <li key={x.name} className="flex items-center gap-2.5"><i className="h-2 w-2 rounded-full" style={{ background: STATUS_COLOR[x.name] }} /><span className="flex-1 text-muted">{x.name}</span><b className="text-ink">{x.value}</b></li>)}</ul>
        </Panel>
      </div>

      {/* Aktivitas */}
      <div className="stagger grid gap-4 lg:grid-cols-3">
        <Panel title="Ormas terbaru" action={<More to="/admin/ormas" />}>
          {d.terbaru.length ? (
            <ol className="relative space-y-4 before:absolute before:bottom-2 before:left-[4px] before:top-2 before:w-px before:bg-gold/25">
              {d.terbaru.map((r: any) => (
                <li key={r.id} className="relative pl-6">
                  <span className="absolute left-0 top-1.5 h-[9px] w-[9px] rounded-full bg-gold ring-4 ring-gold/15" />
                  <Link to={`/admin/ormas?detail=${r.id}`} className="block text-sm font-semibold text-ink hover:text-link">{r.nama_ormas}</Link>
                  <p className="mt-0.5 text-xs text-muted">{r.kode_ormas} · {r.nama_kategori}</p>
                  <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2"><span className="text-[11px] text-muted">{fmtDate(r.created_at)}</span><Badge s={r.status_dokumen} /></div>
                </li>))}
            </ol>
          ) : <Empty text="Belum ada data." />}
        </Panel>
        <Panel title="Perubahan ormas perlu diverifikasi" action={<More to="/admin/ormas?status_dokumen=Perlu%20Diverifikasi" />}>
          {d.perlu_verifikasi.length ? (
            <ul className="divide-y divide-line">{d.perlu_verifikasi.map((r: any) => (
              <li key={r.id} className="py-3 first:pt-0"><Link to={`/admin/ormas?detail=${r.id}`} className="block text-sm font-semibold text-ink hover:text-link">{r.nama_ormas}</Link><p className="mt-0.5 text-xs text-muted">{r.kode_ormas} · diperbarui {fmtDate(r.updated_at)}</p></li>))}</ul>
          ) : <Empty text="Tidak ada perubahan data/PDF/logo ormas yang menunggu keputusan admin." />}
        </Panel>
        <Panel title="Dokumen kedaluwarsa / segera berakhir" action={<More to="/admin/kedaluwarsa" />}>
          {exp.items.length ? (
            <ul className="divide-y divide-line">{exp.items.map((i: any) => (
              <li key={i.id + i.jenis} className="py-3 first:pt-0">
                <Link to={`/admin/ormas?detail=${i.id}`} className="block text-sm font-semibold text-ink hover:text-link">{i.nama_ormas}</Link>
                <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-xs text-muted"><span>{i.kode_ormas} · {i.jenis} · s/d {tglIndo(i.berlaku_sd)}</span><span className={`chip ${i.hari < 0 ? 'text-bad' : 'text-warn'}`}>{i.hari < 0 ? `lewat ${-i.hari} hari` : i.hari === 0 ? 'berakhir hari ini' : `${i.hari} hari lagi`}</span></div>
              </li>))}</ul>
          ) : <Empty text="Tidak ada dokumen yang kedaluwarsa atau segera berakhir." />}
        </Panel>
        <Panel title={`${LEGAL_NAME} perlu perhatian`} action={<More to="/admin/ormas?legal_status=belum_milik" />}>
          {d.legal?.items?.length ? (
            <ul className="divide-y divide-line">{d.legal.items.map((r: any) => (
              <li key={r.id} className="py-2.5 first:pt-0"><Link to={`/admin/ormas?detail=${r.id}`} className="block text-sm font-semibold text-ink hover:text-link">{r.nama_ormas}</Link><div className="mt-1 flex flex-wrap items-center justify-between gap-2 text-xs text-muted"><span className="mono">{r.kode_ormas}</span><span className="flex flex-wrap items-center gap-1"><LegalBadge status={r.legal_status} />{r.legal_status === 'ya' && <span className={`chip ${legalVerifikasiLabel(r.status_verifikasi, r.pending_terakhir === 1) === 'Terverifikasi' ? 'text-ok' : 'text-warn'}`}>{legalVerifikasiLabel(r.status_verifikasi, r.pending_terakhir === 1)}</span>}</span></div></li>
            ))}</ul>
          ) : <Empty text={`Semua ormas sudah memiliki ${LEGAL_NAME}.`} />}
          <p className="mt-3 border-t border-line pt-2 text-xs text-muted">Kepemilikan — sudah: <b className="text-ok">{d.legal?.ya ?? 0}</b> · tidak: <b className="text-warn">{d.legal?.tidak ?? 0}</b> · belum dijawab: <b className="text-warn">{d.legal?.belum ?? 0}</b><br />Berkas — terverifikasi: <b className="text-ok">{d.legal?.perhatian?.terverifikasi ?? 0}</b> · menunggu: <b className="text-info">{d.legal?.perhatian?.menunggu ?? 0}</b> · belum diunggah: <b className="text-bad">{d.legal?.perhatian?.belum_upload ?? 0}</b> · perlu perbaikan: <b className="text-bad">{d.legal?.perhatian?.perlu_perbaikan ?? 0}</b></p>
        </Panel>
        <Panel title={`Laporan Kegiatan Tahunan ${d.laporan?.tahun ?? ''}`} action={<More to="/admin/laporan" />}>
          <div className="grid grid-cols-2 gap-2 text-xs">{[['Sudah masuk (termasuk selesai)', d.laporan?.sudah_mengirim ?? d.laporan?.dikirim ?? 0], ['Belum mengirim PDF', d.laporan?.belum_mengirim ?? 0], ['Belum lengkap', d.laporan?.belum_lengkap ?? 0], ['Perlu ditinjau admin', d.laporan?.menunggu_verifikasi ?? d.laporan?.dikirim ?? 0], ['Dikembalikan (minta revisi)', laporanDikembalikan], ['Selesai (disetujui admin)', laporanSelesai]].map(([l, n]) => <div key={l} className="panel"><p className="text-muted">{l}</p><p className="mt-1 text-xl font-extrabold text-ink">{n}</p></div>)}</div>
          <p className="mt-3 text-xs text-muted">Angka di atas adalah laporan tahun {tahunLaporan}. Dikembalikan = admin meminta revisi; Selesai = admin menyetujui laporan. Arsip per tahun dapat dibaca pada menu Laporan Tahunan.</p>
        </Panel>
      </div>
    </div>
  );
}
