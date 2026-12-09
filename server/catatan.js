// Batch 15 — Catatan Admin sungguhan.
// Semua teks di sini berasal dari input admin yang tersimpan di database (review pendaftaran,
// verifikasi identitas/CP/legal/dokumen, revisi laporan, permintaan revisi, atau instruksi
// yang ditujukan ke satu ormas). Tidak ada catatan bawaan/sistem yang dibuat otomatis.
import crypto from 'crypto';
import { db, getSetting, setSetting } from './db.js';

const now = () => new Date().toISOString();
const ringkas = (s) => String(s ?? '').trim().slice(0, 2000);
const hashIsi = (s) => crypto.createHash('sha256').update(String(s ?? '')).digest('hex').slice(0, 16);

// Simpan satu catatan. Kunci unik membuat penyimpanan ulang aman (idempoten), sedangkan
// isi yang berbeda selalu menghasilkan baris baru sehingga riwayat tetap terpelihara.
export function catatCatatanAdmin({ ormasId = null, pendaftaranId = null, sumber, kategori, judul, isi, link = null, oleh = 'admin', kunci = null, createdAt = null } = {}) {
  const teks = ringkas(isi);
  if (!teks) return null;
  const k = kunci || `${sumber}|${ormasId || pendaftaranId || 0}|${hashIsi(teks)}`;
  const r = db.prepare(`insert or ignore into catatan_admin
    (ormas_id,pendaftaran_id,sumber,kategori,judul,isi,link,status,dibuat_oleh,kunci,created_at)
    values(?,?,?,?,?,?,?,'buka',?,?,?)`)
    .run(ormasId || null, pendaftaranId || null, String(sumber), String(kategori), String(judul).slice(0, 200), teks, link ? String(link).slice(0, 200) : null, String(oleh).slice(0, 80), k, createdAt || now());
  return r.changes ? Number(r.lastInsertRowid) : null;
}

export function catatanOf(ormasId) {
  return db.prepare(`select id,sumber,kategori,judul,isi,link,status,dibuat_oleh,created_at
    from catatan_admin where ormas_id=? order by id desc`).all(ormasId).map((c) => ({
    ...c,
    selesai: c.status === 'selesai',
    tindak_lanjut: c.status === 'selesai' ? 'Selesai' : 'Perlu ditindaklanjuti',
  }));
}

// Riwayat keputusan admin dan unggahan ulang ormas untuk SATU dokumen.
// Dipakai agar jejak revisi tidak ikut hilang saat berkas diganti.
export function catatRiwayatDokumen({ ormasId, dokumenId = null, jenis, nama, namaFile = null, aksi, status = null, catatan = null, oleh = 'admin', createdAt = null, tipe = 'dokumen' } = {}) {
  if (!ormasId || !jenis || !aksi) return null;
  const r = db.prepare(`insert into riwayat_verifikasi_dokumen
    (ormas_id,dokumen_id,jenis_dokumen,nama_dokumen,nama_file,aksi,status,catatan,oleh,created_at,tipe)
    values(?,?,?,?,?,?,?,?,?,?,?)`)
    .run(ormasId, dokumenId ?? null, String(jenis), String(nama || jenis).slice(0, 160), namaFile ? String(namaFile).slice(0, 255) : null,
      String(aksi).slice(0, 40), status ? String(status).slice(0, 40) : null, catatan ? ringkas(catatan) : null, String(oleh).slice(0, 80), createdAt || now(), String(tipe).slice(0, 20));
  return Number(r.lastInsertRowid);
}

export function riwayatDokumenOf(ormasId, jenis = null, limit = 60) {
  const sql = `select id,dokumen_id,jenis_dokumen,nama_dokumen,nama_file,aksi,status,catatan,oleh,created_at,tipe
    from riwayat_verifikasi_dokumen where ormas_id=?${jenis ? ' and jenis_dokumen=?' : ''} order by id desc limit ?`;
  return jenis ? db.prepare(sql).all(ormasId, jenis, limit) : db.prepare(sql).all(ormasId, limit);
}

