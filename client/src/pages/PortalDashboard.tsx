import React from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AlertCircle, AlertTriangle, ArrowRight, Bell, BookOpen, Building2, CheckCheck, CheckCircle2, ClipboardList, Download, Info, Megaphone, ShieldAlert, ShieldCheck } from 'lucide-react';
import { api } from '../api';
import { Badge, DokumenStatusBadge, Empty, ErrorBox, LaporanBadge, LEGAL_NAME, LegalBadge, Loading, NotifKategoriBadge, Skeleton, TEMPLATE_LAP, fmtDate, labelLaporan, labelVerifikasiDokumen, tglIndo, useFetch, useToast } from '../ui';
import { ChangePassword } from './AdminAuth';
import { PortalHeader, usePortalAuth } from './Portal';

const notifTujuan = (n: any) => {
  if (['laporan', 'revisi'].includes(n.jenis)) return '/portal/laporan';
  if (n.jenis === 'legal') return '/portal/data#sec-legal';
  if (n.jenis === 'kedaluwarsa') return '/portal/data#sec-skto';
  if (n.jenis === 'catatan_admin') return '/portal/data';
  return '/portal/dashboard';
};

// Ikon status konsisten: hijau ✓ hanya untuk kondisi benar-benar lengkap/selesai, merah ! untuk selebiknya.
export function StatusIcon({ ok, label = '' }: { ok: boolean; label?: string }) {
  return ok ? <CheckCircle2 size={16} className="shrink-0 text-ok" aria-label={`${label} lengkap`} /> : <AlertCircle size={16} className="shrink-0 text-bad" aria-label={`${label} belum lengkap`} />;
}

const Kartu = ({ label, value, catatan, tone = 'text-gold', icon: Icon, ok }: any) => (
  <div className="card relative min-w-0 overflow-hidden p-4">
    <span aria-hidden="true" className={`pointer-events-none absolute -right-8 -top-10 h-24 w-24 rounded-full bg-current opacity-[.08] blur-2xl ${tone}`} />
    <div className="flex items-center justify-between gap-2"><p className="text-xs font-semibold text-muted">{label}</p><Icon size={17} className={tone} /></div>
    <p className="mt-3 flex items-center gap-1.5 text-lg font-extrabold leading-tight text-ink sm:text-xl"><StatusIcon ok={!!ok} label={label} /><span className="min-w-0 [overflow-wrap:anywhere]">{value}</span></p>
    {catatan && <p className="mt-2 text-[11px] leading-snug text-muted">{catatan}</p>}
  </div>
);

const Panel = ({ title, action, children, className = '' }: any) => <section className={`card min-w-0 p-5 ${className}`}><div className="mb-4 flex flex-wrap items-center justify-between gap-2"><h2 className="card-title">{title}</h2>{action}</div>{children}</section>;

