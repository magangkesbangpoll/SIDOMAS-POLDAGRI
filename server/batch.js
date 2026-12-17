// Revisi SIDOMAS Batch 4-7:
//  - Batch 4: status kepemilikan Legal Standing (ya/tidak) + monitoring admin
//  - Batch 5: nomor telepon ketua (disamarkan di katalog publik) dan nomor telepon ormas (terpisah)
//  - Batch 6: dashboard ormas (status, masa berlaku dokumen, notifikasi, pengumuman)
//  - Batch 7: laporan kegiatan tahunan per tahun (arsip, monitoring admin)
import { db } from './db.js';
import { expiryInfo, notify, tglIndo } from './fitur.js';
import { catatCatatanAdmin, catatanOf } from './catatan.js';

const now = () => new Date().toISOString();
const todayJkt = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(new Date());
const tahunIni = () => +todayJkt().slice(0, 4);
const urlOk = (v) => { try { const u = new URL(v); return u.protocol === 'http:' || u.protocol === 'https:'; } catch { return false; } };

// ---------- Batch 4: Legal Standing ----------
export const LEGAL_STATUS = ['', 'ya', 'tidak'];
export const LEGAL_DOC = 'legal';
export const LEGAL_VERIF = {
  belum_diunggah: 'Belum Diunggah',
  menunggu: 'Menunggu Verifikasi',
  terverifikasi: 'Terverifikasi',
  perlu_perbaikan: 'Perlu Perbaikan',
  tidak_diperlukan: 'Tidak Diperlukan',
};
const LEGAL_FIELDS = ['legal_jenis', 'nomor_sk', 'legal_tahun', 'legal_berlaku_sd'];
const SKTO_FIELDS = ['skto_nomor', 'skto_tahun', 'skto_berlaku_sd'];

// ---------- Verifikasi independen per dokumen ----------
// Status tiap berkas TIDAK diturunkan dari status global ormas. Label ini dipakai
// baik di dashboard ormas maupun halaman admin agar artinya konsisten.
export const DOK_VERIF_LABEL = {
  disetujui: 'Disetujui',
  perlu_perbaikan: 'Perlu Perbaikan',
  menunggu: 'Menunggu Verifikasi',
  menunggu_ulang: 'Menunggu Verifikasi Ulang',
  belum_diunggah: 'Belum Diunggah',
};
// Salinan Badan Hukum tidak lagi dokumen inti terpisah: ia menjadi PDF Legal Standing
// (disertakan hanya ketika status kepemilikan "ya").
const DOK_VERIF_URUTAN = ['sk_pengurusan', 'surat_domisili', 'program_kerja', 'skto'];
const DOK_VERIF_NAMA = { sk_pengurusan: 'SK Pengurusan', surat_domisili: 'Surat Keterangan Domisili', program_kerja: 'Program Kerja', badan_hukum: 'Salinan Badan Hukum', skto: 'SKTO', legal: 'Salinan Badan Hukum / Legal Standing' };
const LEGAL_NAME = DOK_VERIF_NAMA[LEGAL_DOC];
const statusSatuDok = (d) => {
  if (!d) return 'belum_diunggah';
  if (d.status_verifikasi === 'perlu_perbaikan') return 'perlu_perbaikan';
  // Berkas live (pending=0) yang sudah terverifikasi - termasuk dokumen pendaftaran
  // yang disetujui admin - tidak boleh kembali "menunggu verifikasi".
  if (!d.pending && (d.status_verifikasi === 'terverifikasi' || !d.status_verifikasi)) return 'disetujui';
  if (d.perlu_verifikasi_ulang) return 'menunggu_ulang';
  return 'menunggu';
};
// Ringkasan status keseluruhan = turunan dari status dokumen wajib, bukan sebaliknya.
export function verifikasiDokumenOf(ormasId, legalStatus = null) {
  const rows = db.prepare(`select id,jenis_dokumen,nama_file,uploaded_at,pending,status_verifikasi,catatan_verifikasi,verifikasi_at,perlu_verifikasi_ulang
    from dokumen_ormas where ormas_id=? and jenis_dokumen is not null order by id`).all(ormasId);
  const terakhir = new Map();
  for (const d of rows) terakhir.set(d.jenis_dokumen, d); // unggahan terakhir yang menentukan status
  // Data lama menyimpan dokumen legal sebagai 'badan_hukum'. Bila jenis baru 'legal' belum ada,
  // pakai unggahan lama agar status tidak salah menjadi "Belum diunggah".
  const legalDok = terakhir.get(LEGAL_DOC) || terakhir.get('badan_hukum') || null;
  const jenis = [...DOK_VERIF_URUTAN];
  // Tampilkan baris legal bila status "ya" ATAU sudah ada berkas legal lama, supaya
  // unggahan lama tidak tersembunyi hanya karena status kepemilikan belum diselaraskan.
  if (legalStatus === 'ya' || legalDok) jenis.push(LEGAL_DOC);
  const items = jenis.map((j) => {
    const d = (j === LEGAL_DOC ? legalDok : terakhir.get(j)) || null, kode = statusSatuDok(d);
    return {
      kode: j, nama: DOK_VERIF_NAMA[j] || j, status_verifikasi: kode, label: DOK_VERIF_LABEL[kode],
      dokumen_id: d?.id || null, nama_file: d?.nama_file || null, uploaded_at: d?.uploaded_at || null,
      catatan: d?.catatan_verifikasi || null, verifikasi_at: d?.verifikasi_at || null,
      perlu_verifikasi_ulang: !!d?.perlu_verifikasi_ulang,
    };
  });
  const ada = (kode) => items.some((x) => x.status_verifikasi === kode);
  const lengkap = items.length > 0 && items.every((x) => x.status_verifikasi === 'disetujui');
  const status = ada('perlu_perbaikan') ? 'perlu_perbaikan'
    : ada('menunggu_ulang') ? 'menunggu_ulang'
      : ada('menunggu') || ada('belum_diunggah') ? 'menunggu' : 'lengkap';
  return {
    kode: status, label: status === 'lengkap' ? 'Dokumen Lengkap / Disetujui' : DOK_VERIF_LABEL[status], lengkap,
    items, jumlah: {
      disetujui: items.filter((x) => x.status_verifikasi === 'disetujui').length,
      perlu_perbaikan: items.filter((x) => x.status_verifikasi === 'perlu_perbaikan').length,
      menunggu: items.filter((x) => ['menunggu', 'menunggu_ulang'].includes(x.status_verifikasi)).length,
      belum_diunggah: items.filter((x) => x.status_verifikasi === 'belum_diunggah').length,
    },
  };
}
export const statusVerifikasiDokumen = (ormasId, legalStatus = null) => verifikasiDokumenOf(ormasId, legalStatus);