// Isi data lama yang memang berasal dari admin. Dijalankan sekali; memakai kunci deterministik
// sehingga tidak menduplikasi catatan yang sudah dibuat lewat endpoint setelah upgrade.
export function backfillCatatan() {
  if (getSetting('batch15_catatan_admin') === 'done') return;
  db.transaction(() => {
    for (const o of db.prepare('select id,catatan_verifikasi,catatan_penolakan from ormas').all()) {
      catatCatatanAdmin({ ormasId: o.id, sumber: 'verifikasi_identitas', kategori: 'Verifikasi', judul: 'Catatan verifikasi admin', isi: o.catatan_verifikasi, link: '/portal/data', kunci: `verifikasi_identitas|ormas:${o.id}` });
      catatCatatanAdmin({ ormasId: o.id, sumber: 'permintaan_revisi', kategori: 'Revisi', judul: 'Permintaan revisi data', isi: o.catatan_penolakan, link: '/portal/data', kunci: `permintaan_revisi|ormas:${o.id}` });
    }
    for (const l of db.prepare(`select l.id,l.tahun,l.catatan_admin,o.id ormas_id from laporan_tahunan l join ormas o on o.id=l.ormas_id where l.status='revisi' and l.catatan_admin is not null`).all()) {
      catatCatatanAdmin({ ormasId: l.ormas_id, sumber: 'revisi_laporan', kategori: 'Laporan', judul: `Revisi Laporan Tahunan ${l.tahun}`, isi: l.catatan_admin, link: '/portal/laporan', kunci: `revisi_laporan|laporan:${l.id}` });
    }
    for (const p of db.prepare(`select id,ormas_id,catatan,status from pendaftaran_ormas where ormas_id is not null and catatan is not null and status in ('dikembalikan','ditolak','disetujui')`).all()) {
      catatCatatanAdmin({ ormasId: p.ormas_id, pendaftaranId: p.id, sumber: 'pendaftaran', kategori: 'Pendaftaran', judul: 'Catatan pemeriksaan pendaftaran', isi: p.catatan, link: '/portal/data', kunci: `pendaftaran|pend:${p.id}` });
    }
    for (const r of db.prepare(`select r.id,r.catatan,r.label,p.ormas_id from pendaftaran_riwayat r join pendaftaran_ormas p on p.id=r.pendaftaran_id where r.oleh='admin' and r.catatan is not null and p.ormas_id is not null`).all()) {
      catatCatatanAdmin({ ormasId: r.ormas_id, sumber: 'riwayat_pendaftaran', kategori: 'Pendaftaran', judul: r.label || 'Catatan pendaftaran', isi: r.catatan, link: '/portal/data', kunci: `riwayat_pendaftaran|riwayat:${r.id}` });
    }
    for (const it of db.prepare(`select i.id,i.item_key,i.catatan,p.ormas_id from pendaftaran_item i join pendaftaran_ormas p on p.id=i.pendaftaran_id where i.status='revisi' and i.catatan is not null and p.ormas_id is not null`).all()) {
      catatCatatanAdmin({ ormasId: it.ormas_id, sumber: 'revisi_item', kategori: 'Pendaftaran', judul: `Revisi item: ${it.item_key}`, isi: it.catatan, link: '/portal/data', kunci: `revisi_item|item:${it.id}` });
    }
    for (const n of db.prepare(`select id,ormas_id,judul,pesan,created_at from notifikasi_ormas where jenis in ('catatan_admin','instruksi')`).all()) {
      catatCatatanAdmin({ ormasId: n.ormas_id, sumber: 'instruksi_tertarget', kategori: 'Instruksi', judul: n.judul, isi: n.pesan, link: '/portal/dashboard', kunci: `instruksi_tertarget|notif:${n.id}`, createdAt: n.created_at });
    }
    setSetting('batch15_catatan_admin', 'done');
  })();
}

// Sumber catatan yang diizinkan. Semua berasal dari input admin yang tersimpan; tidak ada teks bawaan sistem.
export const SUMBER_CATATAN = {
  pendaftaran: { kategori: 'Pendaftaran', judul: 'Catatan pemeriksaan pendaftaran', link: '/portal/data' },
  identitas: { kategori: 'Verifikasi', judul: 'Catatan verifikasi identitas', link: '/portal/data#sec-identitas' },
  company_profile: { kategori: 'Company Profile', judul: 'Catatan tinjauan Company Profile', link: '/portal/data#sec-company-profile' },
  legal: { kategori: 'Salinan Badan Hukum / Legal Standing', judul: 'Catatan tinjauan Salinan Badan Hukum / Legal Standing', link: '/portal/data#sec-legal' },
  dokumen: { kategori: 'Dokumen', judul: 'Catatan tinjauan dokumen', link: '/portal/data#sec-dokumen' },
  laporan: { kategori: 'Laporan', judul: 'Catatan tinjauan laporan tahunan', link: '/portal/laporan' },
  revisi: { kategori: 'Revisi', judul: 'Permintaan revisi dari admin', link: '/portal/data' },
  instruksi: { kategori: 'Instruksi', judul: 'Instruksi dari admin', link: '/portal/dashboard' },
};

export function setupCatatan({ app, auth, portalAuth, log }) {
  app.post('/api/admin/ormas/:id/catatan', auth('manage_ormas'), (req, res) => {
    const o = db.prepare('select id,kode_ormas from ormas where id=?').get(+req.params.id);
    if (!o) return res.status(404).json({ error: 'Data ormas tidak ditemukan' });
    const sumber = SUMBER_CATATAN[String(req.body?.sumber || '')];
    if (!sumber) return res.status(400).json({ error: 'Sumber catatan tidak dikenal' });
    const isi = String(req.body?.isi || '').trim().slice(0, 2000);
    if (!isi) return res.status(400).json({ error: 'Isi catatan tidak boleh kosong' });
    const judul = String(req.body?.judul || '').trim().slice(0, 200) || sumber.judul;
    // Catatan yang ditulis admin selalu menjadi baris baru, termasuk bila isinya sama dengan catatan lama.
    const unik = `manual|${o.id}|${Date.now()}|${Math.random().toString(36).slice(2)}`;
    const id = catatCatatanAdmin({ ormasId: o.id, sumber: String(req.body.sumber), kategori: sumber.kategori, judul, isi, link: sumber.link, oleh: req.admin.username, kunci: unik });
    if (!id) return res.status(400).json({ error: 'Catatan gagal disimpan' });
    db.prepare(`insert or ignore into notifikasi_ormas(ormas_id,kategori,jenis,judul,pesan,dibaca,created_at) values(?,?,?,?,?,0,?)`)
      .run(o.id, 'Information', 'catatan_admin', judul, isi, now());
    if (log) log(req, 'tambah_catatan_admin', o.id, `Menambah catatan ${sumber.kategori} untuk ${o.kode_ormas}`);
    res.json({ ok: true, id });
  });
  app.post('/api/portal/catatan/:id/selesai', portalAuth(), (req, res) => {
    const r = db.prepare("update catatan_admin set status='selesai' where id=? and ormas_id=?").run(+req.params.id, req.portal.ormas.id);
    if (!r.changes) return res.status(404).json({ error: 'Catatan tidak ditemukan' });
    res.json({ ok: true });
  });
}