// Pengingat laporan tahunan: warna bergeser dari kuning ke merah seiring mendekatnya
// batas akhir 10 Januari, lengkap dengan hitung mundur dan tanda seru yang jelas.
function PengingatLaporan({ p }: { p: any }) {
  const sisa = Number(p.sisa_hari);
  const urgensi = Math.max(0, Math.min(100, Number(p.urgensi) || 0));
  const tone = `color-mix(in srgb, rgb(var(--bad)) ${urgensi}%, rgb(var(--warn)))`;
  const soft = `color-mix(in srgb, ${tone} 14%, transparent)`;
  const mendesak = sisa <= 7;
  const teksSisa = sisa > 0 ? `${sisa} hari lagi` : sisa === 0 ? 'Hari ini batas akhir' : 'Batas akhir sudah lewat';
  return (
    <section className="card-solid relative overflow-hidden !rounded-3xl p-5" style={{ borderColor: tone, background: `linear-gradient(135deg, ${soft}, transparent 65%)` }} aria-label="Pengingat laporan tahunan">
      <span aria-hidden="true" className="absolute inset-x-0 top-0 h-1.5" style={{ background: tone }} />
      <div className="flex flex-wrap items-start gap-3">
        <span aria-hidden="true" className={`grid h-12 w-12 shrink-0 place-items-center rounded-2xl border-2 text-2xl font-black leading-none ${mendesak ? 'animate-pulse' : ''}`} style={{ color: tone, borderColor: `color-mix(in srgb, ${tone} 55%, transparent)`, background: soft }}>!</span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-base font-extrabold text-ink">Pengingat Laporan Kegiatan Tahunan {p.tahun}</h2>
            <LaporanBadge status={p.status} />
            <span className="chip" style={{ color: tone }}>{mendesak ? 'MENDESAK' : 'PENGINGAT'}</span>
          </div>
          <p className="mt-2 text-sm font-semibold text-ink">Lengkapi dan kirim laporan tahunan selambat-lambatnya <b style={{ color: tone }}>10 Januari {Number(p.tahun) + 1}</b>.</p>
          <p className="mt-1 text-xs text-muted">Status: {p.status_label} · Kelengkapan {p.kelengkapan}% ({p.lengkap}/{p.total} indikator)</p>
          <div className="mt-3 flex flex-wrap items-end justify-between gap-2">
            <div>
              <p className="text-2xl font-extrabold leading-none" style={{ color: tone }}>{teksSisa}</p>
              <p className="mt-1 text-xs text-muted">Batas akhir {tglIndo(p.deadline)}</p>
            </div>
            <Link className="btn-p shrink-0" to={p.link}>Buka halaman laporan <ArrowRight size={14} /></Link>
          </div>
          <div className="mt-3 h-2 overflow-hidden rounded-full bg-soft" role="progressbar" aria-valuenow={urgensi} aria-valuemin={0} aria-valuemax={100} aria-label="Kedekatan batas akhir laporan">
            <div className="h-full rounded-full transition-all" style={{ width: `${Math.max(4, urgensi)}%`, background: tone }} />
          </div>
        </div>
      </div>
    </section>
  );
}