// Gabungan dokumen dan kolom/logo yang diusulkan ormas. Status keseluruhan tetap turunan
// dari item-item ini; tidak ada satu status global yang menimpa keputusan per item.
export function verifikasiOrmasOf(ormasId, legalStatus = null) {
  const dok = verifikasiDokumenOf(ormasId, legalStatus);
  const kolom = db.prepare(`select item_key,tipe,label,nilai,status,catatan,perlu_verifikasi_ulang,verifikasi_at
    from perubahan_item where ormas_id=? and status in ('menunggu','perlu_perbaikan') order by id`).all(ormasId).map((x) => {
    const kode = x.status === 'terverifikasi' ? 'disetujui'
      : x.status === 'perlu_perbaikan' ? 'perlu_perbaikan'
        : x.perlu_verifikasi_ulang ? 'menunggu_ulang' : 'menunggu';
    return {
      kode: x.item_key, nama: x.label, tipe: x.tipe === 'logo' ? 'logo' : 'kolom',
      status_verifikasi: kode, label: DOK_VERIF_LABEL[kode], nilai: x.nilai, catatan: x.catatan,
      verifikasi_at: x.verifikasi_at, perlu_verifikasi_ulang: !!x.perlu_verifikasi_ulang,
    };
  });
  const items = [...dok.items.map((x) => ({ ...x, tipe: 'dokumen' })), ...kolom];
  const ada = (kode) => items.some((x) => x.status_verifikasi === kode);
  const lengkap = items.length > 0 && items.every((x) => x.status_verifikasi === 'disetujui');
  const status = ada('perlu_perbaikan') ? 'perlu_perbaikan'
    : ada('menunggu_ulang') ? 'menunggu_ulang'
      : ada('menunggu') || ada('belum_diunggah') ? 'menunggu' : 'lengkap';
  return {
    kode: status, label: status === 'lengkap' ? 'Dokumen Lengkap / Disetujui' : DOK_VERIF_LABEL[status], lengkap,
    items, dokumen: dok, kolom,
    jumlah: {
      disetujui: items.filter((x) => x.status_verifikasi === 'disetujui').length,
      perlu_perbaikan: items.filter((x) => x.status_verifikasi === 'perlu_perbaikan').length,
      menunggu: items.filter((x) => ['menunggu', 'menunggu_ulang'].includes(x.status_verifikasi)).length,
      belum_diunggah: items.filter((x) => x.status_verifikasi === 'belum_diunggah').length,
    },
  };
}
export const statusVerifikasiOrmas = (ormasId, legalStatus = null) => verifikasiOrmasOf(ormasId, legalStatus);
// Dokumen Legal Standing dibaca dari DB. Verified (pending=0) lebih utama daripada pengajuan baru.
export function legalDokOf(ormasId) {
  // Yang tampil adalah unggahan TERAKHIR. Unggahan ormas menunggu verifikasi,
  // sedangkan unggahan admin langsung terverifikasi sehingga tidak bisa ditutup oleh berkas lama.
  const ambil = (jenis) => db.prepare(`select id,nama_file,ukuran_file,uploaded_at,pending,status_verifikasi,catatan_verifikasi,verifikasi_at
    from dokumen_ormas where ormas_id=? and jenis_dokumen=? order by id desc limit 1`).get(ormasId, jenis) || null;
  // Kompatibilitas: sebelum label baru, berkas legal diunggah sebagai 'badan_hukum'.
  // Bila jenis baru belum ada, pakai unggahan lama agar status tidak salah "Belum diunggah".
  return ambil(LEGAL_DOC) || ambil('badan_hukum');
}
// Status kepemilikan (ya/tidak) TIDAK sama dengan status dokumen/verifikasi.
export function statusLegal(ormasId, kepemilikan) {
  if (kepemilikan === 'tidak') return { kode: 'tidak_diperlukan', label: 'Belum Memiliki', lengkap: false, perlu_upload: false };
  if (kepemilikan !== 'ya') return { kode: 'belum_diunggah', label: 'Belum ditentukan', lengkap: false, perlu_upload: false };
  const d = legalDokOf(ormasId);
  if (!d) return { kode: 'belum_diunggah', label: 'Sudah Memiliki — Perlu Diunggah', lengkap: false, perlu_upload: true, dokumen: null };
  if (d.status_verifikasi === 'perlu_perbaikan')
    return { kode: 'perlu_perbaikan', label: 'Sudah Memiliki — Perlu Perbaikan', lengkap: false, perlu_upload: false, dokumen: d };
  if (d.pending === 0 && (d.status_verifikasi === 'terverifikasi' || !d.status_verifikasi))
    return { kode: 'terverifikasi', label: 'Sudah Memiliki — Terverifikasi', lengkap: true, perlu_upload: false, dokumen: d };
  return { kode: 'menunggu', label: 'Sudah Memiliki — Menunggu Verifikasi', lengkap: false, perlu_upload: false, dokumen: d };
}
// Status "tidak" hanya menyembunyikan isian Legal Standing, bukan menghapus data lama.
// Data lama sengaja dipertahankan supaya bila status dikembalikan ke "ya" oleh admin,
// berkas yang sudah terverifikasi langsung dihitung lagi tanpa perlu unggah ulang.
export function normalizeLegal(row, sebelumnya = {}) {
  const s = String(row.legal_status ?? '').trim().toLowerCase();
  row.legal_status = LEGAL_STATUS.includes(s) ? s : '';
  if (row.legal_status !== 'ya') {
    for (const k of LEGAL_FIELDS) {
      const lama = sebelumnya[k];
      row[k] = lama == null ? '' : lama;
    }
  }
  const ss = String(row.skto_status ?? '').trim().toLowerCase();
  row.skto_status = LEGAL_STATUS.includes(ss) ? ss : '';
  if (row.skto_status !== 'ya') {
    for (const k of SKTO_FIELDS) {
      const lama = sebelumnya[k];
      row[k] = lama == null ? '' : lama;
    }
  }
  return row;
}
// Ringkasan untuk dashboard admin: jumlah yang sudah / belum memiliki Legal Standing + daftar yang perlu perhatian.
export function legalStats() {
  const r = db.prepare(`select coalesce(legal_status,'') s, count(*) c from ormas group by 1`).all();
  const n = (s) => r.find((x) => x.s === s)?.c || 0;
  const ya = n('ya'), tidak = n('tidak'), belum = n('');
  const dok = db.prepare(`select o.id,coalesce(o.legal_status,'') legal_status,
      (select status_verifikasi from dokumen_ormas d where d.ormas_id=o.id and d.jenis_dokumen in (?, 'badan_hukum') order by d.id desc limit 1) status_verifikasi,
      (select pending from dokumen_ormas d where d.ormas_id=o.id and d.jenis_dokumen in (?, 'badan_hukum') order by d.id desc limit 1) pending_terakhir,
      (select count(*) from dokumen_ormas d where d.ormas_id=o.id and d.jenis_dokumen in (?, 'badan_hukum')) jumlah
    from ormas o where coalesce(o.legal_status,'')='ya'`).all(LEGAL_DOC, LEGAL_DOC, LEGAL_DOC);
  const selesai = (x) => x.status_verifikasi === 'terverifikasi' && x.pending_terakhir === 0;
  const menunggu = (x) => x.status_verifikasi === 'menunggu' || x.status_verifikasi == null && x.pending_terakhir === 1;
  return {
    ya, tidak, belum, total: ya + tidak + belum,
    perhatian: {
      belum_upload: dok.filter((x) => !x.jumlah).length,
      menunggu: dok.filter(menunggu).length,
      perlu_perbaikan: dok.filter((x) => x.status_verifikasi === 'perlu_perbaikan').length,
      terverifikasi: dok.filter(selesai).length,
    },
    items: db.prepare(`select o.id,o.kode_ormas,o.nama_ormas,coalesce(o.legal_status,'') legal_status,
        (select status_verifikasi from dokumen_ormas d where d.ormas_id=o.id and d.jenis_dokumen in ('legal','badan_hukum') order by case when d.jenis_dokumen='legal' then 0 else 1 end, d.id desc limit 1) status_verifikasi,
        (select pending from dokumen_ormas d where d.ormas_id=o.id and d.jenis_dokumen in ('legal','badan_hukum') order by case when d.jenis_dokumen='legal' then 0 else 1 end, d.id desc limit 1) pending_terakhir
      from ormas o where coalesce(o.legal_status,'')!='ya' or not exists (
        select 1 from dokumen_ormas d where d.ormas_id=o.id and d.jenis_dokumen in ('legal','badan_hukum') and d.pending=0 and d.status_verifikasi='terverifikasi'
          and d.id=(select id from dokumen_ormas x where x.ormas_id=o.id and x.jenis_dokumen in ('legal','badan_hukum') order by case when x.jenis_dokumen='legal' then 0 else 1 end, x.id desc limit 1)
      ) order by (coalesce(o.legal_status,'')='tidak') desc, o.id limit 8`).all(),
  };
}

// Ringkasan monitoring SKTO untuk dashboard admin.
export function sktoStats() {
  const r = db.prepare(`select coalesce(skto_status,'') s, count(*) c from ormas group by 1`).all();
  const n = (s) => r.find((x) => x.s === s)?.c || 0;
  const ya = n('ya'), tidak = n('tidak'), belum = n('');
  const rows = db.prepare(`select o.id,o.kode_ormas,o.nama_ormas,coalesce(o.skto_status,'') skto_status,o.skto_berlaku_sd,
      (select status_verifikasi from dokumen_ormas d where d.ormas_id=o.id and d.jenis_dokumen='skto' order by d.id desc limit 1) status_verifikasi,
      (select pending from dokumen_ormas d where d.ormas_id=o.id and d.jenis_dokumen='skto' order by d.id desc limit 1) pending_terakhir,
      (select count(*) from dokumen_ormas d where d.ormas_id=o.id and d.jenis_dokumen='skto') jumlah
    from ormas o`).all();
  const selesai = (x) => x.status_verifikasi === 'terverifikasi' && x.pending_terakhir === 0;
  const menunggu = (x) => x.status_verifikasi === 'menunggu' || (x.status_verifikasi == null && x.pending_terakhir === 1);
  const exp = (x) => expiryInfo({ skto_berlaku_sd: x.skto_berlaku_sd }).skto;
  const yaRows = rows.filter((x) => x.skto_status === 'ya');
  const kedaluwarsa = yaRows.filter((x) => exp(x).status === 'kedaluwarsa').length;
  const segera = yaRows.filter((x) => { const e = exp(x); return e.status === 'segera'; }).length;
  return {
    ya, tidak, belum, total: ya + tidak + belum,
    kedaluwarsa, segera,
    perhatian: {
      belum_upload: yaRows.filter((x) => !x.jumlah).length,
      menunggu: yaRows.filter(menunggu).length,
      perlu_perbaikan: yaRows.filter((x) => x.status_verifikasi === 'perlu_perbaikan').length,
      terverifikasi: yaRows.filter(selesai).length,
    },
    items: rows.filter((x) => x.skto_status !== 'ya' || !selesai(x) || ['kedaluwarsa', 'segera'].includes(exp(x).status))
      .sort((a, b) => (a.skto_status === 'tidak' ? 0 : 1) - (b.skto_status === 'tidak' ? 0 : 1))
      .slice(0, 8),
  };
}

// ---------- Batch 5: privasi nomor telepon ----------
// Nomor ketua di katalog publik disamarkan di SERVER (bukan hanya tampilan): 081234567823 -> 08********23
export const maskPhone = (raw) => {
  const s = String(raw ?? '').replace(/[\s-]/g, '');
  if (!s) return '';
  if (s.length <= 4) return '*'.repeat(s.length);
  return s.slice(0, 2) + '*'.repeat(s.length - 4) + s.slice(-2);
};

// ---------- Batch 6: notifikasi ormas ----------
export const KATEGORI_NOTIF = ['Information', 'Warning', 'Required Action'];
export function notifOrmas(ormasId, { kategori = 'Information', jenis = 'info', judul, pesan, kunci = null, perbarui = false }) {
  try {
    const k = KATEGORI_NOTIF.includes(kategori) ? kategori : 'Information';
    if (perbarui && kunci) {
      // Pengingat berulang (mis. hitung mundur laporan) memperbarui isi notifikasi yang sama
      // tanpa menghapus status "sudah dibaca" milik ormas.
      db.prepare(`insert into notifikasi_ormas(ormas_id,kategori,jenis,judul,pesan,kunci,dibaca,created_at) values(?,?,?,?,?,?,0,?)
        on conflict(ormas_id,kunci) do update set kategori=excluded.kategori,jenis=excluded.jenis,judul=excluded.judul,pesan=excluded.pesan`)
        .run(ormasId, k, jenis, judul, pesan, kunci, now());
    } else {
      db.prepare('insert or ignore into notifikasi_ormas(ormas_id,kategori,jenis,judul,pesan,kunci,dibaca,created_at) values(?,?,?,?,?,?,0,?)').run(ormasId, k, jenis, judul, pesan, kunci, now());
    }
    return true;
  } catch (e) { console.error('Gagal membuat notifikasi ormas:', e.message); return false; }
}

// ---------- Batch 8: pengingat laporan tahunan (1 Desember - 10 Januari tahun berikutnya) ----------
export const LAP_LINK = '/portal/laporan';
export const LAP_DEADLINE_HARI = 10; // batas akhir: 10 Januari tahun berikutnya
const LAP_STATUS_LABEL = { belum: 'Belum dibuat', draft: 'Draf', revisi: 'Dikembalikan untuk revisi', dikirim: 'Menunggu Verifikasi', selesai: 'Selesai' };
export const labelLaporan = (s) => LAP_STATUS_LABEL[s] || 'Belum dibuat';
export const butuhLaporan = (row) => !['dikirim', 'selesai'].includes(row?.status || 'belum');

export function kelengkapanLaporan(row) {
  const status = row?.status || 'belum';
  const adaPdf = !!row?.dokumentasi_key;
  const terkirim = status === 'dikirim' || status === 'selesai';
  const lengkap = (adaPdf ? 1 : 0) + (terkirim ? 1 : 0);
  return { status, label: labelLaporan(status), ada_pdf: adaPdf, terkirim, lengkap, total: 2, persen: Math.round((lengkap / 2) * 100) };
}

// Periode pengingat: Desember (laporan tahun berjalan) s/d 10 Januari (laporan tahun sebelumnya).
// Hasil null berarti di luar periode pengingat.
export function periodePengingatLaporan() {
  const today = todayJkt();
  const y = +today.slice(0, 4), m = +today.slice(5, 7), d = +today.slice(8, 10);
  let tahun = null;
  if (m === 12) tahun = y;
  else if (m === 1 && d <= LAP_DEADLINE_HARI) tahun = y - 1;
  if (tahun == null) return null;
  const deadline = `${tahun + 1}-01-${String(LAP_DEADLINE_HARI).padStart(2, '0')}`;
  const sisa = Math.round((Date.UTC(tahun + 1, 0, LAP_DEADLINE_HARI) - Date.UTC(y, m - 1, d)) / 86400000);
  const urgensi = Math.max(0, Math.min(100, Math.round(((40 - sisa) / 40) * 100)));
  return { tahun, deadline, sisa_hari: sisa, urgensi, level: sisa <= 3 ? 'kritis' : sisa <= 7 ? 'mendesak' : sisa <= 30 ? 'waspada' : 'awal' };
}

export function pesanPengingatLaporan(tahun, row, sisa = null) {
  const k = kelengkapanLaporan(row);
  const sisaTeks = sisa == null ? '' : sisa <= 0 ? 'Hari ini adalah batas akhir pengiriman.\n' : `Tersisa ${sisa} hari lagi menuju batas akhir.\n`;
  return `Pengingat Laporan Kegiatan Tahunan. Lengkapi dan kirim Laporan Kegiatan Tahunan tahun ${tahun} selambat-lambatnya tanggal 10 Januari ${tahun + 1}.\n\n`
    + `Batas akhir: 10 Januari ${tahun + 1}\n`
    + sisaTeks
    + `Tahun laporan: ${tahun}\n`
    + `Status laporan: ${k.label}\n`
    + `Kelengkapan: ${k.persen}% (${k.lengkap}/${k.total} indikator: PDF ${k.ada_pdf ? 'sudah' : 'belum'} diunggah, ${k.terkirim ? 'sudah' : 'belum'} dikirim)\n`
    + `Halaman laporan: ${LAP_LINK}\n`
    + `Peringatan: laporan tahun ${tahun} belum selesai. Segera unggah PDF dan kirim sebelum batas akhir.`;
}

export function pengingatLaporanAktif(ormas, tahun, row) {
  const p = periodePengingatLaporan();
  if (!p || p.tahun !== +tahun || !butuhLaporan(row)) return null;
  const k = kelengkapanLaporan(row);
  return { aktif: true, tahun, status: k.status, status_label: k.label, kelengkapan: k.persen, lengkap: k.lengkap, total: k.total, deadline: p.deadline, sisa_hari: p.sisa_hari, urgensi: p.urgensi, level: p.level, pesan: pesanPengingatLaporan(tahun, row, p.sisa_hari), link: LAP_LINK };
}

// Pengingat otomatis untuk ormas: dokumen hampir/sudah kedaluwarsa, konfirmasi Legal Standing, Laporan Kegiatan Tahunan.
export function cekPengingatOrmas() {
  try {
    const periode = periodePengingatLaporan();
    db.transaction(() => {
      for (const o of db.prepare('select * from ormas').all()) {
        const e = expiryInfo(o);
        for (const [kunci, label, x] of [['SKTO', 'SKTO', e.skto], ['Legal Standing', LEGAL_NAME, e.legal]]) {
          if (!x.tgl || x.hari > 30) continue;
          const lewat = x.hari < 0;
          notifOrmas(o.id, {
            kategori: lewat ? 'Required Action' : 'Warning', jenis: 'kedaluwarsa', kunci: `exp:${kunci}:${x.tgl}:${lewat ? 'lewat' : '30'}`,
            judul: `${label} ${lewat ? 'sudah kedaluwarsa' : 'segera berakhir'}`,
            pesan: `${label} berlaku s/d ${tglIndo(x.tgl)} (${lewat ? `sudah lewat ${-x.hari} hari` : x.hari === 0 ? 'berakhir hari ini' : `${x.hari} hari lagi`}). Mohon perbarui lewat menu Data Ormas.`,
          });
        }
        const ls = o.legal_status || '';
        if (ls === '') notifOrmas(o.id, { kategori: 'Required Action', jenis: 'legal', kunci: 'legal:konfirmasi', judul: `Konfirmasi status ${LEGAL_NAME}`, pesan: `Mohon jawab pertanyaan "Apakah sudah memiliki ${LEGAL_NAME}?" pada menu Data Ormas.` });
        else if (ls === 'tidak') notifOrmas(o.id, { kategori: 'Information', jenis: 'legal', kunci: 'legal:tidak', judul: `Informasi ${LEGAL_NAME}`, pesan: `Ormas Anda tercatat belum memiliki ${LEGAL_NAME}, jadi Anda tidak perlu mengisi data dokumennya. Jika nanti sudah memilikinya, ubah statusnya di menu Data Ormas.` });
        // Batch 8: pengingat laporan aktif 1 Desember s/d 10 Januari tahun berikutnya,
        // dengan hitung mundur dan warna yang makin mendesak di dashboard ormas.
        if (periode) {
          const lap = db.prepare('select status,dokumentasi_key from laporan_tahunan where ormas_id=? and tahun=?').get(o.id, periode.tahun);
          if (butuhLaporan(lap)) {
            // Hanya satu pengingat laporan per ormas per tahun. Saat tingkat urgensi berubah,
            // pengingat lama dihapus agar yang baru tampil sebagai belum dibaca (naik perhatian).
            const kunci = `lap:${periode.tahun}:${periode.level}`;
            db.prepare("delete from notifikasi_ormas where ormas_id=? and jenis='laporan' and kunci like ? and kunci<>?")
              .run(o.id, `lap:${periode.tahun}:%`, kunci);
            notifOrmas(o.id, {
              kategori: 'Required Action', jenis: 'laporan',
              kunci,
              judul: `Pengingat Laporan Kegiatan Tahunan ${periode.tahun}`,
              pesan: pesanPengingatLaporan(periode.tahun, lap, periode.sisa_hari),
              perbarui: true,
            });
          }
        }
      }
    })();
  } catch (e) { console.error('Pengecekan pengingat ormas gagal:', e.message); }
}

// ---------- Batch 6: data dashboard ormas ----------
// Tiga dokumen inti yang wajib. Salinan Badan Hukum dipindahkan ke blok Legal Standing.
const PDF_WAJIB = [['sk_pengurusan', 'SK Pengurusan'], ['surat_domisili', 'Surat Keterangan Domisili'], ['program_kerja', 'Program Kerja']];
// Status per dokumen: Aktif | Akan Berakhir (<= 90 hari) | Segera Diperbarui (<= 30 hari) | Kedaluwarsa | Belum Memiliki Data
const statusMasa = (e, adaData) => {
  if (e.status === 'kedaluwarsa') return 'Kedaluwarsa';
  if (e.status === 'segera') return e.hari <= 30 ? 'Segera Diperbarui' : 'Akan Berakhir';
  if (e.status === 'aman' || e.status === 'seumur_hidup') return 'Aktif';
  if (e.status === 'tidak_terbaca') return 'Segera Diperbarui';
  return adaData ? 'Aktif' : 'Belum Memiliki Data';
};

// Baris perubahan_ormas belum tentu berarti ada perubahan aktif. Setelah semua item diputus,
// baris lama kadang tertinggal; jangan sampai membuat dashboard/admin mengira masih menunggu.
const perubahanAktifOf = (ormasId) => {
  const p = db.prepare('select data,logo_key,remove_logo from perubahan_ormas where ormas_id=?').get(ormasId);
  if (!p) return null;
  if (p.logo_key || p.remove_logo) return p;
  if (db.prepare("select 1 from perubahan_item where ormas_id=? and status in ('menunggu','perlu_perbaikan') limit 1").get(ormasId)) return p;
  if (db.prepare('select 1 from dokumen_ormas where ormas_id=? and pending=1 limit 1').get(ormasId)) return p;
  try {
    const data = JSON.parse(p.data || '{}');
    const field = [...new Set([...Object.keys(GRUP_CEK), 'link_dokumentasi', 'link_instagram', 'link_youtube', 'link_tiktok', 'cp_bagian'])];
    const resmi = db.prepare('select * from ormas where id=?').get(ormasId);
    if (resmi && field.some((k) => String(data[k] ?? '') !== String(resmi[k] ?? ''))) return p;
  } catch { /* data rusak tetap dianggap tidak aktif agar tidak memblokir */ }
  return null;
};