export function PortalDashboard() {
  const nav = useNavigate(); const toast = useToast();
  const { me, err, load } = usePortalAuth();
  const { data: d, loading, error, reload } = useFetch<any>('/portal/dashboard');

  if (err) return <div className="p-6"><ErrorBox text={err} retry={load} /></div>;
  if (!me) return <Loading />;
  if (me.must_change) return <ChangePassword path="/portal/change-password" onDone={load} ctx={[me.username].filter(Boolean)} />;

  const readAll = async () => { try { await api('/portal/notifikasi/read-all', { method: 'POST', body: {} }); toast('Semua notifikasi ditandai sudah dibaca'); reload(); } catch (e: any) { toast(e.message, false); } };
  const readOne = async (n: any) => { if (!n.dibaca) { try { await api(`/portal/notifikasi/${n.id}/read`, { method: 'POST', body: {} }); reload(); } catch { /* abaikan */ } } nav(notifTujuan(n)); };
  const selesaiCatatan = async (c: any) => { try { await api(`/portal/catatan/${c.id}/selesai`, { method: 'POST', body: {} }); toast('Catatan ditandai selesai'); reload(); } catch (e: any) { toast(e.message, false); } };

  const aman = d?.keamanan_dokumen?.aman;
  const persenProfil = d?.profil?.persen ?? 0;
  const profilLengkap = persenProfil === 100;
  // Panel prioritas hanya tampil bila benar-benar ada isinya. Bila kosong, kolom disembunyikan.
  const adaPrioritas = !!d && (!!d.pengumuman?.length || !!d.akan_habis?.length || !!d.perlu_diperbarui?.length);

  return (
    <div className="min-h-screen">
      <PortalHeader />
      <main className="stagger mx-auto max-w-6xl space-y-4 px-3 py-5 sm:px-4">
        {/* Pengingat laporan tahunan ditempatkan paling atas agar langsung terlihat ormas. */}
        {d?.laporan?.pengingat && <PengingatLaporan p={d.laporan.pengingat} />}

        {/* Prioritas utama: hanya tampil bila ada pengumuman, dokumen akan habis, atau data perlu diperbarui. */}
        {adaPrioritas && <div className="grid gap-4 lg:grid-cols-2 xl:grid-cols-3">
          {!!d.pengumuman?.length && <section className="card-solid relative overflow-hidden !rounded-3xl border-gold/50 p-5" aria-label="Pengumuman SIDOMAS">
            <span aria-hidden="true" className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-gold via-navy to-transparent" />
            <div className="mb-3 flex flex-wrap items-center gap-2"><Megaphone size={18} className="text-gold" /><h2 className="text-base font-extrabold text-ink">Pengumuman SIDOMAS</h2><span className="chip text-gold">{d.pengumuman.length} aktif</span></div>
            <ul className="grid gap-2">{d.pengumuman.map((p: any) => <li key={p.id} className="panel !bg-surface/60">
              <div className="flex flex-wrap items-center gap-2"><b className="text-sm text-ink [overflow-wrap:anywhere]">{p.judul}</b><NotifKategoriBadge kategori={p.kategori} /></div>
              <p className="mt-1 text-xs text-muted [overflow-wrap:anywhere]">{p.pesan}</p>
              <p className="mt-1 text-[10px] text-muted/80">{fmtDate(p.created_at)}</p>
            </li>)}</ul>
          </section>}
          {!!d.akan_habis?.length && <Panel title="Dokumen akan habis" action={<AlertTriangle size={16} className="text-warn" aria-label="Ada dokumen akan habis" />}>
            <ul className="divide-y divide-line text-sm">{d.akan_habis.map((x: any) => <li key={x.kode || x.nama} className="flex flex-wrap items-center justify-between gap-2 py-2 first:pt-0">
              <span className="min-w-0"><Link className="font-semibold text-ink hover:text-link" to={x.link}>{x.nama}</Link><span className="mt-0.5 block text-xs text-muted">{x.status}{x.tanggal_berakhir ? ` · berakhir ${x.tanggal_berakhir}` : ' · tanggal belum terbaca'}{x.hari != null ? ` (${x.hari < 0 ? `lewat ${-x.hari} hari` : `${x.hari} hari lagi`})` : ''}</span></span>
              <Link className="txt-link shrink-0 text-xs" to={x.link}>Perbarui <ArrowRight size={12} className="inline" /></Link>
            </li>)}</ul>
          </Panel>}
          {!!d.perlu_diperbarui?.length && <Panel title="Data yang perlu diperbarui" action={<Info size={16} className="text-warn" aria-label="Ada data perlu diperbarui" />}>
            <ul className="space-y-2 text-sm">{d.perlu_diperbarui.slice(0, 10).map((x: any, i: number) => <li key={i} className="flex items-start gap-2"><Info size={14} className="mt-0.5 shrink-0 text-warn" /><Link className="text-link hover:underline [overflow-wrap:anywhere]" to={x.link}>{x.label}</Link></li>)}</ul>
          </Panel>}
        </div>}

        {/* Batch 13: status keamanan dokumen, hijau hanya bila benar-benar aman. */}
        {d?.keamanan_dokumen && <section className={`card-solid !rounded-3xl p-5 ${aman ? 'border-ok/50' : d.keamanan_dokumen.tone === 'bad' ? 'border-bad/50' : 'border-warn/50'}`} aria-label="Status keamanan dokumen">
          <div className="flex flex-wrap items-start gap-3">
            <span className={`grid h-11 w-11 shrink-0 place-items-center rounded-2xl ${aman ? 'bg-ok/15 text-ok' : d.keamanan_dokumen.tone === 'bad' ? 'bg-bad/15 text-bad' : 'bg-warn/15 text-warn'}`}>
              {aman ? <ShieldCheck size={22} /> : <ShieldAlert size={22} />}
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2"><h2 className={`text-sm font-extrabold ${aman ? 'text-ok' : d.keamanan_dokumen.tone === 'bad' ? 'text-bad' : 'text-warn'}`}>{d.keamanan_dokumen.label}</h2><span className="chip text-muted">{d.keamanan_dokumen.status}</span></div>
              <p className="mt-1 text-xs text-muted">{aman ? 'Seluruh dokumen wajib lengkap, masih berlaku, dan sudah disetujui admin.' : `Ada ${d.keamanan_dokumen.jumlah_masalah || d.keamanan_dokumen.masalah.length} hal yang membuat dokumen Anda belum aman. Segera perbaiki melalui tautan di bawah.`}</p>
              {!!d.keamanan_dokumen.masalah.length && <ul className="mt-3 grid gap-2 sm:grid-cols-2">
                {d.keamanan_dokumen.masalah.map((m: any, i: number) => <li key={i} className="panel flex flex-wrap items-center justify-between gap-2 !bg-surface/60 text-xs"><span className="min-w-0"><b className="text-ink">{m.nama}</b><span className="mt-0.5 block text-muted">{m.masalah}</span></span><Link className="txt-link shrink-0" to={m.link}>Buka <ArrowRight size={12} className="inline" /></Link></li>)}
              </ul>}
            </div>
          </div>
        </section>}

        {/* Revisi Salinan Badan Hukum / Legal Standing: kepemilikan, unggahan, dan verifikasi adalah tiga keadaan yang berbeda. */}
        {d?.legal && !d.legal.lengkap && <section className="card border-warn/40 p-5" aria-label={`Status ${LEGAL_NAME}`}>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="eyebrow">{LEGAL_NAME}</p>
              <h2 className="mt-1 text-base font-extrabold text-ink">{d.legal.status_lengkap}</h2>
              <p className="mt-1 text-xs text-muted">
                {d.legal.status === 'tidak' ? `Status ditetapkan "Belum Memiliki", sehingga belum dihitung lengkap. Bila ternyata memiliki ${LEGAL_NAME}, ubah status menjadi "Sudah Memiliki" dengan berkas terverifikasi.`
                  : d.legal.perlu_upload ? `Ormas tercatat sudah memiliki ${LEGAL_NAME}, tetapi PDF-nya belum diunggah ke SIDOMAS.`
                  : d.legal.status_verifikasi === 'menunggu' ? 'PDF sudah diterima dan menunggu verifikasi admin. Belum dihitung lengkap.'
                    : d.legal.status_verifikasi === 'perlu_perbaikan' ? `Admin meminta perbaikan: ${d.legal.dokumen?.catatan || 'periksa kembali berkas Anda'}.`
                      : `Lengkapi status kepemilikan dan PDF ${LEGAL_NAME} Anda.`}
              </p>
              {d.legal.dokumen?.nama_file && <p className="mt-1 text-[11px] text-muted">Berkas terakhir: {d.legal.dokumen.nama_file} · <b className={d.legal.status_verifikasi === 'perlu_perbaikan' ? 'text-bad' : d.legal.status_verifikasi === 'terverifikasi' ? 'text-ok' : 'text-warn'}>{d.legal.label_verifikasi}</b></p>}
            </div>
            <Link className="btn-p" to={d.legal.link || '/portal/data#sec-legal'}>{d.legal.perlu_upload ? `Unggah ${LEGAL_NAME}` : `Periksa ${LEGAL_NAME}`} <ArrowRight size={14} /></Link>
          </div>
        </section>}

        <section className="card relative overflow-hidden !rounded-3xl p-5 md:p-7">
          <span aria-hidden="true" className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-navy via-gold to-transparent" />
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0">
              <p className="eyebrow">{d?.kode_ormas || me.kode_ormas} · Dashboard Ormas</p>
              <h1 className="page-title mt-2">{d?.nama_ormas || me.nama_ormas}</h1>
              <p className="page-sub">Pusat informasi dan monitoring data, dokumen, serta kewajiban laporan ormas Anda.</p>
              <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
                {d?.profil && <Badge s={d.profil.status_dokumen} />}
                <span className="chip-n">{d?.profil?.status_operasional || me.status_operasional}</span>
                <span className="chip-n">{d?.profil?.status_publikasi || me.status_publikasi}</span>
                {d?.profil?.menunggu_verifikasi && <span className="chip chip-dot text-info">Menunggu verifikasi admin</span>}
              </div>
            </div>
            <div className="panel min-w-[13rem] text-xs">
              <p className="flex items-center gap-1.5 font-semibold text-ink">Kelengkapan profil <StatusIcon ok={profilLengkap} label="Kelengkapan profil" /></p>
              <p className="mt-1 flex items-baseline gap-1 text-2xl font-extrabold text-ink"><span className={profilLengkap ? 'text-ok' : 'text-bad'}>{persenProfil}%</span><span className="text-sm font-medium text-muted">({d?.profil?.lengkap ?? 0}/{d?.profil?.total ?? 6} field wajib)</span></p>
              <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-soft"><div className={`h-full rounded-full transition-all ${profilLengkap ? 'bg-ok' : 'bg-bad'}`} style={{ width: `${persenProfil}%` }} role="progressbar" aria-valuenow={persenProfil} aria-valuemin={0} aria-valuemax={100} aria-label="Kelengkapan profil" /></div>
              {d?.profil?.menunggu_verifikasi && <p className="mt-1 text-[10px] font-semibold text-warn">Persentase sementara. Naik otomatis setelah admin menyetujui perubahan.</p>}
              {!!d?.profil?.alasan_penurunan?.length && <div className="mt-2 rounded-xl border border-bad/20 bg-bad/5 p-2">
                <p className="flex items-center gap-1 text-[10px] font-bold text-bad"><AlertTriangle size={11} /> Persentase turun karena {d.profil.alasan_penurunan.length} hal:</p>
                <ul className="mt-1 space-y-1.5">{d.profil.alasan_penurunan.slice(0, 4).map((a: any, i: number) => <li key={i} className="text-[10px] leading-snug text-muted">
                  <Link className="font-semibold text-ink hover:text-link" to={a.link}>{a.label}</Link>
                  <span className="mt-0.5 block">{a.detail}</span>
                </li>)}</ul>
                {d.profil.alasan_penurunan.length > 4 && <Link className="txt-link mt-1.5 inline-block text-[10px]" to="/portal/data">Lihat semua ({d.profil.alasan_penurunan.length})</Link>}
              </div>}
              <Link className="txt-link mt-2 inline-flex items-center gap-1" to="/portal/data">Lengkapi data <ArrowRight size={12} /></Link>
            </div>
          </div>
        </section>

        {error ? <ErrorBox text={error} retry={reload} /> : loading && !d ? <Skeleton rows={8} /> : d && (
          <>
            <div className="stagger grid grid-cols-2 gap-3 lg:grid-cols-4">
              <Kartu label="Profil" value={d.profil.status_dokumen} catatan={`Diperbarui ${fmtDate(d.profil.updated_at)}`} ok={d.profil.status_dokumen === 'Lengkap'} icon={Building2} tone={d.profil.status_dokumen === 'Lengkap' ? 'text-ok' : 'text-bad'} />
              <Kartu label="Company Profile" value={d.company_profile.status} catatan={`${d.company_profile.terisi}/${d.company_profile.total} bagian terisi`} ok={d.company_profile.status === 'Lengkap'} icon={BookOpen} tone={d.company_profile.status === 'Lengkap' ? 'text-ok' : 'text-bad'} />
              <Kartu label={LEGAL_NAME} value={d.legal.status_lengkap || 'Belum ditentukan'} catatan={`${d.legal.label_verifikasi || d.legal.status_verifikasi || '-'}${d.legal.dokumen?.catatan ? ` · ${d.legal.dokumen.catatan}` : ''}${d.legal.jenis ? ` · ${d.legal.jenis}` : ''}`} ok={!!d.legal.lengkap} icon={ShieldCheck} tone={d.legal.lengkap ? 'text-ok' : 'text-bad'} />
              <Kartu label="Laporan Tahunan" value={labelLaporan(d.laporan.status)} catatan={`Tahun ${d.laporan.tahun} · ${d.laporan.kelengkapan ?? 0}% lengkap · ${d.laporan.arsip} arsip`} ok={d.laporan.status === 'selesai'} icon={ClipboardList} tone={d.laporan.status === 'selesai' ? 'text-ok' : 'text-bad'} />
            </div>

            <div className="grid gap-4 xl:grid-cols-3">
              <Panel title="Monitoring masa berlaku dokumen" className="xl:col-span-2" action={<Link className="txt-link text-xs" to="/portal/data#sec-dokumen">Kelola dokumen</Link>}>
                <div className="mb-3 flex flex-wrap gap-2 text-[11px]">
                  {[['Aktif', d.ringkasan_dokumen.aktif, 'text-ok'], ['Akan Berakhir', d.ringkasan_dokumen.akan_berakhir, 'text-warn'], ['Segera Diperbarui', d.ringkasan_dokumen.segera_diperbarui, 'text-warn'], ['Kedaluwarsa', d.ringkasan_dokumen.kedaluwarsa, 'text-bad'], ['Belum Memiliki Data', d.ringkasan_dokumen.belum, 'text-muted']].map(([l, n, tone]) => <span key={l} className={`chip ${tone}`}>{l}: <b>{n}</b></span>)}
                </div>
                <div className="card-solid overflow-x-auto">
                  <table className="tbl tbl-dense"><thead><tr>{['Dokumen', 'Berlaku', 'Berakhir', 'Status', 'Keterangan', 'Aksi'].map((h) => <th key={h} className="th">{h}</th>)}</tr></thead>
                    <tbody>{d.dokumen.map((x: any) => <tr key={x.kode}>
                      <td data-label="Dokumen" className="td font-semibold">{x.nama}{x.opsional && <span className="ml-1 text-xs font-normal text-muted">(opsional)</span>}</td>
                      <td data-label="Berlaku" className="td text-xs">{x.tanggal_berlaku || '-'}</td>
                      <td data-label="Berakhir" className="td text-xs">{x.tanggal_berakhir || '-'}{x.hari != null && <span className={`block text-[10px] ${x.hari < 0 ? 'text-bad' : 'text-muted'}`}>{x.hari < 0 ? `lewat ${-x.hari} hari` : `${x.hari} hari lagi`}</span>}</td>
                      <td data-label="Status" className="td"><DokumenStatusBadge status={x.status} /></td>
                      <td data-label="Keterangan" className="td max-w-[18rem] text-xs text-muted">
                        {x.keterangan || (!x.nama_file ? '-' : null)}
                        {!!(x.nama_file && String(x.nama_file).trim()) && <span className="mt-0.5 block text-[10px] [overflow-wrap:anywhere]">Berkas: {x.nama_file}</span>}
                      </td>
                      <td data-label="Aksi" className="td"><Link className="txt-link whitespace-nowrap text-xs" to={x.link}>Perbarui</Link></td>
                    </tr>)}</tbody></table>
                </div>
              </Panel>
              {!!d.verifikasi_dokumen?.items?.length && <Panel title="Status verifikasi per dokumen / kolom" className="xl:col-span-3" action={<span className="chip text-muted">{d.verifikasi_dokumen.label}</span>}>
                <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">{d.verifikasi_dokumen.items.map((x: any, i: number) => (
                  <li key={`${x.tipe || 'dok'}-${x.kode}-${i}`} className="panel flex flex-wrap items-center justify-between gap-2 !bg-surface/60 text-xs">
                    <span className="min-w-0"><b className="text-ink">{x.nama}</b><span className="mt-0.5 block text-muted">{x.tipe === 'kolom' || x.tipe === 'logo' ? 'Perubahan data' : x.nama_file || labelVerifikasiDokumen(x.status_verifikasi)}{x.catatan ? ` · ${x.catatan}` : ''}</span></span>
                    <DokumenStatusBadge status={x.status_verifikasi} />
                  </li>
                ))}</ul>
              </Panel>}
              <div className="space-y-4">
                <Panel title="Ringkasan keamanan" action={<NotifKategoriBadge kategori={aman ? 'Information' : 'Warning'} />}>
                  <p className="text-sm font-bold text-ink">{d.keamanan_dokumen?.status || '-'}</p>
                  <p className="mt-1 text-xs text-muted">{aman ? 'Tidak ada dokumen yang bermasalah.' : `${d.keamanan_dokumen?.jumlah_masalah ?? 0} dokumen/data perlu tindak lanjut.`}</p>
                  <Link className="txt-link mt-3 inline-flex items-center gap-1 text-xs" to="/portal/data">Periksa dokumen <ArrowRight size={12} /></Link>
                </Panel>
              </div>
            </div>

            <div className="grid gap-4 lg:grid-cols-2">
              <Panel title="Notifikasi" action={<button className="btn-o py-1 text-xs" disabled={!d.notifikasi.unread} onClick={readAll}><CheckCheck size={14} /> Tandai dibaca{` (${d.notifikasi.unread})`}</button>}>
                {d.notifikasi.items.length ? <ul className="max-h-[26rem] divide-y divide-line overflow-y-auto">{d.notifikasi.items.map((n: any) => (
                  <li key={n.id}><button className={`flex w-full items-start gap-2 px-1 py-2.5 text-left hover:bg-soft/50 ${n.dibaca ? '' : 'bg-info/10'}`} onClick={() => readOne(n)}>
                    <span className={`mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full ${n.dibaca ? 'bg-soft' : 'bg-bad'}`} />
                    <span className="min-w-0 flex-1"><span className="flex flex-wrap items-center gap-2"><b className="text-sm text-ink [overflow-wrap:anywhere]">{n.judul}</b><NotifKategoriBadge kategori={n.kategori} /></span><span className="mt-0.5 block text-xs text-muted [overflow-wrap:anywhere]">{n.pesan}</span><span className="mt-0.5 block text-[10px] text-muted/80">{fmtDate(n.created_at)}</span></span>
                  </button></li>))}</ul> : <Empty text="Belum ada notifikasi." />}
              </Panel>
              <div className="space-y-4">
                {/* Batch 15: hanya catatan asli input admin yang tersimpan di database, riwayat tidak ditimpa. */}
                <Panel title="Catatan Admin" action={<Bell size={16} className="text-info" />}>
                  {d.catatan_admin.length ? <ul className="max-h-[28rem] divide-y divide-line overflow-y-auto text-sm">{d.catatan_admin.map((c: any) => <li key={c.id} className="py-2.5 first:pt-0">
                    <div className="flex flex-wrap items-center gap-2"><span className="chip text-info">{c.kategori || c.jenis}</span><span className="text-[10px] text-muted">{c.sumber?.replace(/_/g, ' ')}</span>{c.selesai && <span className="chip chip-dot text-ok">Selesai</span>}</div>
                    <p className="mt-1 font-semibold text-ink [overflow-wrap:anywhere]">{c.judul}</p>
                    <p className="mt-0.5 text-xs text-muted [overflow-wrap:anywhere]">{c.isi}</p>
                    <div className="mt-1.5 flex flex-wrap items-center gap-3 text-[10px] text-muted/80"><span>{fmtDate(c.created_at)}</span><span>· {c.tindak_lanjut || 'Perlu ditindaklanjuti'}</span>{c.dibuat_oleh && c.dibuat_oleh !== 'admin' && <span>· oleh {c.dibuat_oleh}</span>}</div>
                    <div className="mt-2 flex flex-wrap gap-2">{c.link && <Link className="txt-link text-xs" to={c.link}>Buka data terkait <ArrowRight size={12} className="inline" /></Link>}{!c.selesai && <button className="btn-o py-1 text-xs" onClick={() => selesaiCatatan(c)}><CheckCircle2 size={12} /> Tandai selesai</button>}</div>
                  </li>)}</ul> : <Empty text="Belum ada catatan dari Admin." />}
                </Panel>
                <Panel title="Laporan Kegiatan Tahunan">
                  <div className="flex flex-wrap items-center gap-2 text-sm"><LaporanBadge status={d.laporan.status} /><span className="text-muted">Tahun {d.laporan.tahun}{d.laporan.dikirim_at ? ` · dikirim ${fmtDate(d.laporan.dikirim_at)}` : ''}</span></div>
                  <div className="mt-2 text-xs text-muted">Kelengkapan {d.laporan.kelengkapan ?? 0}% ({d.laporan.lengkap ?? 0}/{d.laporan.total ?? 2} indikator)</div>
                  <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-soft"><div className="h-full rounded-full bg-gold transition-all" style={{ width: `${d.laporan.kelengkapan ?? 0}%` }} /></div>
                  {d.laporan.pengingat && <div className="note-warn mt-3 !text-xs"><b>Pengingat Laporan Kegiatan Tahunan.</b> Lengkapi dan kirim laporan tahun {d.laporan.pengingat.tahun} paling lambat 10 Januari {Number(d.laporan.pengingat.tahun) + 1} ({d.laporan.pengingat.sisa_hari > 0 ? `${d.laporan.pengingat.sisa_hari} hari lagi` : d.laporan.pengingat.sisa_hari === 0 ? 'hari ini batas akhir' : 'batas akhir sudah lewat'}).</div>}
                  {d.laporan.tahun_lalu_belum && <p className="mt-2 flex items-center gap-1 text-xs text-bad"><AlertTriangle size={13} /> Laporan tahun {d.laporan.tahun_lalu_belum} belum dikirim.</p>}
                  <a className="btn-o mt-4 inline-flex !py-1 !text-xs" href={TEMPLATE_LAP} download><Download size={14} /> Unduh template Laporan Kegiatan Tahunan (.docx)</a>
                  <Link className="btn-p mt-4" to="/portal/laporan">Kelola laporan <ArrowRight size={15} /></Link>
                </Panel>
              </div>
            </div>
          </>
        )}
      </main>
    </div>
  );
}