export function dashboardOf(o) {
  const th = tahunIni();
  const files = db.prepare('select id,jenis_dokumen,nama_file,uploaded_at,pending,status_verifikasi,catatan_verifikasi,perlu_verifikasi_ulang from dokumen_ormas where ormas_id=? and jenis_dokumen is not null order by pending, id').all(o.id);
  const has = (j) => files.find((d) => d.jenis_dokumen === j); // untuk tampilan:ikutsertakan berkas yang masih menunggu
  const e = expiryInfo(o), ls = o.legal_status || '';
  const verifDok = verifikasiOrmasOf(o.id, ls);
  const itemVerif = (j) => verifDok.items.find((x) => x.kode === j);
  // Penilaian memakai STATUS TERAKHIR per jenis: usulan baru yang menunggu tidak boleh dianggap lengkap
  // hanya karena berkas lama masih tersimpan sebagai versi resmi.
  const hasDisetujui = (j) => {
    const v = itemVerif(j);
    if (v) return v.status_verifikasi === 'disetujui' ? (files.find((d) => d.id === v.dokumen_id) || null) : null;
    // Dokumen opsional/non-verif item (mis. Company Profile, AD/ART) tidak masuk verifDok.items.
    // Gunakan berkas live terakhir yang sudah terverifikasi/disetujui admin; jangan biarkan
    // revisi pending menutupi berkas resmi yang sudah disetujui.
    const docs = files.filter((x) => x.jenis_dokumen === j);
    for (let i = docs.length - 1; i >= 0; i--) {
      const d = docs[i];
      if (!d.pending && (d.status_verifikasi === 'terverifikasi' || !d.status_verifikasi)) return d;
    }
    return null;
  };
  const menungguAcc = (j) => ['menunggu', 'menunggu_ulang'].includes(itemVerif(j)?.status_verifikasi);
  const statusSktoMasa = statusMasa(e.skto, true);
  const sktoVerif = itemVerif('skto');
  const statusSkto = sktoVerif.status_verifikasi === 'disetujui' ? statusSktoMasa : sktoVerif.label;
  const statusLegalMasa = statusMasa(e.legal, true);
  const masaBuruk = (x) => ['Akan Berakhir', 'Segera Diperbarui', 'Kedaluwarsa'].includes(statusMasa(x, true));
  const stLegal = statusLegal(o.id, ls);
  const legalLabel = stLegal.label + (ls === 'ya' && masaBuruk(e.legal) ? ` · ${statusLegalMasa}` : '');
  const permohonan = perubahanAktifOf(o.id);
  const pendingDocs = files.filter((f) => f.pending);
  const adaPerubahan = !!permohonan;
  // Status "menunggu" diambil dari keputusan per item, bukan dari keberadaan baris usulan lama.
  // Berkas/kolom yang sudah ditolak tidak ikut menandai "menunggu verifikasi admin".
  const itemMenunggu = verifDok.items.filter((x) => ['menunggu', 'menunggu_ulang'].includes(x.status_verifikasi));
  let menungguVerifikasi = itemMenunggu.length > 0 || (adaPerubahan && !verifDok.kolom.length && !verifDok.items.some((x) => x.tipe === 'dokumen' && x.status_verifikasi !== 'belum_diunggah'));
  let dataUsulan = {};
  try { dataUsulan = permohonan?.data ? JSON.parse(permohonan.data) : {}; } catch { dataUsulan = {}; }
  const legalFile = stLegal.dokumen || null;
  const berakhir = (x, raw) => (x.tgl ? tglIndo(x.tgl) : x.status === 'seumur_hidup' ? 'Seumur hidup' : raw || null);
  const diunggah = (d) => (d ? `Diunggah ${tglIndo(String(d.uploaded_at).slice(0, 10))}` : null);

  const dok = [];
  dok.push({ kode: 'skto', nama: 'SKTO', tanggal_berlaku: o.skto_tahun ? `Tahun ${o.skto_tahun}` : null, tanggal_berakhir: berakhir(e.skto, o.skto_berlaku_sd), hari: e.skto.hari ?? null,
    status: statusSkto, status_verifikasi: sktoVerif.status_verifikasi, catatan: sktoVerif.catatan, nama_file: sktoVerif.nama_file || null,
    keterangan: sktoVerif.status_verifikasi === 'perlu_perbaikan' ? `Perlu perbaikan: ${sktoVerif.catatan || 'periksa kembali berkas'}`
      : sktoVerif.status_verifikasi === 'menunggu' || sktoVerif.status_verifikasi === 'menunggu_ulang' ? 'PDF menunggu verifikasi admin'
        : sktoVerif.status_verifikasi === 'belum_diunggah' ? 'PDF SKTO belum diunggah' : null,
    link: '/portal/data#sec-skto' });
  {
    const statusDok = stLegal.kode === 'tidak_diperlukan' ? 'Belum Memiliki Data'
      : stLegal.kode === 'belum_diunggah' ? 'Belum Memiliki Data'
      : stLegal.kode === 'perlu_perbaikan' ? 'Perlu Perbaikan'
      : stLegal.kode === 'menunggu' ? 'Menunggu Verifikasi'
      : statusMasa(e.legal, true);
    const ket = stLegal.kode === 'belum_diunggah' && ls === 'ya' ? `Sudah memiliki ${LEGAL_NAME}, dokumen belum diunggah ke SIDOMAS`
      : stLegal.kode === 'belum_diunggah' ? `Status ${LEGAL_NAME} belum dikonfirmasi`
      : stLegal.kode === 'menunggu' ? 'Dokumen sudah diunggah, menunggu verifikasi admin'
      : stLegal.kode === 'perlu_perbaikan' ? `Perlu perbaikan: ${legalFile?.catatan_verifikasi || 'periksa kembali dokumen'}`
      : legalFile ? `Tersimpan${legalFile.uploaded_at ? ` · ${tglIndo(String(legalFile.uploaded_at).slice(0, 10))}` : ''}`
      : `Ormas belum memiliki ${LEGAL_NAME} (tidak wajib diisi)`;
    dok.push({
      kode: 'legal', nama: LEGAL_NAME, tanggal_berlaku: o.legal_tahun ? `Tahun ${o.legal_tahun}` : null,
      tanggal_berakhir: stLegal.kode === 'terverifikasi' ? berakhir(e.legal, o.legal_berlaku_sd) : null,
      hari: stLegal.kode === 'terverifikasi' ? e.legal.hari ?? null : null,
      status: statusDok, keterangan: ket, verifikasi: stLegal.kode,
      dokumen_id: legalFile?.id || null, nama_file: legalFile?.nama_file || null, catatan: legalFile?.catatan_verifikasi || null,
      link: '/portal/data#sec-legal',
    });
  }
  for (const [j, l] of PDF_WAJIB) {
    const d = has(j), vv = itemVerif(j);
    const ket = vv?.status_verifikasi === 'perlu_perbaikan' ? `Perlu perbaikan: ${vv.catatan || 'periksa kembali berkas'}`
      : ['menunggu', 'menunggu_ulang'].includes(vv?.status_verifikasi) ? (vv.status_verifikasi === 'menunggu_ulang' ? 'PDF revisi menunggu verifikasi admin' : 'Menunggu verifikasi admin')
        : vv?.status_verifikasi === 'belum_diunggah' ? 'Belum diunggah' : null;
    dok.push({ kode: j, nama: l, tanggal_berlaku: diunggah(d), tanggal_berakhir: d ? 'Tanpa masa berlaku' : null, hari: null,
      status: d ? 'Aktif' : 'Belum Memiliki Data', status_verifikasi: vv?.status_verifikasi || 'belum_diunggah', catatan: vv?.catatan || null,
      nama_file: vv?.nama_file || d?.nama_file || null,
      keterangan: ket, link: '/portal/data#sec-dokumen' });
  }
  for (const [j, l] of [['adart', 'AD/ART'], ['company_profile', 'Company Profile']]) {
    const d = has(j);
    dok.push({ kode: j, nama: l, opsional: true, tanggal_berlaku: diunggah(d), tanggal_berakhir: d ? 'Tanpa masa berlaku' : null, hari: null, status: d ? 'Aktif' : 'Belum Memiliki Data', keterangan: d ? (d.pending ? 'Menunggu verifikasi admin' : null) : 'Dokumen opsional, belum diunggah', nama_file: d?.nama_file || null, link: '/portal/data#sec-dokumen-tambahan' });
  }
  const wajib = dok.filter((d) => !d.opsional);
  const hitung = (s) => wajib.filter((d) => d.status === s).length;

  // Company Profile tidak lagi memakai checklist manual. Kelengkapan dihitung dari
  // berkas yang benar-benar diunggah/disetujui admin, sehingga tidak ada bagian yang
  // bisa "dicentang" tanpa bukti berkas.
  const cpFile = !!hasDisetujui('company_profile');
  const cpPending = !cpFile && files.some((f) => f.jenis_dokumen === 'company_profile' && f.pending);
  const cp = { ada_file: cpFile, terisi: cpFile ? 1 : 0, total: 1, kurang: cpFile ? [] : ['Company Profile'], status: cpFile ? 'Lengkap' : cpPending ? 'Menunggu Verifikasi' : 'Belum diunggah', link: '/portal/data#sec-company-profile' };

  const lap = db.prepare('select tahun,status,dikirim_at,catatan_admin,dokumentasi_key from laporan_tahunan where ormas_id=? order by tahun desc').all(o.id);
  const cur = lap.find((x) => x.tahun === th);
  const mulai = +String(o.created_at).slice(0, 4) || th;
  const lapSelesai = (x) => x.status === 'dikirim' || x.status === 'selesai';
  const lapLalu = th - 1 >= mulai && !lap.some((x) => x.tahun === th - 1 && lapSelesai(x));
  const kel = kelengkapanLaporan(cur);
  // Pada 1-10 Januari, pengingat berlaku untuk laporan tahun sebelumnya yang belum selesai.
  const periode = periodePengingatLaporan();
  const lapPengingat = periode ? (periode.tahun === th ? cur : db.prepare('select status,dokumentasi_key from laporan_tahunan where ormas_id=? and tahun=?').get(o.id, periode.tahun)) : null;
  const laporan = {
    tahun: th, status: kel.status, status_label: kel.label, kelengkapan: kel.persen, lengkap: kel.lengkap, total: kel.total,
    dikirim_at: cur?.dikirim_at || null, arsip: lap.filter(lapSelesai).length, tahun_lalu_belum: lapLalu ? th - 1 : null, link: LAP_LINK,
    pengingat: pengingatLaporanAktif(o, periode?.tahun ?? th, lapPengingat),
    bulan_pengingat: !!periode,
  };
  if (laporan.status === 'dikirim') menungguVerifikasi = true;

  const cek = [
    ['Identitas Ormas (logo, bentuk, bidang kegiatan, kemantren)', 'sec-identitas', !!(o.logo_key && o.bentuk && o.bidang_kegiatan && o.kemantren)],
    ['Nama Pengurus', 'sec-pengurus', !!(o.nama_ketua && o.sekretaris && o.bendahara)],
    ['Kontak dan Alamat (telepon ketua, telepon ormas, email, alamat)', 'sec-kontak', !!(o.nomor_whatsapp_ketua && o.telepon_ormas && o.email_ormas && o.alamat)],
    ['Jumlah Anggota', 'sec-anggota', o.anggota_total != null],
    // Legal Standing hanya dihitung lengkap bila "Sudah Memiliki" dan PDF sudah diverifikasi admin.
    // Status "Belum Memiliki" sengaja menurunkan persentase sampai status dikembalikan ke "Sudah Memiliki".
    // Status/usulan yang masih menunggu acc dibatalkan lewat grupMenunggu di bawah.
    [`Salinan Badan Hukum / Legal Standing (${legalLabel})`, 'sec-legal', stLegal.kode === 'terverifikasi' && !!(o.legal_jenis && o.nomor_sk) && !masaBuruk(e.legal)],
    [`Dokumen wajib (PDF${masaBuruk(e.skto) ? ` · SKTO ${statusSkto}` : ''})`, 'sec-dokumen', PDF_WAJIB.every(([j]) => hasDisetujui(j)) && !!hasDisetujui('skto') && !masaBuruk(e.skto)],
    // Laporan tahunan baru dihitung lengkap setelah admin menyetujui (status 'selesai').
    [`Laporan Kegiatan Tahunan ${th} (${kel.label} · ${kel.persen}% lengkap)`, 'laporan', laporan.status === 'selesai'],
  ];

  // Kelengkapan profil SELALU dihitung dari data yang sudah disetujui admin.
  // Usulan ormas yang masih menunggu verifikasi tidak boleh dihitung, walaupun isinya lengkap.
  const GRUP_CEK = {
    bentuk: 0, bidang_kegiatan: 0, kemantren: 0,
    nama_ketua: 1, sekretaris: 1, bendahara: 1,
    nomor_whatsapp_ketua: 2, telepon_ormas: 2, email_ormas: 2, alamat: 2,
    anggota_total: 3, anggota_perempuan: 3, anggota_lansia: 3, anggota_disabilitas: 3,
    legal_status: 4, legal_jenis: 4, nomor_sk: 4, legal_tahun: 4, legal_berlaku_sd: 4,
    skto_nomor: 5, skto_tahun: 5, skto_berlaku_sd: 5,
  };
  const grupMenunggu = new Set();
  // Usulan per kolom/logo yang menunggu keputusan menurunkan persentase sampai disetujui.
  for (const x of verifDok.kolom) {
    if (!['menunggu', 'menunggu_ulang'].includes(x.status_verifikasi)) continue;
    if (x.kode === 'logo') grupMenunggu.add(0);
    else if (GRUP_CEK[x.kode] != null) grupMenunggu.add(GRUP_CEK[x.kode]);
    else if (['link_dokumentasi', 'link_instagram', 'link_youtube', 'link_tiktok', 'cp_bagian'].includes(x.kode)) {
      // Item di luar grup utama tetap membuat profil "menunggu" (dikurangi satu poin di bawah).
      menungguVerifikasi = true;
    }
  }
  // Kompatibilitas usulan lama yang belum punya perubahan_item.
  if (adaPerubahan && !verifDok.kolom.length) {
    for (const [field, idx] of Object.entries(GRUP_CEK)) {
      if (String(dataUsulan[field] ?? '') !== String(o[field] ?? '')) grupMenunggu.add(idx);
    }
    if (permohonan?.logo_key || permohonan?.remove_logo) grupMenunggu.add(0);
  }
  if (menungguAcc(LEGAL_DOC)) grupMenunggu.add(4);
  if (menungguAcc('skto') || PDF_WAJIB.some(([j]) => menungguAcc(j))) grupMenunggu.add(5);
  const cekFinal = cek.map(([label, id, ok], i) => [
    grupMenunggu.has(i) ? `${label} (menunggu verifikasi admin)` : label,
    id,
    ok && !grupMenunggu.has(i),
  ]);
  let lengkap = cekFinal.filter((c) => c[2]).length;
  const lengkapSebelumPending = lengkap;
  // Perubahan seperti cp_bagian/link sosial tidak masuk 6 grup di atas, tetapi tetap harus menurunkan persen.
  if (menungguVerifikasi && lengkap === cekFinal.length) lengkap = Math.max(0, cekFinal.length - 1);
  const persenProfil = Math.round((lengkap / Math.max(1, cekFinal.length)) * 100);
  const perlu = cekFinal.filter((c) => !c[2]).map(([label, id]) => ({ label, link: id === 'laporan' ? laporan.link : `/portal/data#${id}` }));
  // Tampilkan dokumen wajib yang belum diunggah satu per satu (mis. SKTO), bukan hanya
  // label gabungan "Dokumen wajib (PDF)". Agar ormas langsung tahu berkas mana yang kurang
  // dan tabel monitoring di bawah tidak terasa bertentangan dengan daftar prioritas di atas.
  for (const d of dok.filter((x) => !x.opsional && x.kode !== 'legal' && (x.status_verifikasi === 'belum_diunggah' || x.status === 'Belum Memiliki Data'))) {
    perlu.push({ label: `${d.nama} belum diunggah`, link: d.link });
  }
  if (cp.status !== 'Lengkap') perlu.push({ label: `Company Profile (${cp.status.toLowerCase()})`, link: cp.link });
  for (const d of dok.filter((x) => ['Akan Berakhir', 'Segera Diperbarui', 'Kedaluwarsa'].includes(x.status))) perlu.push({ label: `${d.nama} (${d.status.toLowerCase()})`, link: d.link });
  if (lapLalu) perlu.push({ label: `Laporan Kegiatan Tahunan ${th - 1} belum dikirim`, link: laporan.link });

  // Penjelasan singkat: kenapa persentase turun, dibangun dari data yang benar-benar dipakai
  // untuk menghitung angka di atas (bukan dari catatan / dokumen opsional yang tidak dinilai).
  const alasanPenurunan = [];
  const tambahAlasan = (label, detail, link) => alasanPenurunan.push({ label, detail, link });
  const infoMasa = (x) => x.tgl ? `${tglIndo(x.tgl)}${x.hari != null ? ` (${x.hari < 0 ? `lewat ${-x.hari} hari` : `${x.hari} hari lagi`})` : ''}` : x.status === 'tidak_terbaca' ? 'tanggal belum terbaca' : '';
  const kurangField = (pasangan) => pasangan.filter(([k]) => !o[k]).map(([, l]) => l);
  const gabung = (daftar, empty) => (daftar.length ? `Belum terisi: ${daftar.join(', ')}.` : empty);

  if (!cekFinal[0][2]) {
    const k = kurangField([['logo_key', 'logo'], ['bentuk', 'bentuk ormas'], ['bidang_kegiatan', 'bidang kegiatan'], ['kemantren', 'kemantren']]);
    tambahAlasan('Identitas ormas', `${gabung(k, '')}${grupMenunggu.has(0) ? ' Ada perubahan identitas/logo yang menunggu verifikasi admin.' : ''}`.trim(), '/portal/data#sec-identitas');
  }
  if (!cekFinal[1][2]) {
    const k = kurangField([['nama_ketua', 'nama ketua'], ['sekretaris', 'sekretaris'], ['bendahara', 'bendahara']]);
    tambahAlasan('Nama pengurus', `${gabung(k, '')}${grupMenunggu.has(1) ? ' Perubahan susunan pengurus menunggu verifikasi admin.' : ''}`.trim(), '/portal/data#sec-pengurus');
  }
  if (!cekFinal[2][2]) {
    const k = kurangField([['nomor_whatsapp_ketua', 'telepon ketua'], ['telepon_ormas', 'telepon ormas'], ['email_ormas', 'email'], ['alamat', 'alamat']]);
    tambahAlasan('Kontak dan alamat', `${gabung(k, '')}${grupMenunggu.has(2) ? ' Perubahan kontak/alamat menunggu verifikasi admin.' : ''}`.trim(), '/portal/data#sec-kontak');
  }
  if (!cekFinal[3][2]) {
    tambahAlasan('Jumlah anggota', o.anggota_total == null ? 'Jumlah total anggota belum diisi.' : 'Perubahan jumlah anggota menunggu verifikasi admin.', '/portal/data#sec-anggota');
  }
  if (!cekFinal[4][2]) {
    let detail;
    if (grupMenunggu.has(4) && pendingDocs.some((f) => f.jenis_dokumen === LEGAL_DOC)) detail = `PDF ${LEGAL_NAME} terakhir masih menunggu verifikasi admin.`;
    else if (grupMenunggu.has(4)) detail = `Perubahan status/data ${LEGAL_NAME} masih menunggu verifikasi admin.`;
    else if (!ls) detail = `Status kepemilikan ${LEGAL_NAME} belum ditentukan.`;
    else if (ls === 'tidak') detail = `Status ${LEGAL_NAME} ditetapkan "Belum Memiliki", sehingga belum dihitung lengkap. Bila ternyata memiliki, ubah menjadi "Sudah Memiliki" dengan berkas terverifikasi.`;
    else if (stLegal.kode === 'belum_diunggah') detail = `Ormas tercatat sudah memiliki ${LEGAL_NAME}, tetapi PDF-nya belum diunggah.`;
    else if (stLegal.kode === 'menunggu') detail = `PDF ${LEGAL_NAME} menunggu verifikasi admin.`;
    else if (stLegal.kode === 'perlu_perbaikan') detail = `Admin meminta perbaikan: ${legalFile?.catatan_verifikasi || 'periksa kembali berkas'}.`;
    else if (masaBuruk(e.legal)) detail = `Masa berlaku ${LEGAL_NAME} ${statusLegalMasa.toLowerCase()}${infoMasa(e.legal) ? ` · ${infoMasa(e.legal)}` : ''}. Perbarui data lalu tunggu verifikasi admin.`;
    else if (!(o.legal_jenis && o.nomor_sk)) detail = `Jenis dan nomor SK ${LEGAL_NAME} belum lengkap.`;
    else detail = `${LEGAL_NAME} belum memenuhi syarat lengkap.`;
    tambahAlasan(LEGAL_NAME, detail, '/portal/data#sec-legal');
  }
  if (!cekFinal[5][2]) {
    const pendingPdf = pendingDocs.filter((f) => f.jenis_dokumen !== LEGAL_DOC).map((f) => dok.find((d) => d.kode === f.jenis_dokumen)?.nama || f.jenis_dokumen);
    const kurangPdf = [['skto', 'SKTO'], ...PDF_WAJIB].filter(([j]) => !hasDisetujui(j)).map(([, l]) => l);
    let detail;
    if (pendingPdf.length) detail = `PDF ${pendingPdf.join(', ')} masih menunggu verifikasi admin.`;
    else if (grupMenunggu.has(5)) detail = 'Perubahan data SKTO/dokumen wajib masih menunggu verifikasi admin.';
    else if (masaBuruk(e.skto)) detail = `Masa berlaku SKTO ${statusSkto.toLowerCase()}${infoMasa(e.skto) ? ` · ${infoMasa(e.skto)}` : ''}. Perbarui data lalu tunggu verifikasi admin.`;
    else if (kurangPdf.length) detail = `PDF belum diunggah atau belum disetujui: ${kurangPdf.join(', ')}.`;
    else detail = 'Dokumen wajib belum lengkap.';
    tambahAlasan('Dokumen wajib (PDF)', detail, '/portal/data#sec-dokumen');
  }
  if (!cekFinal[6][2]) {
    let detail;
    if (laporan.status === 'dikirim') detail = 'Laporan sudah dikirim dan menunggu verifikasi admin.';
    else if (laporan.status === 'revisi') detail = `Laporan dikembalikan untuk revisi${cur?.catatan_admin ? `: ${cur.catatan_admin}` : ''}.`;
    else if (lapLalu) detail = `Laporan tahun ${th - 1} belum dikirim.`;
    else detail = `Laporan tahun ${th} baru ${kel.persen}% lengkap (${kel.lengkap}/${kel.total} indikator) dan belum disetujui admin.`;
    tambahAlasan(`Laporan Kegiatan Tahunan ${th}`, detail, laporan.link);
  }
  if (menungguVerifikasi && lengkapSebelumPending === cekFinal.length) {
    tambahAlasan('Perubahan data', 'Ada perubahan data/Company Profile yang masih menunggu verifikasi admin. Persentase naik otomatis setelah admin menyetujui.', '/portal/data');
  }

  // ---- Batch 15: catatan diambil HANYA dari catatan admin yang tersimpan di database ----
  const catatan = catatanOf(o.id);

  // ---- Batch 13: status keamanan dokumen ----
  // Aman hanya jika dokumen wajib lengkap, tidak kedaluwarsa/akan berakhir, tidak ada
  // perubahan/revisi yang menunggu, dan status verifikasi admin sudah Lengkap.
  const masalahDok = [];
  const tambahMasalah = (nama, masalah, link, tingkat) => masalahDok.push({ nama, masalah, link, tingkat });
  if (o.catatan_penolakan) tambahMasalah('Data ormas', 'Ada permintaan revisi dari admin', '/portal/data', 'Perlu Perbaikan');
  for (const f of pendingDocs) tambahMasalah(dok.find((d) => d.kode === f.jenis_dokumen)?.nama || f.jenis_dokumen, 'PDF menunggu verifikasi admin', f.jenis_dokumen === 'skto' ? '/portal/data#sec-skto' : '/portal/data#sec-dokumen', 'Perlu Diperbarui');
  if (adaPerubahan && !pendingDocs.length) tambahMasalah('Data ormas', 'Perubahan menunggu verifikasi admin', '/portal/data', 'Perlu Diperbarui');
  if (lap.some((x) => x.status === 'revisi')) tambahMasalah(`Laporan Tahunan`, 'Dikembalikan untuk revisi', '/portal/laporan', 'Perlu Perbaikan');
  else if (laporan.status === 'dikirim') tambahMasalah('Laporan Tahunan', 'Menunggu verifikasi admin', laporan.link, 'Perlu Diperbarui');
  for (const d of dok.filter((x) => !x.opsional && x.kode !== 'legal')) {
    const vv = itemVerif(d.kode)?.status_verifikasi;
    if (vv === 'perlu_perbaikan') tambahMasalah(d.nama, `Perlu perbaikan: ${itemVerif(d.kode)?.catatan || 'periksa kembali berkas'}`, d.link, 'Perlu Perbaikan');
    else if (vv === 'menunggu' || vv === 'menunggu_ulang') tambahMasalah(d.nama, vv === 'menunggu_ulang' ? 'PDF revisi menunggu verifikasi admin' : 'PDF menunggu verifikasi admin', d.link, 'Perlu Diperbarui');
    else if (d.status === 'Belum Memiliki Data') tambahMasalah(d.nama, 'Belum diunggah', d.link, 'Perlu Dilengkapi');
    else if (d.status === 'Kedaluwarsa') tambahMasalah(d.nama, 'Sudah kedaluwarsa', d.link, 'Perlu Diperbarui');
    else if (['Akan Berakhir', 'Segera Diperbarui'].includes(d.status)) tambahMasalah(d.nama, d.status.toLowerCase(), d.link, 'Perlu Diperbarui');
  }
  for (const x of verifDok.kolom) {
    if (x.status_verifikasi === 'perlu_perbaikan') tambahMasalah(x.nama, `Perlu perbaikan: ${x.catatan || 'periksa kembali isian'}`, '/portal/data', 'Perlu Perbaikan');
    else if (x.status_verifikasi === 'menunggu' || x.status_verifikasi === 'menunggu_ulang') tambahMasalah(x.nama, 'Perubahan menunggu verifikasi admin', '/portal/data', 'Perlu Diperbarui');
  }
  if (ls === '') tambahMasalah(LEGAL_NAME, 'Status kepemilikan belum dikonfirmasi', '/portal/data#sec-legal', 'Perlu Dilengkapi');
  else if (ls === 'ya') {
    if (stLegal.kode === 'belum_diunggah') tambahMasalah(LEGAL_NAME, 'Sudah memiliki, tetapi dokumen belum diunggah', '/portal/data#sec-legal', 'Perlu Dilengkapi');
    else if (stLegal.kode === 'menunggu') tambahMasalah(LEGAL_NAME, 'Dokumen menunggu verifikasi admin', '/portal/data#sec-legal', 'Perlu Diperbarui');
    else if (stLegal.kode === 'perlu_perbaikan') tambahMasalah(LEGAL_NAME, `Dokumen perlu perbaikan: ${legalFile?.catatan_verifikasi || 'periksa kembali'}`, '/portal/data#sec-legal', 'Perlu Perbaikan');
    if (!(o.legal_jenis && o.nomor_sk)) tambahMasalah(LEGAL_NAME, 'Jenis dan nomor SK belum lengkap', '/portal/data#sec-legal', 'Perlu Dilengkapi');
    if (stLegal.kode === 'terverifikasi' && ['Kedaluwarsa'].includes(statusMasa(e.legal, true))) tambahMasalah(LEGAL_NAME, 'Masa berlaku sudah kedaluwarsa', '/portal/data#sec-legal', 'Perlu Diperbarui');
  } else if (ls === 'tidak') {
    tambahMasalah(LEGAL_NAME, 'Status "Belum Memiliki" belum memenuhi kelengkapan', '/portal/data#sec-legal', 'Perlu Dilengkapi');
  }
  if (cp.status !== 'Lengkap') tambahMasalah('Company Profile', cp.status.toLowerCase(), cp.link, 'Perlu Dilengkapi');
  const prioritas = ['Perlu Perbaikan', 'Perlu Dilengkapi', 'Perlu Diperbarui'];
  const statusKeamanan = prioritas.find((p) => masalahDok.some((m) => m.tingkat === p)) || 'Dokumen Aman';
  const keamanan_dokumen = {
    status: statusKeamanan,
    label: statusKeamanan === 'Dokumen Aman' ? 'DOKUMEN AMAN' : statusKeamanan.toUpperCase(),
    tone: statusKeamanan === 'Dokumen Aman' ? 'ok' : statusKeamanan === 'Perlu Perbaikan' ? 'bad' : 'warn',
    aman: statusKeamanan === 'Dokumen Aman',
    masalah: masalahDok.slice(0, 12),
    jumlah_masalah: masalahDok.length,
  };
  if (o.status_dokumen !== 'Lengkap' && statusKeamanan === 'Dokumen Aman') {
    keamanan_dokumen.status = 'Perlu Perbaikan'; keamanan_dokumen.label = 'PERLU PERBAIKAN'; keamanan_dokumen.tone = 'bad'; keamanan_dokumen.aman = false;
    keamanan_dokumen.masalah.push({ nama: 'Verifikasi admin', masalah: `Status dokumen: ${o.status_dokumen}`, link: '/portal/data', tingkat: 'Perlu Perbaikan' });
    keamanan_dokumen.jumlah_masalah++;
  }

  return {
    kode_ormas: o.kode_ormas, nama_ormas: o.nama_ormas,
    profil: { status_dokumen: o.status_dokumen, status_operasional: o.status_operasional, status_publikasi: o.status_publikasi, menunggu_verifikasi: menungguVerifikasi, updated_at: o.updated_at, lengkap, total: cekFinal.length, persen: persenProfil, alasan_penurunan: persenProfil < 100 ? alasanPenurunan : [] },
    company_profile: cp,
    legal: {
      status: ls, jenis: o.legal_jenis || '', nomor: o.nomor_sk || '', tahun: o.legal_tahun || '', berlaku_sd: berakhir(e.legal, o.legal_berlaku_sd),
      kepemilikan: ls === 'ya' ? 'Sudah Memiliki' : ls === 'tidak' ? 'Belum Memiliki' : 'Belum ditentukan',
      status_lengkap: stLegal.label, status_verifikasi: stLegal.kode, label_verifikasi: LEGAL_VERIF[stLegal.kode] || stLegal.kode,
      // Batch 14: centang hijau hanya untuk Legal Standing "Sudah Memiliki" yang terverifikasi.
      // "Belum Memiliki" tidak dianggap lengkap walaupun tidak wajib mengunggah PDF.
      lengkap: stLegal.kode === 'terverifikasi', perlu_upload: !!stLegal.perlu_upload,
      dokumen: legalFile ? { id: legalFile.id, nama_file: legalFile.nama_file, ukuran_file: legalFile.ukuran_file, uploaded_at: legalFile.uploaded_at, pending: !!legalFile.pending, catatan: legalFile.catatan_verifikasi || null, verifikasi_at: legalFile.verifikasi_at || null } : null,
      link: '/portal/data#sec-legal',
    },
    dokumen: dok,
    verifikasi_dokumen: verifDok,
    ringkasan_dokumen: { aktif: hitung('Aktif'), akan_berakhir: hitung('Akan Berakhir'), segera_diperbarui: hitung('Segera Diperbarui'), kedaluwarsa: hitung('Kedaluwarsa'), belum: hitung('Belum Memiliki Data') },
    akan_habis: dok.filter((d) => ['Akan Berakhir', 'Segera Diperbarui', 'Kedaluwarsa'].includes(d.status)),
    laporan, perlu_diperbarui: perlu, catatan_admin: catatan, keamanan_dokumen,
    notifikasi: {
      unread: db.prepare('select count(*) c from notifikasi_ormas where ormas_id=? and dibaca=0').get(o.id).c,
      items: db.prepare('select id,kategori,jenis,judul,pesan,dibaca,created_at from notifikasi_ormas where ormas_id=? order by id desc limit 30').all(o.id).map((x) => ({ ...x, dibaca: !!x.dibaca })),
    },
    pengumuman: db.prepare('select id,kategori,judul,pesan,created_at from pengumuman where aktif=1 and (ormas_id is null or ormas_id=?) order by id desc limit 5').all(o.id),
  };
}

// ---------- Batch 7: laporan kegiatan tahunan ----------
const LAP_TEXT = { rencana_program: ['Rencana program kegiatan', 5000], pelaksanaan_kegiatan: ['Pelaksanaan program kegiatan', 5000], sumber_dana: ['Sumber dana kegiatan', 500], penutup: ['Penutup', 3000], dokumentasi_link: ['Link dokumentasi', 500] };
const LAP_COLS = `id,ormas_id,tahun,rencana_program,pelaksanaan_kegiatan,biaya_kegiatan,sumber_dana,dokumentasi_link,dokumentasi_nama,penutup,status,catatan_admin,dikirim_at,created_at,updated_at,coalesce(dokumentasi_pending,0) dokumentasi_pending,(coalesce(dokumentasi_key,'')!='') as ada_dok,coalesce(status_tinjauan,'dilihat') status_tinjauan,label_tinjauan,ditinjau_at`;
function bacaLaporan(b, kirim, punyaPdf) {
  const v = {};
  for (const [k, [label, max]] of Object.entries(LAP_TEXT)) {
    v[k] = String(b[k] ?? '').trim();
    if (v[k].length > max) return { err: `Isian "${label}" terlalu panjang (maks. ${max} karakter)` };
  }
  const bi = String(b.biaya_kegiatan ?? '').trim();
  if (bi !== '' && !/^\d{1,13}$/.test(bi)) return { err: 'Besaran biaya kegiatan harus berupa angka rupiah tanpa titik atau koma' };
  v.biaya_kegiatan = bi === '' ? null : +bi;
  if (v.dokumentasi_link && !urlOk(v.dokumentasi_link)) return { err: 'Link dokumentasi harus diawali http:// atau https://' };
  // Laporan kegiatan tahunan berupa satu file PDF yang diunggah ormas; kolom teks tidak wajib diisi.
  if (kirim && !punyaPdf) return { err: 'Unggah file PDF laporan kegiatan tahunan sebelum mengirim' };
  return { v };
}

export function laporanStats(tahun = tahunIni()) {
  const rows = db.prepare(`select o.id, coalesce(l.status,'belum') status, (coalesce(l.dokumentasi_key,'')!='') ada_dok from ormas o left join laporan_tahunan l on l.ormas_id=o.id and l.tahun=? where (cast(substr(o.created_at,1,4) as integer) <= ? or l.id is not null)`).all(tahun, tahun);
  const n = (f) => rows.filter(f).length;
  const dikirim = n((x) => x.status === 'dikirim');
  const selesai = n((x) => x.status === 'selesai');
  const revisi = n((x) => x.status === 'revisi');
  const draft = n((x) => x.status === 'draft');
  const belum = n((x) => x.status === 'belum');
  return {
    tahun, total: rows.length,
    sudah_mengirim: dikirim + selesai,
    belum_mengirim: belum + draft,
    belum_lengkap: n((x) => x.status === 'belum' || (x.status === 'draft' && !x.ada_dok)),
    menunggu_verifikasi: dikirim,
    dikembalikan: revisi,
    selesai,
    // kompatibilitas dengan penamaan lama
    dikirim, draft, revisi, belum,
  };
}

export function setupBatch({ app, auth, portalAuth, upload, uploadPending, toDrive, siapkanFolderOrmas, promosiLaporan, fail, removeStored, sendPdf, cleanName, organizeOrmas, sinkronkanBerkasLokal, log, notifAdmin, driveWarning }) {
  const portalWho = (s) => ({ username: s.akun.username, nama_role: 'Ormas' });

  // ===== Dashboard ormas (Batch 6) =====
  app.get('/api/portal/dashboard', portalAuth(), (req, res) => { res.set('Cache-Control', 'no-store'); res.json(dashboardOf(req.portal.ormas)); });
  app.post('/api/portal/notifikasi/read-all', portalAuth(), (req, res) => {
    db.prepare('update notifikasi_ormas set dibaca=1 where ormas_id=?').run(req.portal.ormas.id);
    res.json({ ok: true });
  });
  app.post('/api/portal/notifikasi/:id/read', portalAuth(), (req, res) => {
    db.prepare('update notifikasi_ormas set dibaca=1 where id=? and ormas_id=?').run(+req.params.id, req.portal.ormas.id);
    res.json({ ok: true });
  });

  // ===== Laporan tahunan: sisi ormas (Batch 7) =====
  app.get('/api/portal/laporan', portalAuth(), (req, res) => {
    const th = tahunIni();
    res.json({ tahun_ini: th, tahun_min: th - 10, items: db.prepare(`select id,tahun,status,dikirim_at,updated_at,catatan_admin,biaya_kegiatan,(coalesce(dokumentasi_key,'')!='') as ada_dok from laporan_tahunan where ormas_id=? order by tahun desc`).all(req.portal.ormas.id) });
  });
  app.get('/api/portal/laporan/:tahun', portalAuth(), (req, res) => {
    const th = +req.params.tahun;
    if (!Number.isInteger(th)) return res.status(400).json({ error: 'Tahun laporan tidak valid' });
    const l = db.prepare(`select ${LAP_COLS} from laporan_tahunan where ormas_id=? and tahun=?`).get(req.portal.ormas.id, th);
    res.json(l || { tahun: th, status: 'belum' });
  });
  app.get('/api/portal/laporan/:tahun/dokumentasi', portalAuth(), (req, res) => {
    const l = db.prepare('select * from laporan_tahunan where ormas_id=? and tahun=?').get(req.portal.ormas.id, +req.params.tahun);
    if (!l?.dokumentasi_key) return res.status(404).json({ error: 'Dokumentasi tidak ditemukan' });
    req.admin = portalWho(req.portal);
    sendPdf(req, res, { storage_key: l.dokumentasi_key, mime_type: 'application/pdf', nama_file: l.dokumentasi_nama || 'dokumentasi.pdf', pending: !!l.dokumentasi_pending, ormas_id: l.ormas_id }, req.query.dl === '1', 'akses_dokumen_ormas');
  });
  // aksi=simpan (draf) atau aksi=kirim. Berkas dari ormas SELALU menunggu di data/pending;
  // baru masuk Google Drive/local resmi setelah admin menyetujui lewat "Tandai selesai".
  app.put('/api/portal/laporan/:tahun', portalAuth(), uploadPending, (req, res) => {
    const o = req.portal.ormas, th = +req.params.tahun, kirim = req.body?.aksi === 'kirim';
    if (!Number.isInteger(th) || th < tahunIni() - 10 || th > tahunIni()) return fail(req, res, 'Tahun laporan tidak valid');
    const ex = db.prepare('select * from laporan_tahunan where ormas_id=? and tahun=?').get(o.id, th);
    if (ex?.status === 'dikirim' || ex?.status === 'selesai') return fail(req, res, 'Laporan yang sudah dikirim atau selesai tidak dapat diubah. Hubungi admin bila perlu revisi.', 409);
    const f = req.files?.dokumentasi?.[0], rmDok = req.body?.hapus_dokumentasi === '1' && !f;
    const dokKey = f ? f.filename : rmDok ? null : ex?.dokumentasi_key ?? null;
    const dokPending = f ? 1 : rmDok ? 0 : ex?.dokumentasi_pending ?? 0;
    const { v, err } = bacaLaporan(req.body || {}, kirim, !!dokKey); if (err) return fail(req, res, err);
    const dokNama = f ? cleanName(f.originalname) : rmDok ? null : ex?.dokumentasi_nama ?? null;
    const status = kirim ? 'dikirim' : ex?.status === 'revisi' ? 'revisi' : 'draft';
    const t = now(), kirimAt = kirim ? t : ex?.dikirim_at ?? null;
    // Batch 11: kirim pertama = BARU; kirim ulang / perbaikan setelah revisi = DIPERBARUI.
    // Draf biasa tidak mengubah penanda agar badge tidak membengkak.
    const tinjauan = kirim ? (ex?.dikirim_at ? 'diperbarui' : 'baru') : ex?.status === 'revisi' ? 'diperbarui' : ex?.status_tinjauan || 'dilihat';
    const labelTinjauan = ['baru', 'diperbarui'].includes(tinjauan) ? tinjauan.toUpperCase() : ex?.label_tinjauan || null;
    db.transaction(() => {
      if (ex) db.prepare('update laporan_tahunan set rencana_program=?,pelaksanaan_kegiatan=?,biaya_kegiatan=?,sumber_dana=?,dokumentasi_link=?,dokumentasi_key=?,dokumentasi_pending=?,dokumentasi_nama=?,penutup=?,status=?,dikirim_at=?,status_tinjauan=?,label_tinjauan=?,updated_at=? where id=?')
        .run(v.rencana_program, v.pelaksanaan_kegiatan, v.biaya_kegiatan, v.sumber_dana, v.dokumentasi_link, dokKey, dokPending, dokNama, v.penutup, status, kirimAt, tinjauan, labelTinjauan, t, ex.id);
      else db.prepare('insert into laporan_tahunan(ormas_id,tahun,rencana_program,pelaksanaan_kegiatan,biaya_kegiatan,sumber_dana,dokumentasi_link,dokumentasi_key,dokumentasi_pending,dokumentasi_nama,penutup,status,dikirim_at,status_tinjauan,label_tinjauan,created_at,updated_at) values(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
        .run(o.id, th, v.rencana_program, v.pelaksanaan_kegiatan, v.biaya_kegiatan, v.sumber_dana, v.dokumentasi_link, dokKey, dokPending, dokNama, v.penutup, status, kirimAt, tinjauan, labelTinjauan, t, t);
    })();
    // Hanya berkas usulan lama yang dibuang. Berkas resmi/Drive lama sengaja dipertahankan sampai admin menyetujui berkas baru.
    if (ex?.dokumentasi_key && ex.dokumentasi_pending && (f || rmDok)) removeStored(ex.dokumentasi_key, true);
    log(req, 'laporan_tahunan', o.id, `${kirim ? 'Mengirim' : 'Menyimpan draf'} Laporan Kegiatan Tahunan ${th} (menunggu di server)`, 'berhasil', portalWho(req.portal));
    if (kirim) {
      notify({ jenis: 'ormas', judul: `${o.kode_ormas} mengirim Laporan Tahunan ${th}`, pesan: `Ormas (${o.nama_ormas}) mengirim Laporan Kegiatan Tahunan ${th}, CEK SELENGKAPNYA!`, ormasId: o.id });
      notifOrmas(o.id, { kategori: 'Information', jenis: 'laporan', judul: `Laporan Kegiatan Tahunan ${th} menunggu verifikasi`, pesan: `Laporan Kegiatan Tahunan ${th} sudah diterima admin dan berstatus Menunggu Verifikasi.`, kunci: `lap:${th}:dikirim` });
    }
    res.json({ ok: true, status });
  });

  // ===== Laporan tahunan: sisi admin (monitoring semua ormas) =====
  const summary = (th) => laporanStats(th);
  // Badge merah di menu Laporan Tahunan. Hitungan berasal dari penanda di database,
  // jadi tidak bertambah saat halaman dibuka ulang atau di-refresh.
  app.get('/api/admin/laporan/badge', auth('view_ormas'), (req, res) => {
    const rows = db.prepare(`select status_tinjauan, count(*) c from laporan_tahunan where status_tinjauan in ('baru','diperbarui') group by status_tinjauan`).all();
    const n = (s) => rows.find((x) => x.status_tinjauan === s)?.c || 0;
    const baru = n('baru'), diperbarui = n('diperbarui');
    res.set('Cache-Control', 'no-store');
    res.json({ count: baru + diperbarui, baru, diperbarui });
  });
  app.post('/api/admin/laporan/tinjau-semua', auth('manage_ormas'), (req, res) => {
    const r = db.prepare("update laporan_tahunan set status_tinjauan='dilihat',ditinjau_at=?,ditinjau_oleh=? where status_tinjauan in ('baru','diperbarui')").run(now(), req.admin.id);
    res.json({ ok: true, ditandai: r.changes });
  });
  app.post('/api/admin/laporan/:id/tinjau', auth('manage_ormas'), (req, res) => {
    const r = db.prepare("update laporan_tahunan set status_tinjauan='dilihat',ditinjau_at=?,ditinjau_oleh=? where id=? and status_tinjauan in ('baru','diperbarui')").run(now(), req.admin.id, +req.params.id);
    res.json({ ok: true, ditandai: r.changes });
  });
  app.get('/api/admin/laporan', auth('view_ormas'), (req, res) => {
    const th = Math.min(tahunIni(), Math.max(2000, +req.query.tahun || tahunIni()));
    const status0 = String(req.query.status || ''), q = String(req.query.q || '').trim();
    const status = status0 === 'menunggu_verifikasi' ? 'dikirim' : status0 === 'dikembalikan' ? 'revisi' : status0;
    const page = Math.max(1, +req.query.page || 1), size = 15;
    const w = ['(cast(substr(o.created_at,1,4) as integer) <= ? or l.id is not null)'], p = [th, th];
    if (q) { w.push('(o.nama_ormas like ? or o.kode_ormas like ?)'); p.push(`%${q}%`, `%${q}%`); }
    if (status === 'belum') w.push('l.id is null');
    else if (['draft', 'dikirim', 'revisi', 'selesai'].includes(status)) { w.push('l.status=?'); p.push(status); }
    const from = `from ormas o left join laporan_tahunan l on l.ormas_id=o.id and l.tahun=? where ${w.join(' and ')}`;
    const total = db.prepare(`select count(*) c ${from}`).get(...p).c;
    const items = db.prepare(`select o.id ormas_id,o.kode_ormas,o.nama_ormas,l.id laporan_id,coalesce(l.status,'belum') status,l.dikirim_at,l.updated_at,coalesce(l.dokumentasi_nama,'') dokumentasi_nama,(coalesce(l.dokumentasi_key,'')!='') ada_dok,coalesce(l.status_tinjauan,'dilihat') status_tinjauan,l.label_tinjauan ${from} order by case when l.status='dikirim' then 1 else 0 end, o.id limit ? offset ?`).all(...p, size, (page - 1) * size);
    const badge = db.prepare(`select count(*) c from laporan_tahunan where status_tinjauan in ('baru','diperbarui')`).get().c;
    res.json({ tahun: th, ringkasan: { tahun: th, ...summary(th), belum_ditinjau: badge }, items, total, page, pageSize: size });
  });
  app.get('/api/admin/laporan/ormas/:ormasId', auth('view_ormas'), (req, res) => {
    const o = db.prepare('select id,kode_ormas,nama_ormas from ormas where id=?').get(+req.params.ormasId);
    if (!o) return res.status(404).json({ error: 'Data ormas tidak ditemukan' });
    const items = db.prepare(`select ${LAP_COLS} from laporan_tahunan where ormas_id=? order by tahun desc`).all(o.id);
    // Membuka arsip berarti admin sedang meninjau; penanda dibersihkan sekali saja (idempoten).
    db.prepare("update laporan_tahunan set status_tinjauan='dilihat',ditinjau_at=?,ditinjau_oleh=? where ormas_id=? and status_tinjauan in ('baru','diperbarui')").run(now(), req.admin.id, o.id);
    res.json({ ormas: o, items });
  });
  app.get('/api/admin/laporan/:id/dokumentasi', auth('view_docs'), (req, res) => {
    const l = db.prepare('select * from laporan_tahunan where id=?').get(+req.params.id);
    if (!l?.dokumentasi_key) return res.status(404).json({ error: 'Dokumentasi tidak ditemukan' });
    sendPdf(req, res, { storage_key: l.dokumentasi_key, mime_type: 'application/pdf', nama_file: l.dokumentasi_nama || 'dokumentasi.pdf', pending: !!l.dokumentasi_pending, ormas_id: l.ormas_id }, req.query.dl === '1', 'akses_dokumen_admin');
  });
  app.post('/api/admin/laporan/:id/revisi', auth('manage_ormas'), (req, res) => {
    const l = db.prepare('select l.*,o.kode_ormas,o.nama_ormas from laporan_tahunan l join ormas o on o.id=l.ormas_id where l.id=?').get(+req.params.id);
    if (!l) return res.status(404).json({ error: 'Laporan tidak ditemukan' });
    if (l.status !== 'dikirim') return res.status(400).json({ error: 'Revisi hanya dapat diminta untuk laporan yang sudah dikirim' });
    const catatan = String(req.body?.catatan || '').trim().slice(0, 900);
    if (!catatan) return res.status(400).json({ error: 'Tulis catatan revisi agar ormas tahu apa yang perlu diperbaiki' });
    db.prepare(`update laporan_tahunan set status='revisi',catatan_admin=?,status_tinjauan='dilihat',ditinjau_at=?,ditinjau_oleh=?,updated_at=? where id=?`).run(catatan, now(), req.admin.id, now(), l.id);
    catatCatatanAdmin({ ormasId: l.ormas_id, sumber: 'revisi_laporan', kategori: 'Laporan', judul: `Revisi Laporan Tahunan ${l.tahun}`, isi: catatan, link: '/portal/laporan', oleh: req.admin.username });
    notifOrmas(l.ormas_id, { kategori: 'Required Action', jenis: 'revisi', judul: `Permintaan revisi Laporan Kegiatan Tahunan ${l.tahun}`, pesan: catatan });
    log(req, 'revisi_laporan', l.ormas_id, `Meminta revisi Laporan Kegiatan Tahunan ${l.tahun} ${l.kode_ormas}`);
    notifAdmin(req, `Meminta revisi Laporan Tahunan ${l.tahun} ${l.kode_ormas} (${l.nama_ormas})`, l.ormas_id);
    res.json({ ok: true });
  });
  // Batch 8: admin menyetujui laporan. Di titik inilah berkas pending dipindah ke Drive/local resmi.
  app.post('/api/admin/laporan/:id/selesai', auth('manage_ormas'), async (req, res) => {
    const l = db.prepare('select l.*,o.kode_ormas,o.nama_ormas from laporan_tahunan l join ormas o on o.id=l.ormas_id where l.id=?').get(+req.params.id);
    if (!l) return res.status(404).json({ error: 'Laporan tidak ditemukan' });
    if (l.status !== 'dikirim') return res.status(400).json({ error: 'Hanya laporan yang menunggu verifikasi yang dapat ditandai selesai' });
    let baru = l.dokumentasi_key;
    let fallbackDrive = false;
    try {
      if (l.dokumentasi_pending && l.dokumentasi_key) {
        const pindah = await promosiLaporan({ key: l.dokumentasi_key, nama: l.dokumentasi_nama, tahun: l.tahun, ormas: l });
        baru = pindah.key;
        fallbackDrive = !!pindah.fallback;
        if (fallbackDrive) console.warn(`[Drive] Laporan ${l.tahun} ${l.kode_ormas} disimpan lokal karena Google Drive tidak tersedia.`);
      }
    } catch (e) {
      return res.status(502).json({ error: `Laporan gagal dipindah ke penyimpanan resmi: ${e.message}` });
    }
    db.prepare(`update laporan_tahunan set status='selesai',dokumentasi_key=?,dokumentasi_pending=0,status_tinjauan='dilihat',ditinjau_at=?,ditinjau_oleh=?,updated_at=? where id=?`).run(baru, now(), req.admin.id, now(), l.id);
    if (baru && l.dokumentasi_key && baru !== l.dokumentasi_key) await removeStored(l.dokumentasi_key, !!l.dokumentasi_pending);
    organizeOrmas(l.ormas_id);
    if (fallbackDrive && typeof sinkronkanBerkasLokal === 'function') setTimeout(() => { sinkronkanBerkasLokal(l.ormas_id).catch((e) => console.error('[Drive] Sinkron susulan laporan gagal:', e.message)); }, 10000);
    notifOrmas(l.ormas_id, { kategori: 'Information', jenis: 'laporan', judul: `Laporan Kegiatan Tahunan ${l.tahun} selesai`, pesan: `Laporan Kegiatan Tahunan ${l.tahun} sudah diverifikasi admin dan tersimpan di penyimpanan resmi.`, kunci: `lap:${l.tahun}:selesai` });
    log(req, 'selesai_laporan', l.ormas_id, `Menyetujui Laporan Kegiatan Tahunan ${l.tahun} ${l.kode_ormas}: berkas dipindah dari pending ke Drive`);
    notifAdmin(req, `Laporan Tahunan ${l.tahun} ${l.kode_ormas} (${l.nama_ormas}) selesai`, l.ormas_id);
    res.json({ ok: true, ...(fallbackDrive && driveWarning ? { warning: driveWarning } : {}) });
  });

  // ===== Pengumuman SIDOMAS (tampil di dashboard semua ormas) =====
  const pengumumanOk = (b) => {
    const judul = String(b.judul || '').trim(), pesan = String(b.pesan || '').trim();
    if (judul.length < 3 || judul.length > 150) return { err: 'Judul pengumuman 3-150 karakter' };
    if (pesan.length < 3 || pesan.length > 1000) return { err: 'Isi pengumuman 3-1000 karakter' };
    return { judul, pesan, kategori: KATEGORI_NOTIF.includes(b.kategori) ? b.kategori : 'Information' };
  };
  app.get('/api/admin/pengumuman', auth('view_ormas'), (req, res) => res.json({ items: db.prepare(`select p.id,p.kategori,p.judul,p.pesan,p.aktif,p.created_at,p.ormas_id,o.kode_ormas,o.nama_ormas from pengumuman p left join ormas o on o.id=p.ormas_id order by p.id desc limit 100`).all().map((x) => ({ ...x, aktif: !!x.aktif })) }));
  app.post('/api/admin/pengumuman', auth('manage_ormas'), (req, res) => {
    const r = pengumumanOk(req.body || {}); if (r.err) return res.status(400).json({ error: r.err });
    const ormasId = req.body?.ormas_id ? +req.body.ormas_id : null;
    if (ormasId && !db.prepare('select 1 from ormas where id=?').get(ormasId)) return res.status(400).json({ error: 'Ormas tujuan tidak ditemukan' });
    const id = db.prepare('insert into pengumuman(kategori,judul,pesan,aktif,created_by,created_at,ormas_id) values(?,?,?,1,?,?,?)').run(r.kategori, r.judul, r.pesan, req.admin.id, now(), ormasId).lastInsertRowid;
    if (ormasId) {
      notifOrmas(ormasId, { kategori: r.kategori, jenis: 'instruksi', judul: r.judul, pesan: r.pesan });
      catatCatatanAdmin({ ormasId, sumber: 'instruksi_tertarget', kategori: 'Instruksi', judul: r.judul, isi: r.pesan, link: '/portal/dashboard', oleh: req.admin.username });
    }
    log(req, 'tambah_pengumuman', ormasId, `Menambah ${ormasId ? 'instruksi untuk ormas' : 'pengumuman'}: ${r.judul}`);
    notifAdmin(req, `Menambah pengumuman SIDOMAS: ${r.judul}`);
    res.json({ id });
  });
  app.put('/api/admin/pengumuman/:id', auth('manage_ormas'), (req, res) => {
    const p = db.prepare('select * from pengumuman where id=?').get(+req.params.id);
    if (!p) return res.status(404).json({ error: 'Pengumuman tidak ditemukan' });
    db.prepare('update pengumuman set aktif=? where id=?').run(req.body?.aktif ? 1 : 0, p.id);
    log(req, 'ubah_pengumuman', null, `${req.body?.aktif ? 'Mengaktifkan' : 'Menonaktifkan'} pengumuman: ${p.judul}`);
    res.json({ ok: true });
  });
  app.delete('/api/admin/pengumuman/:id', auth('manage_ormas'), (req, res) => {
    const p = db.prepare('select * from pengumuman where id=?').get(+req.params.id);
    if (!p) return res.status(404).json({ error: 'Pengumuman tidak ditemukan' });
    db.prepare('delete from pengumuman where id=?').run(p.id);
    log(req, 'hapus_pengumuman', null, `Menghapus pengumuman: ${p.judul}`);
    res.json({ ok: true });
  });
}
