import { findBad } from './inputfilter.js';
import ExcelJS from 'exceljs';
import 'dotenv/config';
import express from 'express';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import rateLimit from 'express-rate-limit';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import multer from 'multer';
import nodemailer from 'nodemailer';
import crypto from 'crypto';
import dns from 'dns';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { db, DATA_DIR, SECRET, PERMS, getSetting as S, setSetting } from './db.js';
import { driveOn, driveUpload, driveDownload, driveDelete, driveOrganize, driveEnsureFolder, driveDeleteFolder } from './drive.js';
import { backupDb } from './backup.js';
import { setupFitur, notify, withExpiry, expiryInfo, dokKedaluwarsa, cekKedaluwarsa } from './fitur.js';
import { setupBatch, normalizeLegal, legalStats, sktoStats, laporanStats, notifOrmas, cekPengingatOrmas, LEGAL_STATUS, LEGAL_DOC, statusLegal, verifikasiDokumenOf, verifikasiOrmasOf, DOK_VERIF_LABEL } from './batch.js';
import { createHardening, passwordError, PW_MSG, PW_POLICY } from './hardening.js';
import { setupTracking, cekTracking, terbitkanAkses, siapkanItemPendaftaran, catatRiwayat, statusLabel } from './tracking.js';
import { catatCatatanAdmin, catatRiwayatDokumen, catatanOf, riwayatDokumenOf, backfillCatatan, setupCatatan, SUMBER_CATATAN } from './catatan.js';

try { dns.setDefaultResultOrder?.('ipv4first'); } catch {} // jaringan dengan IPv6 bermasalah tidak membuat koneksi ke Gmail/Drive macet

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// Jalankan fn; jika gagal karena gangguan jaringan sesaat, coba lagi dengan jeda (ms) pada daftar `jeda`.
const retry = async (fn, jeda = [1500, 4000]) => {
  let err;
  for (let i = 0; i <= jeda.length; i++) {
    try { return await fn(i); } catch (e) { err = e; if (i < jeda.length) await new Promise((r) => setTimeout(r, jeda[i])); }
  }
  throw err;
};
// Server tidak boleh mati hanya karena satu proses latar belakang (email/Drive/backup) gagal
process.on('unhandledRejection', (e) => console.error('Kesalahan latar belakang (diabaikan):', e?.message || e));
// Penguatan keamanan: batas koneksi realtime, pencabutan token sesi, aturan password, batas WhatsApp (lihat hardening.js)
const hd = createHardening({ db, jwt, secret: SECRET });
const PORT = +process.env.PORT || 3001;
const now = () => new Date().toISOString();
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(new Date());
// Dokumen inti yang wajib untuk setiap ormas. Salinan Badan Hukum kini pindah ke blok
// Legal Standing: hanya berlaku bila status kepemilikan "ya" (diunggah sebagai PDF legal).
// SKTO tetap slot tersendiri, laporan tahunan/AD-ART/Company Profile tetap opsional.
const DOK_WAJIB = ['sk_pengurusan', 'surat_domisili', 'program_kerja'];
const DOC_TYPES = { sk_pengurusan: 'SK Pengurusan', surat_domisili: 'Surat Keterangan Domisili', program_kerja: 'Program Kerja', badan_hukum: 'Salinan Badan Hukum', skto: 'SKTO', legal: 'Salinan Badan Hukum / Legal Standing', dokumentasi: 'Laporan Kegiatan Tahunan', adart: 'AD/ART', company_profile: 'Company Profile' };
// Dokumen opsional: laporan tahunan, AD/ART, Company Profile, dan Salinan Badan Hukum
// (badan_hukum dipertahankan agar data lama tetap terbaca, tetapi formulir baru memakai legal).
const OPT_DOCS = ['dokumentasi', 'adart', 'company_profile', 'badan_hukum'];
const REQ_DOCS = [...DOK_WAJIB, 'skto'];
const PPT_MIME = ['application/vnd.ms-powerpoint', 'application/vnd.openxmlformats-officedocument.presentationml.presentation'];
const docMime = (jenis, nama) => (jenis !== 'company_profile' ? 'application/pdf' : /\.pptx$/i.test(nama) ? PPT_MIME[1] : /\.ppt$/i.test(nama) ? PPT_MIME[0] : 'application/pdf');
// Batch 9: tidak ada lagi PDF "terkunci"; semua dokumen ormas yang dipublikasikan terbuka di katalog.
const klas = () => 'publik';
const VALIDASI = ['Terdata', 'Terdaftar', 'Teregister'];
const INT_FIELDS = ['anggota_perempuan', 'anggota_lansia', 'anggota_disabilitas', 'anggota_total'];
const urlOk = (v) => { try { const u = new URL(v); return u.protocol === 'http:' || u.protocol === 'https:'; } catch { return false; } };
// Instagram: boleh berupa tautan lengkap, @username, atau username saja
const igUrl = (v) => {
  v = String(v || '').trim();
  if (!v || /^https?:\/\//i.test(v)) return v;
  const u = v.replace(/^@/, '').replace(/^(www\.)?instagram\.com\//i, '').replace(/[/?#].*$/, '');
  return /^[A-Za-z0-9._]{1,30}$/.test(u) ? `https://www.instagram.com/${u}/` : v;
};
const KEMANTREN = ['Danurejan', 'Gedongtengen', 'Gondokusuman', 'Gondomanan', 'Jetis', 'Kotagede', 'Kraton', 'Mantrijeron', 'Mergangsan', 'Ngampilan', 'Pakualaman', 'Tegalrejo', 'Umbulharjo', 'Wirobrajan'];
const DOC_ST = ['Lengkap', 'Belum Lengkap', 'Perlu Diverifikasi', 'Tidak Berlaku', 'Kedaluwarsa'];
const OPS_ST = ['Aktif', 'Tidak Aktif'];
const PUB_ST = ['Publik', 'Disembunyikan'];
const FILES = path.join(DATA_DIR, 'files');
const LOGOS = path.join(DATA_DIR, 'logos');
const PENDING = path.join(DATA_DIR, 'pending'); // berkas kiriman ormas yang menunggu verifikasi (belum ke katalog/Google Drive)

// ---------- Generator akun portal ormas (autentikasi utama, BUKAN password harian) ----------
const ALPHA = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789';
const rnd = (n) => Array.from({ length: n }, () => ALPHA[crypto.randomInt(ALPHA.length)]).join('');
// Kata sandi awal yang dibuat sistem juga harus memenuhi kebijakan yang sama dengan input admin/ormas.
const generatedPassword = () => {
  const ambil = (s) => s[crypto.randomInt(s.length)];
  for (let attempt = 0; attempt < 20; attempt++) {
    const chars = [ambil('abcdefghjkmnpqrstuvwxyz'), ambil('ABCDEFGHJKMNPQRSTUVWXYZ'), ambil('23456789'), ambil('!@#$%'), ...rnd(6).split('')];
    for (let i = chars.length - 1; i > 0; i--) { const j = crypto.randomInt(i + 1); [chars[i], chars[j]] = [chars[j], chars[i]]; }
    const p = chars.join('');
    if (!passwordError(p)) return p;
  }
  return `${rnd(9)}!`; // jaring pengaman: tetap memenuhi aturan panjang/simbol
};
const DUMMY_HASH = bcrypt.hashSync('dummy', 8);

// ---------- Log ----------
function log(req, jenis, ormasId, ringkasan, hasil = 'berhasil', who) {
  const a = who || req?.admin;
  db.prepare('insert into log_aktivitas(admin_id,nama_pengguna,role,jenis_aktivitas,ormas_id,ringkasan,waktu_aktivitas,hasil) values(?,?,?,?,?,?,?,?)')
    .run(a?.id ?? null, a?.username ?? 'pengunjung', a?.nama_role ?? '-', jenis, ormasId ?? null, String(ringkasan).slice(0, 300), now(), hasil);
}
// Notifikasi untuk admin lain (lonceng + notifikasi HP) setiap kali admin mengubah data
const notifAdmin = (req, judul, ormasId = null) => notify({ jenis: 'admin', judul, pesan: `Admin (${req.admin.username}) Telah Memperbarui, CEK SELENGKAPNYA!`, ormasId, actor: req.admin });

// ---------- Auth ----------
// Token sesi memuat jti (identitas, bisa dicabut saat logout) dan pv (berubah saat password berubah, sehingga sesi lama mati)
function getAdmin(req) {
  try {
    const p = jwt.verify(req.cookies?.sid, SECRET);
    if (hd.isRevoked(p.jti)) return null;
    const a = db.prepare('select a.*, r.nama_role, r.permissions from admin a join roles r on r.id=a.role_id where a.id=?').get(p.id);
    if (!a || a.status_akun !== 'aktif' || p.pv !== hd.pvOf(a.password_hash)) return null;
    a.perms = JSON.parse(a.permissions);
    return a;
  } catch { return null; }
}
const auth = (perm, allowMust = false) => (req, res, next) => {
  const a = getAdmin(req);
  if (!a) return res.status(401).json({ error: 'Sesi tidak valid, silakan login kembali' });
  if (a.must_change && !allowMust) return res.status(403).json({ error: 'GANTI_PASSWORD' });
  if (perm && !a.perms.includes(perm)) return res.status(403).json({ error: 'Anda tidak memiliki izin untuk tindakan ini' });
  req.admin = a; next();
};
// Aturan password (Batch 16): kebijakan tunggal di hardening.js, juga dikirim ke browser lewat API.
const validPassword = (p, ctx = []) => passwordError(p, ctx) === null;
function setAdminCookie(res, a) {
  const mins = +S('session_minutes') || 120;
  res.cookie('sid', jwt.sign({ id: a.id, jti: hd.newJti(), pv: hd.pvOf(a.password_hash) }, SECRET, { expiresIn: mins * 60 }), { httpOnly: true, sameSite: 'strict', secure: process.env.COOKIE_SECURE === 'true', maxAge: mins * 60000 });
}

// ---------- Upload ----------
const magicOk = (f) => {
  const b = Buffer.alloc(12); const fd = fs.openSync(f.path, 'r'); fs.readSync(fd, b, 0, 12, 0); fs.closeSync(fd);
  if (f.fieldname === 'company_profile') return b.subarray(0, 4).toString() === '%PDF' || (b[0] === 0x50 && b[1] === 0x4b && b[2] === 3 && b[3] === 4) || (b[0] === 0xd0 && b[1] === 0xcf && b[2] === 0x11 && b[3] === 0xe0);
  if (f.fieldname !== 'logo') return b.subarray(0, 4).toString() === '%PDF';
  return (b[0] === 0x89 && b.subarray(1, 4).toString() === 'PNG') || (b[0] === 0xff && b[1] === 0xd8) || (b.subarray(0, 4).toString() === 'RIFF' && b.subarray(8, 12).toString() === 'WEBP');
};
const sniffImg = (p) => { const b = Buffer.alloc(4); const fd = fs.openSync(p, 'r'); fs.readSync(fd, b, 0, 4, 0); fs.closeSync(fd); return b[0] === 0x89 ? 'image/png' : b[0] === 0xff ? 'image/jpeg' : 'image/webp'; };
const allUploaded = (req) => Object.values(req.files || {}).flat();
const isDrive = (k) => String(k || '').startsWith('gd:'); // storage_key 'gd:<id>' = tersimpan di Google Drive
const cleanup = (req) => allUploaded(req).forEach((f) => (isDrive(f.filename) ? driveDelete(f.filename.slice(3)) : fs.rm(f.path, { force: true }, () => {})));
const fail = (req, res, msg, code = 400) => {
  cleanup(req);
  if (req.driveFolder?.baru && req.driveFolder?.kode) driveDeleteFolder(req.driveFolder.kode); // folder baru dibatalkan ikut kosong
  return res.status(code).json({ error: msg });
};
// Filter input: input yang mengandung pola XSS / SQL injection ditolak dan dicatat di Log Aktivitas (isi input TIDAK dicatat)
const blocked = (req, res, hit) => {
  try { log(req, 'input_diblokir', null, `Input ditolak (${hit.why}) pada kolom "${hit.key}" - ${req.method} ${req.path}`, 'ditolak'); } catch {}
  return fail(req, res, `Input pada kolom "${hit.key}" ditolak karena mengandung ${hit.why} yang tidak diperbolehkan. Hapus karakter tersebut lalu coba lagi.`);
};
const unlink = (dir, key) => key && fs.rm(path.join(dir, path.basename(key)), { force: true }, () => {});
const removeStored = (key, pending = false) => (isDrive(key) ? driveDelete(key.slice(3)) : unlink(pending ? PENDING : FILES, key));
// Versi awaited: dipakai saat mengganti berkas agar file lama benar-benar hilang dari Drive sebelum respons dikirim.
const hapusStored = async (key, pending = false) => {
  if (!key) return;
  if (isDrive(key)) await driveDelete(key.slice(3));
  else fs.rmSync(path.join(pending ? PENDING : FILES, path.basename(key)), { force: true });
};
const logoCache = new Map(); // cache logo dari Google Drive agar halaman katalog tetap cepat
const removeLogoFile = (key) => {
  if (!key) return;
  if (isDrive(key)) { logoCache.delete(key.slice(3)); driveDelete(key.slice(3)); } else unlink(LOGOS, key);
};
const hapusLogo = async (key) => {
  if (!key) return;
  if (isDrive(key)) { logoCache.delete(key.slice(3)); await driveDelete(key.slice(3)); }
  else fs.rmSync(path.join(LOGOS, path.basename(key)), { force: true });
};
// Merapikan PDF + logo satu ormas ke folder Drive-nya ("Ormas-001 - Nama Ormas"). Berjalan di latar belakang setelah data tersimpan.
function organizeOrmas(id) {
  if (!driveOn()) return;
  const o = db.prepare('select kode_ormas,nama_ormas,logo_key from ormas where id=?').get(id);
  if (!o) return;
  const ids = [...db.prepare('select storage_key from dokumen_ormas where ormas_id=? and pending=0').all(id).map((r) => r.storage_key), ...db.prepare('select dokumentasi_key k from laporan_tahunan where ormas_id=?').all(id).map((r) => r.k), o.logo_key].filter(isDrive).map((k) => k.slice(3));
  if (!ids.length) return;
  driveOrganize(o.kode_ormas, o.nama_ormas, ids).catch((e) => console.error(`Gagal merapikan folder Drive ${o.kode_ormas}:`, e.message));
}

// --- Jaring pengaman Drive --------------------------------------------------
// Approval memakai batas waktu pendek supaya admin tidak menunggu lama. Bila satu
// berkas (mis. Company Profile 7 MB) melewati batas itu, berkas disimpan lokal.
// Fungsi ini mencoba mengunggah ulang berkas resmi yang masih lokal ke Drive,
// lalu memperbarui storage_key. Aman dijalankan berulang karena clientKey stabil.
const sinkronAktif = new Set();
const kunciSinkronDok = (o, d) => {
  // Pakai clientKey yang sama dengan proses pendaftaran bila ada, supaya upload
  // yang sebelumnya sempat timeout tidak menghasilkan berkas ganda.
  const p = db.prepare(`select p.id pid,pd.id did from pendaftaran_dokumen pd join pendaftaran_ormas p on p.id=pd.pendaftaran_id
    where p.ormas_id=? and pd.jenis=? and (pd.local_key=? or pd.storage_key=?) order by pd.id desc limit 1`)
    .get(o.id, d.jenis_dokumen, d.storage_key, d.storage_key);
  return p ? `pendaftaran:${p.pid}:dok:${p.did}` : `${o.kode_ormas}:${d.jenis_dokumen}:${path.basename(String(d.storage_key))}`;
};
const kunciSinkronLogo = (o) => {
  const p = db.prepare('select id from pendaftaran_ormas where ormas_id=? and (logo_local_key=? or logo_key=?) order by id desc limit 1')
    .get(o.id, o.logo_key, o.logo_key);
  return p ? `pendaftaran:${p.id}:logo` : `${o.kode_ormas}:logo:${path.basename(String(o.logo_key))}`;
};
async function sinkronkanSatuOrmas(o, hasil) {
  for (const d of db.prepare("select * from dokumen_ormas where ormas_id=? and pending=0 and storage_key is not null and storage_key<>'' and storage_key not like 'gd:%'").all(o.id)) {
    const src = path.join(FILES, path.basename(String(d.storage_key)));
    if (!fs.existsSync(src)) continue;
    try {
      const id = await driveUpload(src, `${dokLabel(d.jenis_dokumen)} - ${d.nama_file}`, {
        kind: 'pdf', mime: docMime(d.jenis_dokumen, d.nama_file), kode: o.kode_ormas, nama: o.nama_ormas,
        clientKey: kunciSinkronDok(o, d),
      });
      const key = 'gd:' + id;
      db.prepare('update dokumen_ormas set storage_key=? where id=?').run(key, d.id);
      fs.rmSync(src, { force: true });
      hasil.diunggah += 1;
      console.log(`[Drive] Sinkron ${o.kode_ormas}: ${dokLabel(d.jenis_dokumen)} berhasil diunggah ke Drive.`);
    } catch (e) {
      hasil.gagal += 1;
      console.error(`[Drive] Sinkron ${o.kode_ormas}: ${dokLabel(d.jenis_dokumen)} gagal:`, e.message);
    }
  }
  if (o.logo_key && !isDrive(o.logo_key)) {
    const src = path.join(LOGOS, path.basename(String(o.logo_key)));
    if (fs.existsSync(src)) {
      try {
        const id = await driveUpload(src, `Logo - ${o.nama_ormas || 'logo'}`, {
          kind: 'logo', mime: sniffImg(src), kode: o.kode_ormas, nama: o.nama_ormas,
          clientKey: kunciSinkronLogo(o),
        });
        db.prepare('update ormas set logo_key=? where id=?').run('gd:' + id, o.id);
        fs.rmSync(src, { force: true });
        hasil.diunggah += 1;
        console.log(`[Drive] Sinkron ${o.kode_ormas}: logo berhasil diunggah ke Drive.`);
      } catch (e) {
        hasil.gagal += 1;
        console.error(`[Drive] Sinkron ${o.kode_ormas}: logo gagal:`, e.message);
      }
    }
  }
  for (const l of db.prepare("select * from laporan_tahunan where ormas_id=? and dokumentasi_pending=0 and dokumentasi_key is not null and dokumentasi_key<>'' and dokumentasi_key not like 'gd:%'").all(o.id)) {
    const src = path.join(FILES, path.basename(String(l.dokumentasi_key)));
    if (!fs.existsSync(src)) continue;
    try {
      const id = await driveUpload(src, `Laporan Kegiatan Tahunan ${l.tahun} - ${cleanName(l.dokumentasi_nama || 'laporan.pdf')}`, {
        kind: 'pdf', mime: 'application/pdf', kode: o.kode_ormas, nama: o.nama_ormas,
        clientKey: `laporan:${l.tahun}:${path.basename(String(l.dokumentasi_key))}`,
      });
      db.prepare('update laporan_tahunan set dokumentasi_key=? where id=?').run('gd:' + id, l.id);
      fs.rmSync(src, { force: true });
      hasil.diunggah += 1;
      console.log(`[Drive] Sinkron ${o.kode_ormas}: laporan ${l.tahun} berhasil diunggah ke Drive.`);
    } catch (e) {
      hasil.gagal += 1;
      console.error(`[Drive] Sinkron ${o.kode_ormas}: laporan ${l.tahun} gagal:`, e.message);
    }
  }
}
const sinkronkanBerkasLokal = async (ormasId = null) => {
  const hasil = { diunggah: 0, gagal: 0 };
  if (!driveOn()) return hasil;
  const list = ormasId ? db.prepare('select * from ormas where id=?').all(+ormasId) : db.prepare('select * from ormas order by id').all();
  for (const o of list) {
    if (sinkronAktif.has(o.id)) continue;
    sinkronAktif.add(o.id);
    try { await sinkronkanSatuOrmas({ ...o }, hasil); }
    catch (e) { hasil.gagal += 1; console.error(`[Drive] Sinkron ${o.kode_ormas} gagal:`, e.message); }
    finally { sinkronAktif.delete(o.id); }
  }
  if (hasil.diunggah || hasil.gagal) console.log(`[Drive] Sinkron selesai: ${hasil.diunggah} berhasil, ${hasil.gagal} gagal.`);
  return hasil;
};
const ensureOrmasFolder = async (kode, nama, opts = {}) => {
  if (!driveOn()) return null;
  const f = await driveEnsureFolder(kode, String(nama || '').trim() || 'Tanpa Nama', opts);
  // Apps Script mengembalikan satu id folder untuk pdf dan logo.
  const id = f.folder || f.pdf;
  return { folder: id, pdf: id, logo: id, nama: f.nama, baru: !!f.baru, kode };
};
const DRIVE_WARNING = 'Google Drive sedang tidak dapat dihubungi. Berkas disimpan di penyimpanan lokal server; verifikasi tetap berhasil dan sinkronisasi ke Drive dapat menyusul.';
// Drive bersifat best-effort: gangguan jaringan tidak boleh memblokir verifikasi/unggah.
const siapkanDrive = async (kode, nama, opts = {}) => {
  if (!driveOn()) return { folder: null, fallback: false };
  try { return { folder: await ensureOrmasFolder(kode, nama, opts), fallback: false }; }
  catch (e) { console.error(`Google Drive tidak tersedia untuk ${kode}, memakai penyimpanan lokal:`, e.message); return { folder: null, fallback: true }; }
};
// Pindahkan berkas dari pending ke storage resmi. Jika Drive gagal, jatuh ke folder lokal FILES/LOGOS.
// `uploaded`/`moved` dipakai pemanggil untuk rollback bila transaksi DB gagal.
const pindahKeResmi = async ({ src, key, dir, folder, fallback = false, nama, mime, kind, kode, namaOrmas, uploaded, moved, driveOpts = {} }) => {
  if (!driveOn() || fallback || !folder) {
    const dst = path.join(dir, path.basename(String(key)));
    if (path.resolve(src) !== path.resolve(dst)) fs.renameSync(src, dst);
    moved.push([dst, src]);
    return { key, local: true };
  }
  try {
    const g = await driveUpload(src, nama, { kind, mime, kode, nama: namaOrmas, parent: kind === 'logo' ? folder.logo : folder.pdf, ...driveOpts });
    uploaded.push(g);
    return { key: 'gd:' + g, local: false };
  } catch (e) {
    console.error(`Google Drive gagal menyimpan ${nama}, memakai penyimpanan lokal:`, e.message);
    const dst = path.join(dir, path.basename(String(key)));
    if (path.resolve(src) !== path.resolve(dst)) fs.renameSync(src, dst);
    moved.push([dst, src]);
    return { key, local: true };
  }
};
// Middleware: pastikan folder ormas tersedia SEBELUM toDrive mengunggah berkas.
const siapkanFolderOrmas = async (req, res, next) => {
  if (!driveOn()) return next();
  const id = req.portal?.ormas?.id || +req.params.id;
  const kode = req.newKode || db.prepare('select kode_ormas from ormas where id=?').get(id)?.kode_ormas;
  if (!kode) return next(); // handler berikutnya yang akan mengembalikan 404
  const nama = String(req.body?.nama_ormas || '').trim() || req.portal?.ormas?.nama_ormas || db.prepare('select nama_ormas from ormas where kode_ormas=?').get(kode)?.nama_ormas || 'Tanpa Nama';
  try {
    const siap = await siapkanDrive(kode, nama);
    req.driveFolder = siap.folder;
    req.driveFallback = siap.fallback;
    if (siap.fallback) req.driveWarning = DRIVE_WARNING;
    next();
  } catch (e) { cleanup(req); console.error('Gagal menyiapkan folder Drive:', e); return res.status(502).json({ error: `Gagal menyiapkan folder Drive ormas: ${e.message}` }); }
};
// Kode ormas dialokasikan lebih dulu supaya folder bisa dibuat sebelum berkas diunggah.
const ambilKodeOrmas = (req, res, next) => {
  const seq = db.transaction(() => { const n = +S('ormas_seq') + 1; setSetting('ormas_seq', n); return n; }).immediate();
  req.newKode = 'Ormas-' + String(seq).padStart(3, '0');
  next();
};
const sniffBuf = (b) => (b[0] === 0x89 ? 'image/png' : b[0] === 0xff ? 'image/jpeg' : 'image/webp');
const cleanName = (n) => Buffer.from(n, 'latin1').toString('utf8').replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').slice(0, 150);
// Admin menyetujui laporan: pindahkan berkas dari data/pending ke Drive (atau folder resmi lokal jika Drive nonaktif).
// Nama file di Drive menyertakan tahun laporan agar arsip mudah dibedakan.
const promosiLaporan = async ({ key, nama, tahun, ormas }) => {
  const src = path.join(PENDING, path.basename(String(key || '')));
  if (!key || !fs.existsSync(src)) throw new Error('Berkas laporan tidak ditemukan di penyimpanan sementara');
  const label = `Laporan Kegiatan Tahunan ${tahun} - ${cleanName(nama || 'laporan.pdf')}`;
  const siap = await siapkanDrive(ormas.kode_ormas, ormas.nama_ormas);
  const r = await pindahKeResmi({ src, key, dir: FILES, folder: siap.folder, fallback: siap.fallback, nama: label, mime: 'application/pdf', kind: 'pdf', kode: ormas.kode_ormas, namaOrmas: ormas.nama_ormas, uploaded: [], moved: [], driveOpts: { clientKey: `laporan:${tahun}:${path.basename(String(key || ''))}` } });
  if (!r.local) fs.rmSync(src, { force: true });
  return { key: r.key, fallback: siap.fallback || (r.local && driveOn()) };
};
const makeUpload = (toPending) => (req, res, next) => {
  const m = multer({
    storage: multer.diskStorage({
      destination: (r, f, cb) => cb(null, toPending ? PENDING : f.fieldname === 'logo' ? LOGOS : FILES),
      filename: (r, f, cb) => cb(null, crypto.randomBytes(16).toString('hex') + (f.fieldname === 'logo' ? '.img' : f.fieldname === 'company_profile' ? '.dat' : '.pdf')), // nama dibuat sistem
    }),
    limits: { fileSize: (+S('max_pdf_mb') || 20) * 1048576, files: 10 },
    fileFilter: (r, f, cb) => {
      const ok = f.fieldname === 'logo' ? /^image\/(png|jpe?g|webp)$/.test(f.mimetype) : f.fieldname === 'company_profile' ? (f.mimetype === 'application/pdf' || PPT_MIME.includes(f.mimetype) || f.mimetype === 'application/octet-stream') && /\.(pdf|pptx?)$/i.test(f.originalname) : !!DOC_TYPES[f.fieldname] && f.mimetype === 'application/pdf';
      cb(ok ? null : new Error('Dokumen harus berformat PDF (Company Profile boleh PPT/PPTX), dan logo PNG/JPG/WEBP'), ok);
    },
  }).fields([{ name: 'logo', maxCount: 1 }, ...Object.keys(DOC_TYPES).map((n) => ({ name: n, maxCount: 1 }))]);
  m(req, res, (err) => {
    if (err) { cleanup(req); return res.status(400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? `Ukuran file melebihi batas ${S('max_pdf_mb')} MB` : err.message }); }
    const bad = allUploaded(req).find((f) => !magicOk(f));
    if (bad) return fail(req, res, `File "${cleanName(bad.originalname)}" bukan berkas yang valid`);
    const hit = findBad(req.body); // filter input untuk form multipart
    if (hit) return blocked(req, res, hit);
    next();
  });
};
const upload = makeUpload(false);
const uploadPending = makeUpload(true); // dipakai portal ormas: berkas disimpan lokal dulu sampai admin memverifikasi

// Jika Google Drive diaktifkan (GDRIVE_URL + GDRIVE_SECRET di .env), PDF dan logo diunggah LANGSUNG
// ke folder ormas yang sudah disiapkan (req.driveFolder). Jika validasi gagal, cleanup() ikut menghapus file di Drive.
const toDrive = async (req, res, next) => {
  if (!driveOn()) return next();
  const files = allUploaded(req);
  const folder = req.driveFolder; // sudah disiapkan middleware siapkanFolderOrmas
  const fallback = req.driveFallback || !folder;
  // Laporan tahunan: sertakan tahun dari filter pada nama file di Google Drive.
  const tahunLaporan = /^\d{4}$/.test(String(req.params?.tahun || '')) ? String(req.params.tahun) : '';
  let adaFallback = fallback;
  // Upload berurutan: Apps Script mengunci folder ormas, jadi parallel upload sering menunggu lock
  // sampai melewati batas waktu. drive.js juga mengantre + mengulang panggilan yang sementara gagal.
  for (const f of files) {
    if (fallback) continue;
    const logo = f.fieldname === 'logo';
    const dasar = logo ? 'Logo' : f.fieldname === 'dokumentasi' ? 'Laporan Kegiatan Tahunan' : DOC_TYPES[f.fieldname] || f.fieldname;
    const label = f.fieldname === 'dokumentasi' && tahunLaporan ? `${dasar} ${tahunLaporan}` : dasar;
    try {
      const id = await driveUpload(f.path, `${label} - ${cleanName(f.originalname)}`, {
        kind: logo ? 'logo' : 'pdf',
        mime: logo ? f.mimetype : docMime(f.fieldname, f.originalname),
        kode: folder.kode,
        nama: folder.nama,
        parent: logo ? folder.logo : folder.pdf,
        clientKey: `${folder.kode}:${f.fieldname}:${path.basename(String(f.path))}`,
      });
      f.filename = 'gd:' + id;
      fs.rm(f.path, { force: true }, () => {});
    } catch (e) {
      console.error(`Google Drive gagal untuk ${label}, berkas tetap disimpan lokal:`, e.message);
      adaFallback = true; // f.filename lokal dari multer sudah siap dipakai DB
    }
  }
  if (adaFallback) req.driveWarning = DRIVE_WARNING;
  next();
};

// ---------- App ----------
const app = express();
if (process.env.TRUST_PROXY) {
  app.set('trust proxy', +process.env.TRUST_PROXY || process.env.TRUST_PROXY);
} else {
  // Dev default: Vite proxy / reverse proxy lokal mengirim X-Forwarded-For.
  // trust proxy aktif hanya untuk loopback agar express-rate-limit tidak error/keliru identifikasi IP.
  app.set('trust proxy', 'loopback');
}
// Peta mini di halaman ormas memakai iframe Google Maps, jadi frame-src diizinkan khusus untuk itu
app.use(helmet({ contentSecurityPolicy: { directives: { ...helmet.contentSecurityPolicy.getDefaultDirectives(), 'frame-src': ["'self'", 'https://www.google.com', 'https://maps.google.com'] } } }));
app.use(express.json({ limit: '100kb' }));
app.use(cookieParser());
app.use('/api', (req, res, next) => { const hit = findBad(req.body) || findBad(req.query); return hit ? blocked(req, res, hit) : next(); }); // filter input: JSON + query string

// --- Realtime (Server-Sent Events): beri sinyal ke semua browser tiap ada perubahan data ---
// Dibatasi: maksimal 300 koneksi total dan 10 per alamat IP (lihat hardening.js) agar tidak bisa dipakai menghabiskan sumber daya server.
// Saat dev, browser menghubungi SSE langsung di :3001, jadi perlu CORS sederhana (tanpa cookie).
app.use('/api/live', (req, res, next) => {
  res.set('Access-Control-Allow-Origin', '*');
  next();
});
const liveClients = new Set();
const liveBroadcast = () => {
  for (const r of liveClients) {
    if (r.destroyed || r.writableEnded || r.writable === false) { liveClients.delete(r); continue; }
    try { r.write(`event: tick\ndata: ${Date.now()}\n\n`); }
    catch { liveClients.delete(r); }
  }
};
app.get('/api/live', (req, res) => {
  if (!hd.liveAllow(req, liveClients)) {
    // Jangan 429 JSON: EventSource akan retry tiap 2 detik. Tutup stream dengan retry lama.
    res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' });
    return res.end('retry: 30000\n\n');
  }
  res.liveIp = req.ip;
  res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
  res.flushHeaders(); res.write('retry: 2000\n\n'); liveClients.add(res);
  req.on('close', () => liveClients.delete(res));
});
setInterval(() => { for (const r of liveClients) { if (!r.destroyed && !r.writableEnded) { try { r.write(': ping\n\n'); } catch {} } } }, 20000).unref();
setInterval(liveBroadcast, 15000).unref(); // perubahan berbasis waktu (kedaluwarsa, status laporan)

// Gabungkan beberapa mutasi yang terjadi berdekatan menjadi satu tick agar tidak ada badai GET.
let broadcastTimer = null;
const broadcastSoon = () => {
  if (broadcastTimer) return;
  broadcastTimer = setTimeout(() => { broadcastTimer = null; liveBroadcast(); }, 400);
};
app.use('/api', (req, res, next) => {
  // Status maintenance dan sesi harus selalu segar. Tanpa ini, browser/proxy bisa
  // menyajikan jawaban lama sehingga situs tampak masih dalam mode pemeliharaan.
  res.set('Cache-Control', 'no-store');
  // Semua perubahan data (termasuk pendaftaran dari halaman publik) memicu pembaruan angka realtime.
  // Autentikasi tidak disiarkan; reset password portal tetap disiarkan lewat endpoint /admin/ormas/:id/portal-reset.
  const authPath = /^\/(auth|portal\/(login|logout|change-password|forgot|reset))/.test(req.path);
  if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && !authPath) res.on('finish', () => { if (res.statusCode < 400) broadcastSoon(); });
  next();
});
// --- Mode pemeliharaan ---
const MAINTENANCE_FILE = path.join(__dirname, '../maintenance_web.html');
const MAINTENANCE_MSG = 'Website sedang dalam mode pemeliharaan. Halaman akan kembali normal setelah pemeliharaan selesai.';
const maintenanceOn = () => S('maintenance_mode') === 'true';
const maintenanceMsg = () => String(S('maintenance_message') || '').trim() || MAINTENANCE_MSG;
const adminBypassesMaint = (a) => !!a && (a.nama_role === 'Super Admin' || (Array.isArray(a.perms) && a.perms.includes('manage_settings')));
app.use((req, res, next) => {
  if (!/^\/api\//.test(req.path)) return next();
  const exempt = /^\/api\/(public|auth|portal|live|logo|admin)(\/|$)/.test(req.path);
  const a = getAdmin(req);
  const bypass = maintenanceOn() && adminBypassesMaint(a);
  if (exempt) { res.set('Cache-Control', 'no-store'); return next(); }
  if (maintenanceOn() && !bypass) return res.status(503).json({ error: maintenanceMsg(), code: 'MAINTENANCE' });
  return next();
});

const limiter = (extra = {}) => rateLimit({ windowMs: 15 * 60 * 1000, limit: () => +S('login_max_attempts') || 10, standardHeaders: true, legacyHeaders: false, message: { error: 'Terlalu banyak percobaan. Silakan coba lagi beberapa menit lagi.' }, ...extra });
const loginLimiter = limiter(), forgotLimiter = limiter({ limit: 5 });

// ===== Publik =====
// Browser memakai kebijakan yang SAMA dengan server untuk checklist password realtime.
app.get('/api/public/password-policy', (req, res) => res.json({ ...PW_POLICY, message: PW_MSG }));
app.get('/api/public/meta', (req, res) => {
  // Ringkasan untuk beranda publik. Hanya menghitung data yang memang sudah tampil di katalog.
  const total_public = db.prepare(`select count(*) c from ormas where status_publikasi='Publik'`).get().c;
  const total_aktif = db.prepare(`select count(*) c from ormas where status_publikasi='Publik' and status_operasional='Aktif'`).get().c;
  const total_kegiatan = db.prepare(`select count(*) c from laporan_tahunan l join ormas o on o.id=l.ormas_id where o.status_publikasi='Publik' and l.status in ('dikirim','selesai')`).get().c;
  const pengumuman = db.prepare(`select id,kategori,judul,pesan,created_at from pengumuman where aktif=1 and ormas_id is null order by id desc limit 5`).all();
  res.json({
    app_name: S('app_name'), catalog_public: S('catalog_public') === 'true', max_pdf_mb: +S('max_pdf_mb'), max_pdf_count: +S('max_pdf_count'),
    maintenance: { active: S('maintenance_mode') === 'true', message: S('maintenance_message') || '' },
    maintenance_bypass: maintenanceOn() && adminBypassesMaint(getAdmin(req)),
    total_public, total_aktif, total_kegiatan, pengumuman,
    categories: db.prepare('select id,nama_kategori,status_aktif from kategori order by urutan,id').all(),
  });
});
// Status mode perawatan dipakai gerbang tampilan di sisi klien. Server tetap melayani
// permintaan baca agar halaman dan isian yang sedang dikerjakan tidak hilang saat mode
// perawatan dimatikan; panel admin selalu dikecualikan di klien.
app.get('/api/public/maintenance', (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ active: S('maintenance_mode') === 'true', message: S('maintenance_message') || '', app_name: S('app_name') || 'SIDOMAS', pengumuman: db.prepare(`select id,kategori,judul,pesan,created_at from pengumuman where aktif=1 and ormas_id is null order by id desc limit 5`).all() });
});

const SORTS = { kode: 'o.id', nama: 'o.nama_ormas', ketua: 'o.nama_ketua', sk: 'o.nomor_sk', status: 'o.status_dokumen', kategori: 'k.nama_kategori', updated: 'o.updated_at' };
function listOrmas(q, { pub = false, paginate = true } = {}) {
  const w = [], p = [];
  if (pub) w.push(`o.status_publikasi='Publik'`);
  if (q.q) { const t = `%${q.q}%`; if (pub) { w.push('(o.nama_ormas like ? or o.kode_ormas like ?)'); p.push(t, t); } else { w.push('(o.nama_ormas like ? or o.kode_ormas like ? or o.nama_ketua like ? or o.nomor_sk like ?)'); p.push(t, t, t, t); } }
  if (q.kategori_id) { w.push('o.kategori_id=?'); p.push(+q.kategori_id); }
  if (q.status_dokumen) { w.push('o.status_dokumen=?'); p.push(String(q.status_dokumen)); }
  if (!pub && q.status_operasional) { w.push('o.status_operasional=?'); p.push(String(q.status_operasional)); }
  // Filter status Legal Standing (admin): ya | tidak | belum (belum ditentukan) | belum_milik (tidak + belum dijawab)
  if (!pub && q.legal_status === 'belum_milik') {
    w.push(`coalesce(o.legal_status,'') in ('','tidak')`);
  } else if (!pub && ['ya', 'tidak', 'belum'].includes(q.legal_status)) {
    w.push(`coalesce(o.legal_status,'')=?`); p.push(q.legal_status === 'belum' ? '' : q.legal_status);
  }
  // Filter tahap verifikasi PDF Legal Standing (admin). Disamakan dengan hitungan kartu dashboard.
  if (!pub && q.legal_verif) {
    // 'badan_hukum' adalah nama lama dokumen legal; ikut dihitung agar tidak tampil "Belum diunggah".
    const vStatus = `(select status_verifikasi from dokumen_ormas d where d.ormas_id=o.id and d.jenis_dokumen in ('legal','badan_hukum') order by case when d.jenis_dokumen='legal' then 0 else 1 end, d.id desc limit 1)`;
    const vPending = `(select pending from dokumen_ormas d where d.ormas_id=o.id and d.jenis_dokumen in ('legal','badan_hukum') order by case when d.jenis_dokumen='legal' then 0 else 1 end, d.id desc limit 1)`;
    const vJumlah = `(select count(*) from dokumen_ormas d where d.ormas_id=o.id and d.jenis_dokumen in ('legal','badan_hukum'))`;
    const ya = `coalesce(o.legal_status,'')='ya'`;
    if (q.legal_verif === 'menunggu') w.push(`${ya} and (${vStatus}='menunggu' or (${vStatus} is null and ${vPending}=1))`);
    else if (q.legal_verif === 'belum_upload') w.push(`${ya} and ${vJumlah}=0`);
    else if (q.legal_verif === 'perlu_perbaikan') w.push(`${ya} and ${vStatus}='perlu_perbaikan'`);
    else if (q.legal_verif === 'perlu') w.push(`${ya} and (${vJumlah}=0 or ${vStatus}='perlu_perbaikan')`);
    else if (q.legal_verif === 'terverifikasi') w.push(`${ya} and ${vStatus}='terverifikasi' and ${vPending}=0`);
  }
  // Filter status kepemilikan SKTO (admin).
  if (!pub && q.skto_status === 'belum_milik') {
    w.push(`coalesce(o.skto_status,'') in ('','tidak')`);
  } else if (!pub && ['ya', 'tidak', 'belum'].includes(q.skto_status)) {
    w.push(`coalesce(o.skto_status,'')=?`); p.push(q.skto_status === 'belum' ? '' : q.skto_status);
  }
  // Filter tahap verifikasi PDF SKTO (admin).
  if (!pub && q.skto_verif) {
    const vStatus = `(select status_verifikasi from dokumen_ormas d where d.ormas_id=o.id and d.jenis_dokumen='skto' order by d.id desc limit 1)`;
    const vPending = `(select pending from dokumen_ormas d where d.ormas_id=o.id and d.jenis_dokumen='skto' order by d.id desc limit 1)`;
    const vJumlah = `(select count(*) from dokumen_ormas d where d.ormas_id=o.id and d.jenis_dokumen='skto')`;
    const ya = `coalesce(o.skto_status,'')='ya'`;
    if (q.skto_verif === 'menunggu') w.push(`${ya} and (${vStatus}='menunggu' or (${vStatus} is null and ${vPending}=1))`);
    else if (q.skto_verif === 'belum_upload') w.push(`${ya} and ${vJumlah}=0`);
    else if (q.skto_verif === 'perlu_perbaikan') w.push(`${ya} and ${vStatus}='perlu_perbaikan'`);
    else if (q.skto_verif === 'perlu') w.push(`${ya} and (${vJumlah}=0 or ${vStatus}='perlu_perbaikan')`);
    else if (q.skto_verif === 'terverifikasi') w.push(`${ya} and ${vStatus}='terverifikasi' and ${vPending}=0`);
  }
  const where = w.length ? 'where ' + w.join(' and ') : '';
  const order = `order by ${SORTS[q.sort] || 'o.id'} ${q.dir === 'desc' ? 'desc' : 'asc'}, o.id asc`;
  const from = 'from ormas o join kategori k on k.id=o.kategori_id';
  const total = db.prepare(`select count(*) c ${from} ${where}`).get(...p).c;
  const page = Math.max(1, +q.page || 1), size = Math.min(100, Math.max(1, +q.pageSize || 10));
  const cols = pub
    ? 'o.id,o.kode_ormas,o.nama_ormas,o.nama_ketua,o.sekretaris,o.bendahara,o.anggota_total,o.status_dokumen,o.updated_at,(o.logo_key is not null) as has_logo,k.nama_kategori,o.kategori_id'
    : `o.*,(o.logo_key is not null) as has_logo,k.nama_kategori,
       (select count(distinct d.jenis_dokumen) from dokumen_ormas d where d.ormas_id=o.id and d.jenis_dokumen in ('sk_pengurusan','surat_domisili','program_kerja','skto') and d.pending=0) as jumlah_dok,
       (select status_verifikasi from dokumen_ormas d where d.ormas_id=o.id and d.jenis_dokumen in ('legal','badan_hukum') order by case when d.jenis_dokumen='legal' then 0 else 1 end, case when d.pending=0 then 0 else 1 end, d.id desc limit 1) as legal_verifikasi,
       (select count(*) from perubahan_ormas pp where pp.ormas_id=o.id) as ada_usulan`;
  const items = db.prepare(`select ${cols} ${from} ${where} ${order} ${paginate ? 'limit ? offset ?' : ''}`).all(...p, ...(paginate ? [size, (page - 1) * size] : []));
  // Label admin hanya muncul bila masih ada item/PDF/logo yang benar-benar menunggu keputusan.
  // Baris perubahan_ormas yang tertinggal setelah semua item diputus tidak dihitung lagi.
  for (const it of items) {
    if (pub) continue;
    it.has_pending = it.ada_usulan && perubahanAktif(it.id) ? 1 : 0;
    delete it.ada_usulan;
  }
  return { items, total, page, pageSize: size };
}

app.get('/api/public/ormas', (req, res) => {
  if (S('catalog_public') !== 'true') return res.json({ items: [], total: 0, page: 1, pageSize: 12 });
  res.json(listOrmas({ ...req.query, pageSize: 12 }, { pub: true }));
});

app.get('/api/public/ormas/:kode', (req, res) => {
  // Nomor pribadi ketua sengaja TIDAK diambil/dikirim ke katalog publik. Hanya nomor
  // telepon resmi ormas (telepon_ormas) yang boleh tampil.
  const o = db.prepare(`select o.id,o.kode_ormas,o.nama_ormas,o.nama_ketua,o.sekretaris,o.bendahara,o.telepon_ormas,o.email_ormas,o.alamat,o.anggota_perempuan,o.anggota_lansia,o.anggota_disabilitas,o.anggota_total,o.link_dokumentasi,o.link_instagram,o.link_youtube,o.link_tiktok,o.cp_bagian,o.status_dokumen,o.updated_at,(o.logo_key is not null) as has_logo,k.nama_kategori from ormas o join kategori k on k.id=o.kategori_id where o.kode_ormas=? and o.status_publikasi='Publik'`).get(req.params.kode);
  if (!o || S('catalog_public') !== 'true') return res.status(404).json({ error: 'Data ormas tidak ditemukan' });
  // Batch 10: hanya Company Profile yang dipublikasikan di katalog. PDF lain (SK, domisili, program kerja,
  // badan hukum, SKTO, AD/ART, laporan) tetap tersimpan di Google Drive untuk keperluan verifikasi/admin,
  // tetapi tidak dikirim ke halaman publik dan tidak bisa diunduh dari sini.
  o.company_profile = db.prepare(`select id,nama_file,ukuran_file,uploaded_at from dokumen_ormas where ormas_id=? and jenis_dokumen='company_profile' and pending=0 order by id desc limit 1`).get(o.id) || null;
  res.json(o);
});

// Company Profile ormas: TERBUKA untuk umum (tanpa username/password), hanya untuk ormas yang dipublikasikan
app.get('/api/public/ormas/:kode/company-profile', limiter({ limit: 60 }), (req, res) => {
  const d = db.prepare(`select d.*,o.status_publikasi from dokumen_ormas d join ormas o on o.id=d.ormas_id where o.kode_ormas=? and d.jenis_dokumen='company_profile' and d.pending=0 order by d.id desc limit 1`).get(req.params.kode);
  if (!d || d.status_publikasi !== 'Publik' || S('catalog_public') !== 'true') return res.status(404).json({ error: 'Company profile tidak tersedia' });
  sendPdf(req, res, d, req.query.dl === '1', null);
});

app.get('/api/logo/:kode', async (req, res) => {
  try {
    if (req.query.pending === '1') { // logo kiriman ormas yang belum diverifikasi: hanya admin dan ormas itu sendiri
      if (!getAdmin(req) && getPortal(req)?.ormas.kode_ormas !== req.params.kode) return res.status(404).end();
      const pr = db.prepare('select p.logo_key from perubahan_ormas p join ormas o on o.id=p.ormas_id where o.kode_ormas=?').get(req.params.kode);
      const pf = pr?.logo_key && path.join(PENDING, path.basename(pr.logo_key));
      if (!pf || !fs.existsSync(pf)) return res.status(404).end();
      res.set('Cache-Control', 'no-store');
      return res.type(sniffImg(pf)).sendFile(pf);
    }
    const o = db.prepare('select logo_key,status_publikasi from ormas where kode_ormas=?').get(req.params.kode);
    if (!o?.logo_key || (o.status_publikasi !== 'Publik' && !getAdmin(req) && getPortal(req)?.ormas.kode_ormas !== req.params.kode)) return res.status(404).end();
    res.set('Cache-Control', 'private, max-age=300');
    if (isDrive(o.logo_key)) {
      const id = o.logo_key.slice(3);
      let buf = logoCache.get(id);
      if (!buf) { buf = await retry(() => driveDownload(id), [800, 2000]); logoCache.set(id, buf); if (logoCache.size > 100) logoCache.delete(logoCache.keys().next().value); }
      return res.type(sniffBuf(buf)).send(buf);
    }
    const p = path.join(LOGOS, path.basename(o.logo_key));
    if (!fs.existsSync(p)) return res.status(404).end();
    res.type(sniffImg(p)).sendFile(p);
  } catch (e) {
    console.error('Gagal mengambil logo:', e.message);
    res.status(502).end();
  }
});

// Batch 10: endpoint umum hanya untuk Company Profile. PDF lain tidak dipublikasikan,
// meski tersimpan di Drive; URL dokumen lain tidak boleh bisa ditebak/ diakses publik.
app.get('/api/public/files/:id', (req, res) => {
  if (S('catalog_public') !== 'true') return res.status(404).json({ error: 'Katalog tidak tersedia' });
  const d = db.prepare(`select d.*,o.kode_ormas,o.status_publikasi from dokumen_ormas d join ormas o on o.id=d.ormas_id where d.id=?`).get(+req.params.id);
  if (!d || d.status_publikasi !== 'Publik' || d.pending || d.jenis_dokumen !== 'company_profile') return res.status(404).json({ error: 'Dokumen tidak ditemukan' });
  sendPdf(req, res, d, req.query.dl === '1', 'akses_dokumen_publik');
});

function sendPdf(req, res, d, download, jenis) {
  const mime = d.mime_type || 'application/pdf', isPdf = mime === 'application/pdf';
  const drive = isDrive(d.storage_key);
  const p = drive ? null : path.join(d.pending ? PENDING : FILES, path.basename(d.storage_key));
  if (!drive && !fs.existsSync(p)) return res.status(404).json({ error: 'Berkas tidak ditemukan di penyimpanan' });
  if (jenis && (!req.headers.range || req.headers.range.startsWith('bytes=0-'))) log(req, jenis, d.ormas_id, `${download ? 'Unduh' : 'Buka'} dokumen: ${d.nama_file}`);
  res.removeHeader('Content-Security-Policy'); // agar viewer PDF bawaan browser dapat berjalan
  res.set({ 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Disposition': `${download || !isPdf ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(d.nama_file)}` });
  if (drive) {
    retry(() => driveDownload(d.storage_key.slice(3)), [800, 2000])
      .then((buf) => res.type(mime).send(buf))
      .catch((e) => { console.error('Gagal mengambil dari Google Drive:', e.message); res.status(502).json({ error: 'Dokumen tidak dapat diambil dari Google Drive saat ini. Coba lagi sebentar lagi.' }); });
    return;
  }
  res.sendFile(p, { headers: { 'Content-Type': mime } });
}

// ===== Auth admin =====
app.post('/api/auth/login', loginLimiter, (req, res) => {
  const { username, password } = req.body || {};
  const a = db.prepare('select a.*,r.nama_role from admin a join roles r on r.id=a.role_id where a.username=?').get(String(username || '').slice(0, 60));
  const pass = bcrypt.compareSync(String(password || '').slice(0, 100), a?.password_hash || DUMMY_HASH);
  if (!a || !pass || a.status_akun !== 'aktif') { log(req, 'login', null, 'Login gagal', 'gagal', { username: String(username || '').slice(0, 40) }); return res.status(401).json({ error: 'Username atau password salah' }); }
  db.prepare('update admin set last_login=? where id=?').run(now(), a.id);
  setAdminCookie(res, a);
  log(req, 'login', null, 'Login berhasil', 'berhasil', a);
  res.json({ ok: true, must_change: !!a.must_change });
});
// Logout mencabut token di server (bukan hanya menghapus cookie), jadi cookie yang sempat tersalin tidak bisa dipakai lagi
app.post('/api/auth/logout', (req, res) => { const a = getAdmin(req); if (a) log(req, 'logout', null, 'Logout', 'berhasil', a); hd.revoke(req.cookies?.sid); res.clearCookie('sid').json({ ok: true }); });

const smtpOn = () => !!process.env.SMTP_HOST;
const appUrl = () => (process.env.APP_URL || (fs.existsSync(path.join(__dirname, '../client/dist')) ? `http://localhost:${PORT}` : 'http://localhost:5173')).replace(/\/$/, '');
const mailFrom = () => process.env.SMTP_FROM || (process.env.SMTP_USER ? `"${S('app_name')}" <${process.env.SMTP_USER}>` : S('recovery_from'));
// Tiap percobaan memakai koneksi SMTP baru (koneksi lama yang sudah diputus Gmail tidak dipakai lagi), dengan batas waktu.
// Email dikirim di latar belakang, jadi percobaan ulang tidak membuat halaman menunggu.
const newMailer = () => nodemailer.createTransport({
  host: process.env.SMTP_HOST, port: +process.env.SMTP_PORT || 587, secure: process.env.SMTP_SECURE === 'true',
  auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined,
  connectionTimeout: 15000, greetingTimeout: 15000, socketTimeout: 30000, dnsTimeout: 10000,
});
async function sendMail(to, subject, text) {
  if (!smtpOn()) {
    console.log(`\n[EMAIL TIDAK TERKIRIM: SMTP belum diatur di .env]\nKepada: ${to}\n${subject}\n${text}\n`); // hanya untuk pengembangan lokal
    throw new Error('SMTP belum diatur di file .env');
  }
  await retry(async (i) => {
    const m = newMailer();
    try { await m.sendMail({ from: mailFrom(), to, subject, text }); }
    catch (e) { if (i < 3) console.warn(`Kirim email gagal (percobaan ${i + 1}): ${e.message}`); throw e; }
    finally { m.close(); }
  }, [3000, 8000, 20000]);
}
// Halaman langsung dijawab; email dikirim di latar belakang agar pengguna tidak menunggu koneksi SMTP.
app.post('/api/auth/forgot', forgotLimiter, (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase().slice(0, 120);
  const a = db.prepare(`select * from admin where lower(email)=? and status_akun='aktif'`).get(email);
  let job = null;
  if (a) {
    const token = crypto.randomBytes(32).toString('hex');
    db.prepare('insert into reset_tokens(admin_id,token_hash,expires_at) values(?,?,?)').run(a.id, crypto.createHash('sha256').update(token).digest('hex'), new Date(Date.now() + 30 * 60000).toISOString());
    const link = `${appUrl()}/admin/reset?token=${token}`;
    job = async () => {
      try { await sendMail(a.email, `Pemulihan password ${S('app_name')}`, `Klik tautan berikut untuk membuat password baru (berlaku 30 menit, sekali pakai):\n${link}\n\nAbaikan email ini jika Anda tidak memintanya.`); log(null, 'reset_password', null, 'Permintaan reset dikirim', 'berhasil', a); }
      catch (e) { console.error('Gagal kirim email:', e.message); log(null, 'reset_password', null, 'Gagal mengirim email reset', 'gagal', a); }
    };
  }
  res.json({ ok: true, message: 'Jika email terdaftar, tautan pemulihan telah dikirim.' });
  if (job) job();
});
// Konteks token dipakai browser untuk menerapkan aturan "password tidak boleh memuat username/email"
// dengan input yang SAMA persis seperti validasi di server (Batch 16).
app.get('/api/auth/reset-context', (req, res) => {
  const t = db.prepare('select admin_id from reset_tokens where token_hash=? and used=0').get(crypto.createHash('sha256').update(String(req.query.token || '')).digest('hex'));
  const a = t && db.prepare('select username,email from admin where id=?').get(t.admin_id);
  res.set('Cache-Control', 'no-store');
  res.json(a ? { username: a.username, email: a.email } : {});
});
app.post('/api/auth/reset', forgotLimiter, (req, res) => {
  const { token, password } = req.body || {};
  if (!validPassword(password)) return res.status(400).json({ error: PW_MSG });
  const h = crypto.createHash('sha256').update(String(token || '')).digest('hex');
  const t = db.prepare('select * from reset_tokens where token_hash=? and used=0').get(h);
  if (!t || new Date(t.expires_at) < new Date()) return res.status(400).json({ error: 'Tautan tidak valid atau sudah kedaluwarsa' });
  const target = db.prepare('select a.*,r.nama_role from admin a join roles r on r.id=a.role_id where a.id=?').get(t.admin_id);
  if (!validPassword(password, [target?.username, target?.email])) return res.status(400).json({ error: PW_MSG });
  db.transaction(() => {
    db.prepare('update reset_tokens set used=1 where id=?').run(t.id);
    db.prepare('update admin set password_hash=?,must_change=0,updated_at=? where id=?').run(bcrypt.hashSync(password, 10), now(), t.admin_id);
  })();
  log(null, 'ubah_password', null, 'Password diubah melalui pemulihan email', 'berhasil', target);
  res.json({ ok: true });
});

// ===== Portal ormas: akun TETAP milik ormas (autentikasi utama) =====
const portalLimiter = limiter();
const PORTAL_FIELDS = ['nama_ketua', 'sekretaris', 'bendahara', 'nomor_whatsapp_ketua', 'telepon_ormas', 'email_ormas', 'alamat', 'bentuk', 'bidang_kegiatan', 'kemantren', 'legal_status', 'legal_jenis', 'nomor_sk', 'legal_tahun', 'legal_berlaku_sd', 'skto_status', 'skto_nomor', 'skto_tahun', 'skto_berlaku_sd', ...INT_FIELDS, 'link_dokumentasi', 'link_instagram', 'link_youtube', 'link_tiktok', 'cp_bagian'];
const PORTAL_LABELS = {
  nama_ketua: 'Ketua', sekretaris: 'Sekretaris', bendahara: 'Bendahara', nomor_whatsapp_ketua: 'Telepon pribadi ketua', telepon_ormas: 'Telepon ormas', email_ormas: 'Email ormas', alamat: 'Alamat kantor / sekretariat', bentuk: 'Bentuk', bidang_kegiatan: 'Bidang kegiatan', kemantren: 'Kemantren', legal_status: `${DOC_TYPES.legal}: status kepemilikan`, legal_jenis: `${DOC_TYPES.legal}: jenis`, nomor_sk: `${DOC_TYPES.legal}: nomor`, legal_tahun: `${DOC_TYPES.legal}: tahun`, legal_berlaku_sd: `${DOC_TYPES.legal}: berlaku s/d`, skto_status: 'SKTO: status kepemilikan', skto_nomor: 'SKTO: nomor', skto_tahun: 'SKTO: tahun', skto_berlaku_sd: 'SKTO: berlaku s/d', anggota_total: 'Jumlah total anggota', anggota_perempuan: 'Perempuan', anggota_lansia: 'Lansia', anggota_disabilitas: 'Disabilitas', link_dokumentasi: 'Link dokumentasi', link_instagram: 'Instagram', link_youtube: 'YouTube', link_tiktok: 'TikTok', cp_bagian: 'Bagian Company Profile', logo: 'Logo ormas',
};
const dokLabel = (j) => DOC_TYPES[j] || 'Dokumen';
const LEGAL_FIELDS = new Set(['legal_status', 'legal_jenis', 'nomor_sk', 'legal_tahun', 'legal_berlaku_sd']);
const SKTO_FIELDS = new Set(['skto_status', 'skto_nomor', 'skto_tahun', 'skto_berlaku_sd']);
const sumberCatatanDokumen = (jenis) => (jenis === LEGAL_DOC || jenis === 'badan_hukum' ? 'legal' : 'dokumen');
const sumberCatatanItem = (key) => (LEGAL_FIELDS.has(key) ? 'legal' : SKTO_FIELDS.has(key) ? 'dokumen' : key === 'cp_bagian' ? 'company_profile' : 'identitas');
// Catatan keputusan admin ikut disimpan sebagai riwayat agar terlihat di panel "Riwayat catatan admin".
const simpanCatatanKeputusan = (ormasId, sumber, judul, isi, oleh, link = null) => {
  const s = SUMBER_CATATAN[sumber];
  if (!s || !String(isi || '').trim()) return null;
  return catatCatatanAdmin({ ormasId, sumber, kategori: s.kategori, judul, isi, link: link || s.link, oleh });
};
const dokSumber = (j) => (j === LEGAL_DOC ? 'legal' : j === 'company_profile' ? 'company_profile' : 'dokumen');
const dokLink = (j) => (j === LEGAL_DOC ? '/portal/data#sec-legal' : j === 'company_profile' ? '/portal/data#sec-company-profile' : j === 'skto' ? '/portal/data#sec-skto' : '/portal/data#sec-dokumen');
const statusDokumenOtomatis = (id, legalStatus = null) => {
  const st = legalStatus == null ? db.prepare('select legal_status from ormas where id=?').get(id)?.legal_status : legalStatus;
  const v = verifikasiOrmasOf(id, st);
  // Status keseluruhan turunan semua item wajib (dokumen + kolom), bukan dari satu tombol global.
  if (v.lengkap) return 'Lengkap';
  if (v.kode === 'perlu_perbaikan' || v.kode === 'menunggu_ulang') return 'Perlu Diverifikasi';
  return 'Belum Lengkap';
};
const ITEM_AKTIF = "status in ('menunggu','perlu_perbaikan')";
const itemPerubahan = (ormasId, hanyaAktif = false) => db.prepare(`select id,item_key,tipe,label,nilai,status,catatan,perlu_verifikasi_ulang,verifikasi_at from perubahan_item where ormas_id=?${hanyaAktif ? ` and ${ITEM_AKTIF}` : ''} order by id`).all(ormasId);
const itemAktifOf = (ormasId, key) => db.prepare(`select * from perubahan_item where ormas_id=? and item_key=? order by id desc limit 1`).get(ormasId, key);
const sisaItemPerubahan = (ormasId) => db.prepare(`select 1 from perubahan_item where ormas_id=? and ${ITEM_AKTIF} limit 1`).get(ormasId);
const hapusItemSelesai = (ormasId) => db.prepare('delete from perubahan_item where ormas_id=?').run(ormasId);
const portalUser = (kode) => kode.toLowerCase().replace('-', '');
function newPortalAccount(ormasId, kode) {
  const password = generatedPassword(), username = portalUser(kode);
  db.prepare(`insert into akun_ormas(ormas_id,username,password_hash,must_change,created_at,updated_at) values(?,?,?,1,?,?) on conflict(ormas_id) do update set password_hash=excluded.password_hash,must_change=1,updated_at=excluded.updated_at`)
    .run(ormasId, username, bcrypt.hashSync(password, 10), now(), now());
  return { username, password };
}
function getPortal(req) {
  try {
    const p = jwt.verify(req.cookies?.oid, SECRET); if (p.scope !== 'portal' || hd.isRevoked(p.jti)) return null;
    const akun = db.prepare('select * from akun_ormas where ormas_id=?').get(p.o);
    const ormas = db.prepare('select * from ormas where id=?').get(p.o);
    if (!akun || !ormas || akun.password_hash.slice(-16) !== p.pv) return null; // sesi lama mati jika password berubah
    return { akun, ormas };
  } catch { return null; }
}
const portalAuth = (allowMust = false) => (req, res, next) => {
  const s = getPortal(req);
  if (!s) return res.status(401).json({ error: 'Sesi tidak valid, silakan login kembali' });
  if (s.akun.must_change && !allowMust) return res.status(403).json({ error: 'GANTI_PASSWORD' });
  req.portal = s; next();
};
const portalWho = (s) => ({ username: s.akun.username, nama_role: 'Ormas' });
function setPortalCookie(res, akun) {
  const mins = +S('session_minutes') || 120;
  res.cookie('oid', jwt.sign({ o: akun.ormas_id, scope: 'portal', jti: hd.newJti(), pv: akun.password_hash.slice(-16) }, SECRET, { expiresIn: mins * 60 }), { httpOnly: true, sameSite: 'strict', secure: process.env.COOKIE_SECURE === 'true', maxAge: mins * 60000 });
}

app.post('/api/portal/login', portalLimiter, (req, res) => {
  const { username, password } = req.body || {};
  const akun = db.prepare('select * from akun_ormas where username=?').get(String(username || '').trim().toLowerCase().slice(0, 40));
  const ok = bcrypt.compareSync(String(password || '').slice(0, 100), akun?.password_hash || DUMMY_HASH);
  if (!akun || !ok) { log(req, 'login_ormas', akun?.ormas_id, 'Login ormas gagal', 'gagal', { username: String(username || '').slice(0, 40), nama_role: 'Ormas' }); return res.status(401).json({ error: 'Username atau password salah' }); }
  db.prepare('update akun_ormas set last_login=? where ormas_id=?').run(now(), akun.ormas_id);
  setPortalCookie(res, akun);
  log(req, 'login_ormas', akun.ormas_id, 'Login ormas berhasil', 'berhasil', { username: akun.username, nama_role: 'Ormas' });
  res.json({ ok: true, must_change: !!akun.must_change });
});
app.post('/api/portal/logout', (req, res) => { hd.revoke(req.cookies?.oid); res.clearCookie('oid').json({ ok: true }); });

const pendingOf = (ormasId) => {
  const r = db.prepare('select * from perubahan_ormas where ormas_id=?').get(ormasId);
  if (!r) return null;
  let data = {}; try { data = JSON.parse(r.data); } catch {}
  return { ...r, data };
};
// Baris usulan lama tidak otomatis berarti "Ada perubahan baru". Yang dihitung menunggu
// hanyalah item/PDF/logo yang belum diputus, atau data usulan lama yang belum diterapkan.
const perubahanAktif = (ormasId) => {
  const p = pendingOf(ormasId);
  if (!p) return false;
  if (p.logo_key || p.remove_logo) return true;
  if (db.prepare("select 1 from perubahan_item where ormas_id=? and status in ('menunggu','perlu_perbaikan') limit 1").get(ormasId)) return true;
  if (db.prepare('select 1 from dokumen_ormas where ormas_id=? and pending=1 limit 1').get(ormasId)) return true;
  const o = db.prepare('select * from ormas where id=?').get(ormasId);
  return !!o && PORTAL_FIELDS.some((k) => String(p.data[k] ?? '') !== String(o[k] ?? ''));
};
app.get('/api/portal/me', portalAuth(true), (req, res) => {
  const { akun, ormas: o } = req.portal;
  const pd = pendingOf(o.id);
  const DOK_SELECT = 'select id,jenis_dokumen,nama_file,ukuran_file,uploaded_at,pending,status_verifikasi,catatan_verifikasi,verifikasi_at,perlu_verifikasi_ulang from dokumen_ormas where ormas_id=? and pending=? order by id';
  const live = db.prepare(DOK_SELECT).all(o.id, 0);
  const pend = db.prepare(DOK_SELECT).all(o.id, 1);
  const docs = [...live.filter((d) => !pend.some((x) => x.jenis_dokumen === d.jenis_dokumen)), ...pend];
  const logoBaru = !!pd?.logo_key, logoHapus = !!pd?.remove_logo && !pd?.logo_key;
  res.json({
    kode_ormas: o.kode_ormas, username: akun.username, must_change: !!akun.must_change, nama_ormas: o.nama_ormas,
    nama_kategori: db.prepare('select nama_kategori from kategori where id=?').get(o.kategori_id)?.nama_kategori,
    status_dokumen: o.status_dokumen, status_operasional: o.status_operasional, status_publikasi: o.status_publikasi,
    has_logo: logoBaru || (!!o.logo_key && !logoHapus), logo_pending: logoBaru, updated_at: pd?.updated_at || o.updated_at,
    pending: !!pd, catatan_penolakan: pd ? '' : o.catatan_penolakan || '',
    ...Object.fromEntries(PORTAL_FIELDS.map((f) => [f, (pd ? pd.data[f] : o[f]) ?? ''])),
    docs: docs.map((d) => ({ ...d, pending: !!d.pending, catatan: d.catatan_verifikasi || null, perlu_verifikasi_ulang: !!d.perlu_verifikasi_ulang })),
    perubahan_items: itemPerubahan(o.id, true),
    verifikasi: verifikasiOrmasOf(o.id, o.legal_status),
  });
});

app.post('/api/portal/change-password', portalAuth(true), (req, res) => {
  const { old_password, new_password } = req.body || {};
  const { akun } = req.portal;
  if (!bcrypt.compareSync(String(old_password || ''), akun.password_hash)) return res.status(400).json({ error: 'Password lama salah' });
  if (new_password === old_password) return res.status(400).json({ error: 'Password baru harus berbeda dari password lama' });
  if (!validPassword(new_password, [akun.username])) return res.status(400).json({ error: PW_MSG });
  db.prepare('update akun_ormas set password_hash=?,must_change=0,updated_at=? where ormas_id=?').run(bcrypt.hashSync(new_password, 10), now(), akun.ormas_id);
  setPortalCookie(res, db.prepare('select * from akun_ormas where ormas_id=?').get(akun.ormas_id));
  log(req, 'ubah_password_ormas', akun.ormas_id, 'Ormas mengubah password portal', 'berhasil', portalWho(req.portal));
  res.json({ ok: true });
});

// Ormas hanya bisa mengubah ormasnya sendiri: id diambil dari sesi, bukan dari permintaan.
// Perubahan TIDAK langsung dipakai katalog dan Google Drive: disimpan sebagai usulan (tabel perubahan_ormas + berkas di data/pending)
// sampai admin memverifikasinya.
app.put('/api/portal/profile', portalAuth(), uploadPending, (req, res) => {
  const o = req.portal.ormas, b = { ...req.body, nama_ormas: o.nama_ormas, kategori_id: o.kategori_id };
  const logo = req.files?.logo?.[0], docs = uploadedDocs(req);
  const err = validateOrmas(b); if (err) return fail(req, res, err);
  const vals = Object.fromEntries(PORTAL_FIELDS.map((k) => [k, k === 'email_ormas' ? String(b[k] ?? '').trim().toLowerCase() : String(b[k] ?? '').trim()]));
  vals.link_instagram = igUrl(vals.link_instagram);
  normalizeLegal(vals, o); // status "tidak" menyembunyikan field, tetapi data lama tetap disimpan
  const ex = pendingOf(o.id);
  const exDocs = db.prepare('select * from dokumen_ormas where ormas_id=? and pending=1').all(o.id);
  const exItems = itemPerubahan(o.id, true);
  const itemOf = (k) => exItems.find((x) => x.item_key === k);
  // Kolom boleh diusulkan ulang walau sudah disetujui: usulan baru dibuat sebagai item baru,
  // data resmi tetap dipakai sampai admin menyetujui item tersebut. Yang masih menunggu tidak dobel.
  for (const k of PORTAL_FIELDS) {
    if (vals[k] === String(o[k] ?? '')) continue;
    const it = itemAktifOf(o.id, k);
    if (it?.status === 'menunggu' && String(it.nilai ?? '') !== vals[k])
      return fail(req, res, `Perubahan kolom ${PORTAL_LABELS[k] || k} masih menunggu verifikasi admin. Perbaiki setelah ada keputusan.`);
  }
  // Berkas yang sudah disetujui boleh diusulkan versi baru; berkas resmi tetap tidak berubah.
  // Hanya berkas yang masih menunggu verifikasi yang belum bisa diganti.
  for (const [j] of docs) {
    const menunggu = db.prepare("select 1 from dokumen_ormas where ormas_id=? and jenis_dokumen=? and pending=1 and coalesce(status_verifikasi,'menunggu')<>'perlu_perbaikan' limit 1").get(o.id, j);
    if (menunggu) return fail(req, res, `Dokumen ${dokLabel(j)} masih menunggu verifikasi admin dan belum bisa diganti.`);
  }
  // Admin boleh menetapkan status "Sudah Memiliki" tanpa PDF, tetapi ormas wajib mengunggah berkasnya.
  const adaLegal = docs.some(([j]) => j === LEGAL_DOC) || exDocs.some((d) => d.jenis_dokumen === LEGAL_DOC)
    || !!db.prepare('select 1 from dokumen_ormas where ormas_id=? and jenis_dokumen=? and pending=0').get(o.id, LEGAL_DOC);
  if (vals.legal_status === 'ya' && !adaLegal) return fail(req, res, `PDF ${DOC_TYPES.legal} wajib diunggah oleh ormas untuk status "Sudah Memiliki".`);
  const adaSkto = docs.some(([j]) => j === 'skto') || exDocs.some((d) => d.jenis_dokumen === 'skto')
    || !!db.prepare('select 1 from dokumen_ormas where ormas_id=? and jenis_dokumen=? and pending=0').get(o.id, 'skto');
  if (vals.skto_status === 'ya' && !adaSkto) return fail(req, res, 'PDF SKTO wajib diunggah oleh ormas untuk status "Sudah Memiliki".');
  const wantRemove = b.remove_logo === '1' && !logo && !!o.logo_key;
  const gantiLogo = !!logo || wantRemove;
  if (gantiLogo && itemOf('logo')?.status === 'menunggu') return fail(req, res, 'Perubahan logo masih menunggu verifikasi admin.');
  const changedKeys = PORTAL_FIELDS.filter((k) => vals[k] !== String(o[k] ?? ''));
  if (!ex && !changedKeys.length && !docs.length && !gantiLogo) return res.json({ ok: true, changed: false });

  // Logo usulan: unggahan baru menggantikan yang lama, "hapus" membatalkan unggahan, selain itu usulan lama dipertahankan
  let logoKey = ex?.logo_key || null, logoNama = ex?.logo_nama || null, removeLogo = ex?.remove_logo ? 1 : 0, oldLogoFile = null;
  if (logo) { oldLogoFile = logoKey; logoKey = logo.filename; logoNama = cleanName(logo.originalname); removeLogo = 0; }
  else if (wantRemove) { oldLogoFile = logoKey; logoKey = null; logoNama = null; removeLogo = 1; }
  const replacedPending = exDocs.filter((d) => docs.some(([j]) => j === d.jenis_dokumen));
  // Status revisi harus dibaca SEBELUM baris lama dihapus, kalau tidak berkas perbaikan
  // dianggap sebagai unggahan pertama dan kehilangan penanda "Menunggu Verifikasi Ulang".
  const revisiDok = new Set(replacedPending.filter((d) => d.status_verifikasi === 'perlu_perbaikan').map((d) => d.jenis_dokumen));
  const noLogoChange = !logoKey && !removeLogo;
  const keepDocs = exDocs.length - replacedPending.length + docs.length;
  const cancel = !changedKeys.length && keepDocs === 0 && noLogoChange; // semuanya kembali sama dengan data resmi: usulan dibatalkan
  const t0 = now();
  const uploadMeta = [], itemMeta = [];
  const upsertItem = (key, tipe, label, nilai) => {
    const lama = itemAktifOf(o.id, key);
    // Isian yang sama dengan usulan yang masih menunggu tidak boleh membuat item dobel.
    if (lama?.status === 'menunggu' && String(lama.nilai ?? '') === String(nilai ?? '')) return;
    const revisi = lama?.status === 'perlu_perbaikan' && String(lama.nilai ?? '') !== String(nilai ?? '');
    db.prepare(`insert into perubahan_item(ormas_id,item_key,tipe,label,nilai,status,catatan,perlu_verifikasi_ulang,created_at,updated_at)
      values(?,?,?,?,?,'menunggu',NULL,?,?,?)`)
      .run(o.id, key, tipe, label, String(nilai ?? ''), revisi ? 1 : 0, t0, t0);
    itemMeta.push({ key, label, revisi, tipe });
  };
  db.transaction(() => {
    replacedPending.forEach((d) => db.prepare('delete from dokumen_ormas where id=?').run(d.id));
    docs.forEach(([j, f]) => {
      const r = addDoc(o.id, j, f, null, 1);
      const baruId = Number(r.lastInsertRowid), ulang = revisiDok.has(j);
      if (ulang) db.prepare('update dokumen_ormas set perlu_verifikasi_ulang=1 where id=?').run(baruId);
      uploadMeta.push({ id: baruId, j, nama: cleanName(f.originalname), ulang });
    });
    changedKeys.forEach((k) => upsertItem(k, 'kolom', PORTAL_LABELS[k] || k, vals[k]));
    if (gantiLogo) upsertItem('logo', 'logo', 'Logo ormas', logo ? 'baru' : 'hapus');
    if (cancel) {
      db.prepare('delete from perubahan_ormas where ormas_id=?').run(o.id);
      hapusItemSelesai(o.id);
      if (ex) db.prepare('update ormas set status_dokumen=? where id=?').run(ex.status_sebelumnya || 'Belum Lengkap', o.id);
    } else {
      db.prepare(`insert into perubahan_ormas(ormas_id,data,logo_key,logo_nama,remove_logo,status_sebelumnya,created_at,updated_at) values(?,?,?,?,?,?,?,?)
        on conflict(ormas_id) do update set data=excluded.data,logo_key=excluded.logo_key,logo_nama=excluded.logo_nama,remove_logo=excluded.remove_logo,updated_at=excluded.updated_at`)
        .run(o.id, JSON.stringify(vals), logoKey, logoNama, removeLogo, ex ? ex.status_sebelumnya : o.status_dokumen, ex ? ex.created_at : t0, t0);
      db.prepare(`update ormas set status_dokumen='Perlu Diverifikasi',updated_at=? where id=?`).run(t0, o.id);
    }
  })();
  uploadMeta.forEach((m) => catatRiwayatDokumen({ ormasId: o.id, dokumenId: m.id, jenis: m.j, nama: dokLabel(m.j), namaFile: m.nama,
    aksi: m.ulang ? 'upload_ulang' : 'upload', status: 'menunggu', oleh: req.portal.akun.username }));
  itemMeta.forEach((m) => catatRiwayatDokumen({ ormasId: o.id, jenis: m.key, nama: m.label, aksi: m.revisi ? 'upload_ulang' : 'upload',
    status: 'menunggu', oleh: req.portal.akun.username, tipe: m.tipe }));
  replacedPending.forEach((d) => removeStored(d.storage_key, true));
  if (oldLogoFile) unlink(PENDING, oldLogoFile);
  log(req, 'ubah_ormas_mandiri', o.id, cancel ? 'Ormas membatalkan usulan perubahan' : `Ormas mengajukan perubahan${docs.length ? ': ' + docs.map(([j]) => dokLabel(j)).join(', ') : ''}`, 'berhasil', portalWho(req.portal));
  if (!cancel) notify({ jenis: 'ormas', judul: `${o.kode_ormas} mengajukan perubahan`, pesan: `Ormas (${o.nama_ormas}) Telah Melakukan Perubahan, CEK SELENGKAPNYA DAN KONFIRMASI PERUBAHAN`, ormasId: o.id });
  res.json({ ok: true, changed: !cancel });
});

app.get('/api/portal/files/:id', portalAuth(), (req, res) => {
  const d = db.prepare('select * from dokumen_ormas where id=? and ormas_id=?').get(+req.params.id, req.portal.ormas.id);
  if (!d) return res.status(404).json({ error: 'Dokumen tidak ditemukan' });
  req.admin = portalWho(req.portal);
  sendPdf(req, res, d, req.query.dl === '1', 'akses_dokumen_ormas');
});

app.post('/api/portal/forgot', forgotLimiter, (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase().slice(0, 120);
  const rows = email ? db.prepare('select o.id,o.kode_ormas,o.nama_ormas,a.username from ormas o join akun_ormas a on a.ormas_id=o.id where lower(o.email_ormas)=?').all(email) : [];
  const jobs = rows.map((r) => {
    const token = crypto.randomBytes(32).toString('hex');
    db.prepare('insert into reset_tokens_ormas(ormas_id,token_hash,expires_at) values(?,?,?)').run(r.id, crypto.createHash('sha256').update(token).digest('hex'), new Date(Date.now() + 30 * 60000).toISOString());
    const link = `${appUrl()}/ormas-login/reset?token=${token}`;
    return async () => {
      try { await sendMail(email, `Pemulihan password ${r.nama_ormas}`, `Username portal ormas Anda: ${r.username}\n\nKlik tautan berikut untuk membuat password baru (berlaku 30 menit, sekali pakai):\n${link}\n\nAbaikan email ini jika Anda tidak memintanya.`); log(null, 'reset_password_ormas', r.id, 'Tautan reset dikirim', 'berhasil', { username: r.username, nama_role: 'Ormas' }); }
      catch (e) { console.error('Gagal kirim email:', e.message); log(null, 'reset_password_ormas', r.id, 'Gagal mengirim email reset', 'gagal', { username: r.username, nama_role: 'Ormas' }); }
    };
  });
  res.json({ ok: true, message: 'Jika email terdaftar, tautan pemulihan telah dikirim.' });
  jobs.forEach((j) => j());
});
app.get('/api/portal/reset-context', (req, res) => {
  const t = db.prepare('select ormas_id from reset_tokens_ormas where token_hash=? and used=0').get(crypto.createHash('sha256').update(String(req.query.token || '')).digest('hex'));
  const a = t && db.prepare('select username from akun_ormas where ormas_id=?').get(t.ormas_id);
  res.set('Cache-Control', 'no-store');
  res.json(a ? { username: a.username } : {});
});
app.post('/api/portal/reset', forgotLimiter, (req, res) => {
  const { token, password } = req.body || {};
  if (!validPassword(password)) return res.status(400).json({ error: PW_MSG });
  const t = db.prepare('select * from reset_tokens_ormas where token_hash=? and used=0').get(crypto.createHash('sha256').update(String(token || '')).digest('hex'));
  if (!t || new Date(t.expires_at) < new Date()) return res.status(400).json({ error: 'Tautan tidak valid atau sudah kedaluwarsa' });
  const uname = db.prepare('select username from akun_ormas where ormas_id=?').get(t.ormas_id)?.username;
  if (!validPassword(password, [uname])) return res.status(400).json({ error: PW_MSG });
  db.transaction(() => {
    db.prepare('update reset_tokens_ormas set used=1 where id=?').run(t.id);
    db.prepare('update akun_ormas set password_hash=?,must_change=0,updated_at=? where ormas_id=?').run(bcrypt.hashSync(password, 10), now(), t.ormas_id);
  })();
  log(null, 'ubah_password_ormas', t.ormas_id, 'Password portal diubah lewat pemulihan email', 'berhasil', { username: uname, nama_role: 'Ormas' });
  res.json({ ok: true });
});

// ===== Admin =====
const meOut = (a) => ({ id: a.id, nama: a.nama, username: a.username, email: a.email, role: a.nama_role, perms: a.perms, must_change: !!a.must_change, last_login: a.last_login });
app.get('/api/admin/me', auth(null, true), (req, res) => res.json(meOut(req.admin)));
app.post('/api/admin/change-password', auth(null, true), (req, res) => {
  const { old_password, new_password } = req.body || {};
  const em = String(req.body?.email || '').trim().toLowerCase();
  if (em && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(em)) return res.status(400).json({ error: 'Email tidak valid' });
  if (req.admin.email.endsWith('@sidomas.local') && !em) return res.status(400).json({ error: 'Isi email aktif Anda agar fitur lupa password bisa mengirim tautan' });
  if (!bcrypt.compareSync(String(old_password || ''), req.admin.password_hash)) return res.status(400).json({ error: 'Password lama salah' });
  if (new_password === old_password) return res.status(400).json({ error: 'Password baru harus berbeda dari password lama' });
  if (!validPassword(new_password, [req.admin.username, em || req.admin.email])) return res.status(400).json({ error: PW_MSG });
  if (em) { try { db.prepare('update admin set email=? where id=?').run(em, req.admin.id); } catch { return res.status(400).json({ error: 'Email sudah dipakai akun lain' }); } }
  db.prepare('update admin set password_hash=?,must_change=0,updated_at=? where id=?').run(bcrypt.hashSync(new_password, 10), now(), req.admin.id);
  setAdminCookie(res, db.prepare('select * from admin where id=?').get(req.admin.id)); // sesi lama mati karena password berubah; sesi ini diperbarui
  log(req, 'ubah_password', null, 'Mengubah password sendiri');
  res.json({ ok: true });
});

app.get('/api/admin/dashboard', auth('view_ormas'), (req, res) => {
  const c = (w = '1=1') => db.prepare(`select count(*) c from ormas where ${w}`).get().c;
  const base = `from ormas o join kategori k on k.id=o.kategori_id`;
  const dk = dokKedaluwarsa();
  res.json({
    stats: { pendaftaran_baru: pendCount(), terdaftar: c(), aktif: c(`status_operasional='Aktif'`), belum_lengkap: c(`status_dokumen='Belum Lengkap'`), perlu_verifikasi: c(`status_dokumen='Perlu Diverifikasi'`), kedaluwarsa: c(`status_dokumen='Kedaluwarsa'`) },
    by_kategori: db.prepare(`select k.nama_kategori name, count(o.id) value from kategori k left join ormas o on o.kategori_id=k.id group by k.id having count(o.id)>0 order by value desc`).all(),
    by_status: DOC_ST.map((s) => ({ name: s, value: c(`status_dokumen='${s}'`) })),
    terbaru: db.prepare(`select o.id,o.kode_ormas,o.nama_ormas,o.status_dokumen,o.created_at,k.nama_kategori ${base} order by o.id desc limit 5`).all(),
    perlu_verifikasi: db.prepare(`select o.id,o.kode_ormas,o.nama_ormas,o.updated_at,k.nama_kategori ${base} where o.status_dokumen='Perlu Diverifikasi' order by o.updated_at desc limit 5`).all(),
    // Dokumen kedaluwarsa dihitung dari tanggal "Berlaku s/d" SKTO dan legal standing (bukan dari status manual)
    dok_kedaluwarsa: { sudah: dk.sudah, segera: dk.segera, tidak_terbaca: dk.tidak_terbaca.length, items: dk.items.slice(0, 6) },
    legal: legalStats(),     // Batch 4: jumlah ormas yang sudah / belum memiliki Legal Standing
    skto: sktoStats(),       // Monitoring kepemilikan dan masa berlaku SKTO
    laporan: laporanStats(), // Batch 7: kemajuan Laporan Kegiatan Tahunan tahun berjalan
    last_update: db.prepare('select max(updated_at) m from ormas').get().m,
  });
});

// --- Data ormas ---
const TEXT_FIELDS = { nama_ketua: 150, sekretaris: 150, bendahara: 150, nomor_whatsapp_ketua: 25, telepon_ormas: 25, email_ormas: 120, alamat: 500, bentuk: 100, bidang_kegiatan: 300, legal_status: 10, legal_jenis: 100, nomor_sk: 100, legal_tahun: 4, legal_berlaku_sd: 50, skto_status: 10, skto_nomor: 100, skto_tahun: 4, skto_berlaku_sd: 50, validasi: 100, catatan_verifikasi: 1000, link_dokumentasi: 500, link_instagram: 200, link_youtube: 200, link_tiktok: 200, cp_bagian: 200 };
const KEEP_IF_MISSING = ['legal_status', 'telepon_ormas', 'skto_status']; // jika klien lama tidak mengirim kolom ini, nilai tersimpan tidak terhapus
function validateOrmas(b) {
  const nama = String(b.nama_ormas || '').trim();
  if (!nama) return 'Nama ormas wajib diisi';
  if (nama.length > 200) return 'Nama ormas terlalu panjang';
  if (!b.kategori_id || !db.prepare('select 1 from kategori where id=?').get(+b.kategori_id)) return 'Kategori wajib dipilih';
  for (const [k, max] of Object.entries(TEXT_FIELDS)) if (String(b[k] || '').trim().length > max) return `Isian "${k.replace(/_/g, ' ')}" terlalu panjang`;
  const wa = String(b.nomor_whatsapp_ketua || '').trim(), tp = String(b.telepon_ormas || '').trim(), em = String(b.email_ormas || '').trim();
  if (wa && !/^\+?[0-9][0-9\s-]{7,19}$/.test(wa)) return 'Nomor telepon ketua tidak valid (contoh: 081234567890 atau +6281234567890)';
  if (tp && !/^\+?[0-9][0-9\s-]{7,19}$/.test(tp)) return 'Nomor telepon ormas tidak valid (contoh: 0274512345 atau 081234567890)';
  if (b.legal_status && !LEGAL_STATUS.includes(String(b.legal_status).trim().toLowerCase())) return `Status ${DOC_TYPES.legal} harus YA atau TIDAK`;
  if (b.skto_status && !LEGAL_STATUS.includes(String(b.skto_status).trim().toLowerCase())) return 'Status SKTO harus YA atau TIDAK';
  if (em && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(em)) return 'Email ormas tidak valid';
  for (const k of ['legal_tahun', 'skto_tahun']) if (b[k] && !/^(19|20)\d{2}$/.test(String(b[k]).trim())) return 'Tahun harus 4 digit (contoh: 2021)';
  if (b.kemantren && !KEMANTREN.includes(b.kemantren)) return 'Kemantren tidak valid';
  if (b.validasi && !VALIDASI.includes(b.validasi)) return 'Status validasi harus Terdata, Terdaftar, atau Teregister';
  if (b.status_dokumen && !DOC_ST.includes(b.status_dokumen)) return 'Status dokumen tidak valid';
  if (b.status_operasional && !OPS_ST.includes(b.status_operasional)) return 'Status operasional tidak valid';
  if (b.status_publikasi && !PUB_ST.includes(b.status_publikasi)) return 'Status publikasi tidak valid';
  // Jumlah anggota (angka saja)
  const nums = INT_FIELDS.map((k) => String(b[k] ?? '').trim());
  if (nums.some((v) => v !== '' && !/^\d{1,7}$/.test(v))) return 'Jumlah anggota harus berupa angka bulat (0 atau lebih)';
  const [pr, ln, dis, tot] = nums.map((v) => (v === '' ? null : +v));
  if ((pr ?? ln ?? dis) != null && tot == null) return 'Isi juga jumlah total anggota';
  if (tot != null && [pr, ln, dis].some((n) => n != null && n > tot)) return 'Rincian anggota (perempuan, lansia, disabilitas) tidak boleh lebih besar dari jumlah total';
  // Tautan dokumentasi dan Instagram
  const ld = String(b.link_dokumentasi || '').trim();
  if (ld && !urlOk(ld)) return 'Link dokumentasi harus berupa tautan yang diawali http:// atau https://';
  const ig = igUrl(b.link_instagram);
  if (ig && !(urlOk(ig) && /(^|\.)instagram\.com$/i.test(new URL(ig).hostname))) return 'Link Instagram tidak valid (contoh: https://instagram.com/namaormas atau @namaormas)';
  if (String(b.cp_bagian || '') && String(b.cp_bagian).split(',').some((x) => !['deskripsi', 'visi', 'misi', 'legal', 'bidang', 'dana', 'anggota', 'pengurus', 'program', 'struktur', 'foto'].includes(x))) return 'Pilihan bagian Company Profile tidak valid';
  for (const [k, re, nm] of [['link_youtube', /(^|\.)(youtube\.com|youtu\.be)$/i, 'YouTube'], ['link_tiktok', /(^|\.)tiktok\.com$/i, 'TikTok']]) {
    const v = String(b[k] || '').trim();
    if (v && !(urlOk(v) && re.test(new URL(v).hostname))) return `Link ${nm} tidak valid (contoh: https://${nm === 'YouTube' ? 'youtube.com/@namaormas' : 'tiktok.com/@namaormas'})`;
  }
  return null;
}
const rowOf = (b, d = {}) => {
  const r = { nama_ormas: String(b.nama_ormas).trim(), kategori_id: +b.kategori_id, kemantren: String(b.kemantren || '').trim() };
  for (const k of Object.keys(TEXT_FIELDS)) r[k] = String(b[k] ?? (KEEP_IF_MISSING.includes(k) ? d[k] : '') ?? '').trim();
  r.email_ormas = r.email_ormas.toLowerCase();
  r.link_instagram = igUrl(r.link_instagram);
  normalizeLegal(r, d); // status "tidak" menyembunyikan field, tetapi data lama tetap disimpan
  for (const k of INT_FIELDS) { const v = String(b[k] ?? '').trim(); r[k] = v === '' ? null : +v; }
  r.status_dokumen = b.status_dokumen || d.status_dokumen || 'Belum Lengkap';
  r.status_operasional = b.status_operasional || d.status_operasional || 'Aktif';
  r.status_publikasi = b.status_publikasi || d.status_publikasi || 'Disembunyikan';
  return r;
};
const uploadedDocs = (req) => Object.keys(DOC_TYPES).filter((k) => req.files?.[k]?.[0]).map((k) => [k, req.files[k][0]]);
// Unggahan/perubahan dari admin langsung berlaku. Unggahan dari portal ormas tetap menunggu verifikasi.
// Khusus Legal Standing: admin tidak wajib mengunggah, tetapi bila admin mengunggah langsung terverifikasi.
const addDoc = (ormasId, jenis, f, adminId, pending = 0) => {
  const finalPending = adminId ? 0 : pending;
  const verifikasi = finalPending ? 'menunggu' : 'terverifikasi';
  return db.prepare(`insert into dokumen_ormas(ormas_id,jenis_dokumen,nama_file,storage_key,mime_type,ukuran_file,uploaded_at,uploaded_by,klasifikasi_akses,pending,status_verifikasi)
    values(?,?,?,?,?,?,?,?,?,?,?)`)
    .run(ormasId, jenis, cleanName(f.originalname), f.filename, docMime(jenis, f.originalname), f.size, now(), adminId, klas(jenis), finalPending, verifikasi);
};

app.get('/api/admin/ormas', auth('view_ormas'), (req, res) => res.json(withExpiry(listOrmas(req.query))));
app.get('/api/admin/ormas/:id', auth('view_ormas'), (req, res) => {
  const o = db.prepare('select o.*,k.nama_kategori,(o.logo_key is not null) as has_logo from ormas o join kategori k on k.id=o.kategori_id where o.id=?').get(+req.params.id);
  if (!o) return res.status(404).json({ error: 'Data tidak ditemukan' });
  o.exp = expiryInfo(o);
  o.docs = db.prepare('select id,jenis_dokumen,nama_file,ukuran_file,uploaded_at,pending,status_verifikasi,catatan_verifikasi,verifikasi_at,perlu_verifikasi_ulang from dokumen_ormas where ormas_id=? and pending=0 order by id').all(o.id);
  // Kompatibilitas data lama: berkas legal bisa tersimpan sebagai 'badan_hukum'.
  // Jenis baru 'legal' tetap diutamakan, lalu unggahan lama dipakai sebagai cadangan.
  o.legal_dok = db.prepare(`select id,nama_file,ukuran_file,uploaded_at,pending,status_verifikasi,catatan_verifikasi,verifikasi_at,uploaded_by,perlu_verifikasi_ulang
    from dokumen_ormas where ormas_id=? and jenis_dokumen in (?, 'badan_hukum')
    order by case when jenis_dokumen=? then 0 else 1 end, id desc`).all(o.id, LEGAL_DOC, LEGAL_DOC);
  o.dokumen_verifikasi = verifikasiOrmasOf(o.id, o.legal_status);
  o.perubahan_items = itemPerubahan(o.id, true);
  o.riwayat_dokumen = riwayatDokumenOf(o.id, null, 120);
  o.catatan_admin = catatanOf(o.id);
  o.legal_status_detail = statusLegal(o.id, o.legal_status);
  const pd = pendingOf(o.id);
  // Berkas usulan tetap ditampilkan walau tabel usulan lama sudah dibersihkan setelah
  // keputusan per item; admin masih perlu melihat/menindaklanjuti berkas perlu perbaikan.
  const dokMenunggu = db.prepare('select id,jenis_dokumen,nama_file,ukuran_file,uploaded_at,status_verifikasi,catatan_verifikasi,perlu_verifikasi_ulang from dokumen_ormas where ormas_id=? and pending=1 order by id').all(o.id);
  o.pending = pd || dokMenunggu.length ? {
    data: pd?.data || {}, updated_at: pd?.updated_at || null, logo: pd?.logo_key ? 'baru' : pd?.remove_logo ? 'hapus' : null,
    docs: dokMenunggu,
  } : null;
  o.portal = db.prepare('select username,last_login,must_change,updated_at from akun_ormas where ormas_id=?').get(o.id) || null;
  res.json(o);
});

app.post('/api/admin/ormas', auth('manage_ormas'), ambilKodeOrmas, upload, siapkanFolderOrmas, toDrive, (req, res) => {
  const b = req.body, logo = req.files?.logo?.[0], docs = uploadedDocs(req);
  const err = validateOrmas(b); if (err) { cleanup(req); return fail(req, res, err); }
  const missing = REQ_DOCS.filter((k) => !docs.some(([j]) => j === k)).map((k) => DOC_TYPES[k]);
  if (missing.length) { cleanup(req); return fail(req, res, `Dokumen wajib belum diunggah: ${missing.join(', ')}`); }
  const row = rowOf(b), cols = Object.keys(row);
  const r = db.transaction(() => {
    const kode = req.newKode; // sudah dialokasikan sebelum folder Drive dibuat
    const id = db.prepare(`insert into ormas(kode_ormas,logo_key,${cols.join(',')},created_at,updated_at,created_by,updated_by) values(?,?,${cols.map(() => '?').join(',')},?,?,?,?)`)
      .run(kode, logo?.filename || null, ...cols.map((c) => row[c]), now(), now(), req.admin.id, req.admin.id).lastInsertRowid;
    docs.forEach(([j, f]) => addDoc(id, j, f, req.admin.id));
    return { id, kode };
  }).immediate();
  organizeOrmas(r.id);
  if (req.driveWarning && driveOn()) setTimeout(() => { sinkronkanBerkasLokal(r.id).catch((e) => console.error('[Drive] Sinkron susulan gagal:', e.message)); }, 10000);
  log(req, 'tambah_ormas', r.id, `Menambah ${r.kode}: ${row.nama_ormas}`);
  notifAdmin(req, `Menambah ${r.kode}: ${row.nama_ormas}`, r.id);
  const portal = newPortalAccount(r.id, r.kode); // ditampilkan sekali kepada admin
  res.json({ ...r, portal, ...(req.driveWarning ? { warning: req.driveWarning } : {}) });
});

app.put('/api/admin/ormas/:id', auth('manage_ormas'), upload, siapkanFolderOrmas, toDrive, (req, res) => {
  const id = +req.params.id, b = req.body, logo = req.files?.logo?.[0], docs = uploadedDocs(req);
  const o = db.prepare('select * from ormas where id=?').get(id);
  if (!o) { cleanup(req); return fail(req, res, 'Data tidak ditemukan', 404); }
  if (db.prepare('select 1 from perubahan_ormas where ormas_id=?').get(id)) { cleanup(req); return fail(req, res, 'Ormas ini punya perubahan yang menunggu verifikasi. Verifikasi atau tolak dulu sebelum mengedit.', 409); }
  const err = validateOrmas(b); if (err) { cleanup(req); return fail(req, res, err); }
  // Semua unggahan admin langsung terverifikasi; berkas lama yang masih pending ikut diganti.
  const replaced = db.prepare('select * from dokumen_ormas where ormas_id=?').all(id).filter((d) => docs.some(([j]) => j === d.jenis_dokumen) && (!d.pending || d.jenis_dokumen === LEGAL_DOC));
  const removeLogo = b.remove_logo === '1' || !!logo;
  const row = rowOf(b, o), cols = Object.keys(row);
  db.transaction(() => {
    db.prepare(`update ormas set ${cols.map((c) => c + '=?').join(',')},logo_key=?,updated_at=?,updated_by=? where id=?`)
      .run(...cols.map((c) => row[c]), removeLogo ? logo?.filename || null : o.logo_key, now(), req.admin.id, id);
    replaced.forEach((d) => db.prepare('delete from dokumen_ormas where id=?').run(d.id));
    docs.forEach(([j, f]) => addDoc(id, j, f, req.admin.id));
  })();
  replaced.forEach((d) => removeStored(d.storage_key, !!d.pending)); // file lama dihapus setelah DB berhasil
  if (removeLogo) removeLogoFile(o.logo_key);
  const ch = []; if (row.status_dokumen !== o.status_dokumen) ch.push(`status dokumen ${o.status_dokumen} → ${row.status_dokumen}`);
  if (docs.length) ch.push(`unggah/ganti: ${docs.map(([j]) => DOC_TYPES[j]).join(', ')}`);
  organizeOrmas(id);
  if (req.driveWarning && driveOn()) setTimeout(() => { sinkronkanBerkasLokal(id).catch((e) => console.error('[Drive] Sinkron susulan gagal:', e.message)); }, 10000);
  log(req, 'ubah_ormas', id, `Mengubah ${o.kode_ormas}${ch.length ? ': ' + ch.join('; ') : ''}`);
  notifAdmin(req, `Mengubah ${o.kode_ormas} (${row.nama_ormas})${ch.length ? ': ' + ch.join('; ') : ''}`, id);
  // Catatan admin baru tampil di dashboard dan notifikasi ormas, serta disimpan sebagai riwayat.
  if (row.catatan_verifikasi && row.catatan_verifikasi !== String(o.catatan_verifikasi || '')) {
    notifOrmas(id, { kategori: 'Information', jenis: 'catatan_admin', judul: 'Catatan baru dari admin', pesan: row.catatan_verifikasi });
    catatCatatanAdmin({ ormasId: id, sumber: 'verifikasi_identitas', kategori: 'Verifikasi', judul: 'Catatan verifikasi admin', isi: row.catatan_verifikasi, link: '/portal/data', oleh: req.admin.username });
  }
  res.json({ ok: true, ...(req.driveWarning ? { warning: req.driveWarning } : {}) });
});

app.post('/api/admin/ormas/:id/portal-reset', auth('manage_ormas'), (req, res) => {
  const o = db.prepare('select id,kode_ormas from ormas where id=?').get(+req.params.id);
  if (!o) return res.status(404).json({ error: 'Data tidak ditemukan' });
  const portal = newPortalAccount(o.id, o.kode_ormas);
  log(req, 'reset_akun_ormas', o.id, `Admin membuat/mengatur ulang password portal ${o.kode_ormas}`);
  notifAdmin(req, `Mengatur ulang password portal ${o.kode_ormas}`, o.id);
  res.json(portal);
});

// ---------- Pendaftaran ormas baru (halaman publik -> tindak lanjut admin) ----------
// Berkas dan data disimpan sementara (data/pending + tabel pendaftaran_ormas). Baru setelah admin MENYETUJUI:
// ormas dibuat, PDF + logo masuk Google Drive ke folder "Ormas-XXX - Nama Ormas", dan data tampil di katalog.
const daftarLimiter = limiter({ limit: 5 });
// Normalisasi nomor WhatsApp Indonesia: 0812.. / +62812.. / 812.. -> 62812..  (null bila tidak valid)
const waNumber = (raw) => {
  let n = String(raw || '').replace(/[^\d]/g, '');
  if (n.startsWith('0')) n = '62' + n.slice(1); else if (n.startsWith('8')) n = '62' + n;
  return /^62\d{8,13}$/.test(n) ? n : null;
};
// Kirim WhatsApp lewat gateway (bawaan: Fonnte). Diatur di .env: WA_TOKEN (+ opsional WA_API_URL). Tanpa WA_TOKEN fitur ini nonaktif.
// Notifikasi biasa: satu nomor satu pesan / 24 jam (hardening.js). OTP memakai jalur terpisah: 1 pesan / menit / nomor,
// supaya kode OTP tidak tertahan oleh aturan 24 jam setelah pesan konfirmasi pendaftaran.
const waOtpTerakhir = new Map();
const sendWA = async (to, message, opts = {}) => {
  const token = process.env.WA_TOKEN, target = waNumber(to);
  if (!token) { console.log('[WA] WA_TOKEN belum diisi, pesan WhatsApp tidak dikirim.'); return false; }
  if (!target) { console.log('[WA] Nomor tujuan tidak valid, pesan tidak dikirim.'); return false; }
  if (opts.otp) {
    const t = Date.now(), terakhir = waOtpTerakhir.get(target) || 0;
    if (t - terakhir < 60000) { console.log('[WA-OTP] Dilewati: OTP untuk nomor ini baru dikirim kurang dari 1 menit lalu.'); return false; }
    waOtpTerakhir.set(target, t);
  } else if (!hd.waAllow(target)) {
    console.log('[WA] Dilewati: nomor ini sudah menerima pesan dalam 24 jam terakhir atau batas harian tercapai.');
    return false;
  }
  try {
    const r = await fetch(process.env.WA_API_URL || 'https://api.fonnte.com/send', { method: 'POST', headers: { Authorization: token, 'Content-Type': 'application/json' }, body: JSON.stringify({ target, message }), signal: AbortSignal.timeout(10000) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j.status === false) { console.error('[WA] Gagal kirim:', r.status, j.reason || j.message || ''); return false; }
    console.log('[WA] Terkirim ke', target.slice(0, 5) + '*****' + target.slice(-3));
    return true;
  } catch (e) { console.error('[WA] Gagal kirim:', e.message); return false; }
};
app.post('/api/public/daftar', daftarLimiter, uploadPending, (req, res) => {
  const kid = db.prepare('select id from kategori order by urutan,id').get()?.id;
  const b = { ...req.body, kategori_id: kid };
  const logo = req.files?.logo?.[0];
  // Salinan Badan Hukum (PDF legal) dan SKTO hanya disimpan bila status kepemilikan "ya";
  // selain itu berkas diabaikan agar tidak dianggap dokumen resmi.
  const legalYa = String(b.legal_status ?? '').trim().toLowerCase() === 'ya';
  const sktoYa = String(b.skto_status ?? '').trim().toLowerCase() === 'ya';
  const docs = uploadedDocs(req).filter(([j]) => (j !== 'skto' || sktoYa) && (j !== LEGAL_DOC || legalYa));
  const kat = String(b.kategori_nama || '').trim().replace(/\s+/g, ' ');
  // Ketentuan pendaftaran: logo PNG/JPG/JPEG maks. 1 MB, kolom wajib terisi, AD/ART + Company Profile,
  // serta tiga dokumen inti: SK Pengurusan, Surat Keterangan Domisili, dan Program Kerja.
  const kosong = [['bentuk', 'Bentuk ormas'], ['bidang_kegiatan', 'Bidang kegiatan'], ['kemantren', 'Kemantren'], ['sekretaris', 'Sekretaris'], ['bendahara', 'Bendahara'], ['email_ormas', 'Email ormas'], ['anggota_total', 'Total anggota'], ['anggota_perempuan', 'Anggota perempuan'], ['anggota_lansia', 'Anggota lansia'], ['anggota_disabilitas', 'Anggota disabilitas']].find(([k]) => !String(b[k] ?? '').trim());
  const kurang = DOK_WAJIB.filter((j) => !docs.some(([x]) => x === j)).map((j) => DOC_TYPES[j]);
  const err0 = !logo ? 'Logo ormas wajib diunggah' : !['image/png', 'image/jpeg'].includes(logo.mimetype) ? 'Logo harus berformat PNG, JPG, atau JPEG' : logo.size > 1048576 ? 'Ukuran logo maksimal 1 MB'
    : kosong ? `${kosong[1]} wajib diisi` : !docs.some(([j]) => j === 'adart') ? 'Dokumen AD/ART wajib diunggah'
      : !docs.some(([j]) => j === 'company_profile') ? 'Company Profile wajib diunggah'
        : kurang.length ? `Dokumen wajib belum diunggah: ${kurang.join(', ')}`
          : legalYa && !docs.some(([j]) => j === LEGAL_DOC) ? `${DOC_TYPES.legal} wajib diunggah karena status "Ya, sudah memiliki"`
            : sktoYa && !docs.some(([j]) => j === 'skto') ? 'PDF SKTO wajib diunggah karena status "Ya, sudah memiliki"'
            : null;
  if (err0) return fail(req, res, err0);
  const err = !kid ? 'Sistem belum siap menerima pendaftaran' : !kat || kat.length > 100 ? 'Kategori wajib diisi (maks. 100 karakter)'
    : validateOrmas(b) || (!waNumber(b.nomor_whatsapp_ketua) ? 'Nomor WhatsApp ketua wajib diisi dengan benar (contoh: 081234567890)' : !String(b.nama_ketua || '').trim() ? 'Nama ketua wajib diisi' : !String(b.alamat || '').trim() ? 'Alamat wajib diisi' : null);
  if (err) return fail(req, res, err);
  const nama = String(b.nama_ormas).trim();
  if (db.prepare(`select 1 from ormas where lower(nama_ormas)=lower(?) union select 1 from pendaftaran_ormas where lower(nama_ormas)=lower(?) and status='tindaklanjuti'`).get(nama, nama))
    return fail(req, res, 'Ormas dengan nama ini sudah terdaftar atau sedang diproses', 409);
  const { kategori_id, status_dokumen, status_operasional, status_publikasi, ...data } = rowOf(b, {});
  const t = now();
  let akses;
  db.transaction(() => {
    const pid = db.prepare('insert into pendaftaran_ormas(nama_ormas,kategori_nama,data,logo_key,logo_local_key,logo_nama,created_at,updated_at) values(?,?,?,?,?,?,?,?)')
      .run(nama, kat, JSON.stringify(data), logo?.filename || null, logo?.filename || null, logo ? cleanName(logo.originalname) : null, t, t).lastInsertRowid;
    docs.forEach(([j, f]) => db.prepare('insert into pendaftaran_dokumen(pendaftaran_id,jenis,nama_file,storage_key,local_key,ukuran) values(?,?,?,?,?,?)').run(pid, j, cleanName(f.originalname), f.filename, f.filename, f.size));
    // Batch 10: ID acak. Verifikasi hanya memakai OTP yang dikirim ke email pendaftar.
    akses = terbitkanAkses(pid);
    siapkanItemPendaftaran(pid, { ...data, nama_ormas: nama, kategori_nama: kat }, docs.map(([j]) => j), logo?.filename || null);
    catatRiwayat(pid, 'tindaklanjuti', 'Pendaftaran dikirim', null, 'ormas');
  })();
  const buang = [...(sktoYa ? [] : (req.files?.skto || [])), ...(legalYa ? [] : (req.files?.legal || []))];
  buang.forEach((f) => fs.rm(f.path, { force: true }, () => {}));
  notify({ jenis: 'admin', judul: `Pendaftaran ormas baru: ${nama}`, pesan: 'Ada ormas baru yang mendaftar. TINDAK LANJUTI!' });
  liveBroadcast(); // rute /public tidak memicu sinyal otomatis
  res.json({ ok: true, tracking_id: akses.tracking_id });
  sendWA(b.nomor_whatsapp_ketua, `Halo, ${nama}. Berkas Anda sudah kami terima. Tracking ID: ${akses.tracking_id}. Simpan ID ini. Saat ingin mengecek status, buka menu Tracking Pendaftaran dan pilih Kirim OTP lewat email atau WhatsApp. Terima kasih.`);
});

const pendCount = () => db.prepare(`select count(*) c from pendaftaran_ormas where status in ('tindaklanjuti','hangus')`).get().c;
app.get('/api/admin/pendaftaran/count', auth('view_ormas'), (req, res) => res.json({ count: pendCount() }));
app.get('/api/admin/pendaftaran', auth('view_ormas'), (req, res) => {
  const rows = db.prepare(`select * from pendaftaran_ormas where status in ('tindaklanjuti','dikembalikan','hangus','ditolak') order by (status='tindaklanjuti') desc, (status='hangus') desc, id desc limit 100`).all();
  res.json(rows.map((p) => ({ ...p, data: JSON.parse(p.data), status_label: statusLabel(p), has_logo: !!p.logo_key, docs: db.prepare('select id,jenis,nama_file,ukuran from pendaftaran_dokumen where pendaftaran_id=?').all(p.id) })));
});
const sendPend = (res, file, mime) => {
  if (!file || !fs.existsSync(file)) return res.status(404).json({ error: 'Berkas tidak ditemukan' });
  res.set({ 'Content-Type': mime, 'Content-Disposition': 'inline', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' }); res.sendFile(file);
};
// Sebagian berkas pendaftaran bisa sudah pindah ke Drive sebelum approval selesai.
// Baca dari Drive dulu, lalu jatuh ke berkas pending lokal bila Drive sedang tidak tersedia.
const sendPendAman = async (res, key, localKey, mime) => {
  if (isDrive(key)) {
    try {
      const buf = await driveDownload(key.slice(3));
      return res.set({ 'Content-Type': /^image\//.test(mime) ? sniffBuf(buf) : mime, 'Content-Disposition': 'inline', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' }).send(buf);
    } catch (e) {
      console.error('Gagal membaca berkas pendaftaran dari Drive:', e.message);
      if (!localKey) return res.status(404).json({ error: 'Berkas tidak ditemukan' });
    }
  }
  sendPend(res, localKey && path.join(PENDING, path.basename(localKey)), mime);
};
app.get('/api/admin/pendaftaran/:id/dok/:did', auth('view_docs'), async (req, res) => {
  const d = db.prepare('select * from pendaftaran_dokumen where id=? and pendaftaran_id=?').get(+req.params.did, +req.params.id);
  if (!d) return res.status(404).json({ error: 'Berkas tidak ditemukan' });
  await sendPendAman(res, d.storage_key, d.local_key || d.storage_key, 'application/pdf');
});
app.get('/api/admin/pendaftaran/:id/logo', auth('view_ormas'), async (req, res) => {
  const p = db.prepare('select logo_key,logo_local_key from pendaftaran_ormas where id=?').get(+req.params.id);
  if (!p?.logo_key) return sendPend(res, null, 'image/png');
  const localKey = p.logo_local_key || p.logo_key;
  const f = localKey && path.join(PENDING, path.basename(localKey));
  await sendPendAman(res, p.logo_key, localKey, f && fs.existsSync(f) ? sniffImg(f) : 'image/png');
});

app.post('/api/admin/pendaftaran/:id/approve', auth('manage_ormas'), async (req, res) => {
  // Status 'dikembalikan' dan 'ditolak' sengaja ikut diterima: bila admin salah
  // menekan tombol tolak/kembalikan, admin masih bisa mengoreksi dengan menandai
  // semua item Terverifikasi lalu menyetujui langsung. Berkas pendaftaran tidak
  // dihapus saat ditolak, sehingga persetujuan ulang tetap bisa memakai berkas itu.
  // Item yang belum lengkap tetap ditolak oleh pemeriksaan `belum` di bawah.
  const p = db.prepare(`select * from pendaftaran_ormas where id=? and status in ('tindaklanjuti','dikembalikan','ditolak')`).get(+req.params.id);
  if (!p) return res.status(404).json({ error: 'Pendaftaran tidak ditemukan atau sudah diproses' });
  const kn = String(req.body?.kategori_nama || p.kategori_nama).trim().replace(/\s+/g, ' ').slice(0, 100);
  if (!kn) return res.status(400).json({ error: 'Kategori wajib diisi' });
  // Tombol "Setujui pendaftaran ormas" hanya muncul bila semua item ditandai terverifikasi.
  // Simpan penandaan item itu dulu, lalu tolak approve bila masih ada item yang belum terverifikasi.
  const masuk = Array.isArray(req.body?.items) ? req.body.items : [];
  if (masuk.length) {
    const valid = new Set(db.prepare('select item_key from pendaftaran_item where pendaftaran_id=?').all(p.id).map((x) => x.item_key));
    const t = now();
    db.transaction(() => {
      for (const it of masuk) {
        if (!valid.has(it?.key)) continue;
        const st = ['terverifikasi', 'revisi', 'pending'].includes(it.status) ? it.status : 'pending';
        db.prepare('update pendaftaran_item set status=?,catatan=?,updated_at=? where pendaftaran_id=? and item_key=?')
          .run(st, st === 'revisi' ? String(it.catatan || '').trim().slice(0, 900) : null, t, p.id, it.key);
      }
    })();
  }
  const belum = db.prepare("select count(*) c from pendaftaran_item where pendaftaran_id=? and status<>'terverifikasi'").get(p.id).c;
  if (belum) return res.status(400).json({ error: `Masih ada ${belum} item yang belum terverifikasi. Periksa semua item dan tandai Terverifikasi (terkunci) sebelum menyetujui.` });
  const pdocs = db.prepare('select * from pendaftaran_dokumen where pendaftaran_id=?').all(p.id);
  // Kode dan folder ormas dibuat LEBIH DULU, sebelum berkas diunggah ke Drive.
  const seq = db.transaction(() => { const n = +S('ormas_seq') + 1; setSetting('ormas_seq', n); return n; }).immediate();
  const kode = 'Ormas-' + String(seq).padStart(3, '0');
  // Approval tidak boleh menunggu Drive berjam-jam, tetapi 20 detik ternyata terlalu
  // pendek untuk Company Profile ~7 MB. Beri waktu lebih longgar + satu percobaan ulang
  // (clientKey membuat percobaan ulang tidak menggandakan berkas). Bila tetap gagal,
  // semua berkas berikutnya disimpan lokal dan sinkronisasi latar belakang akan mencoba lagi.
  const driveCepat = { timeoutMs: Math.min(60000, Math.max(10000, +process.env.GDRIVE_APPROVE_TIMEOUT_MS || 45000)), retries: 1 };
  const siap = await siapkanDrive(kode, p.nama_ormas, { timeoutMs: 20000, retries: 0 });
  const folder = siap.folder;
  let driveDown = siap.fallback || (driveOn() && !folder);
  let driveWarning = driveDown;
  const uploaded = [], moved = [], keys = new Map(); let logoKey = null;
  const undo = () => {
    // Jangan hapus berkas Drive yang sudah tercatat: unggahan yang berhasil harus dipakai ulang saat ACC diulang.
    moved.forEach(([dst, src]) => { try { fs.renameSync(dst, src); } catch {} });
    if (folder?.baru && !uploaded.length) driveDeleteFolder(kode);
  };
  const keLokal = (src, dir, key) => {
    const dst = path.join(dir, path.basename(String(key)));
    if (path.resolve(src) !== path.resolve(dst)) fs.renameSync(src, dst);
    moved.push([dst, src]);
    return key;
  };
  // storage_key adalah berkas terkini. local_key bisa tertinggal dari versi lama
  // (mis. sebelum perbaikan revisi), jadi cek keduanya sebelum menyatakan hilang.
  const cariBerkasPending = (utama, cadangan) => {
    for (const key of [utama, cadangan]) {
      if (!key || isDrive(key)) continue;
      const src = path.join(PENDING, path.basename(String(key)));
      if (fs.existsSync(src)) return src;
    }
    return null;
  };
  const asalDok = new Map();
  let asalLogo = null;
  try {
    for (const d of pdocs) {
      // Sebagian berkas mungkin sudah berhasil diunggah pada percobaan sebelumnya.
      // Pakai id Drive yang tersimpan, jangan unggah ulang.
      if (isDrive(d.storage_key)) { keys.set(d.id, d.storage_key); continue; }
      const src = cariBerkasPending(d.storage_key, d.local_key);
      if (!src) throw new Error(`Berkas "${d.nama_file}" tidak ditemukan di penyimpanan sementara`);
      asalDok.set(d.id, src);
      if (driveDown) {
        keys.set(d.id, keLokal(src, FILES, d.storage_key));
        if (driveOn()) driveWarning = true;
        continue;
      }
      try {
        const g = await driveUpload(src, `${DOC_TYPES[d.jenis] || 'Dokumen'} - ${d.nama_file}`, {
          kind: 'pdf', mime: docMime(d.jenis, d.nama_file), kode, nama: p.nama_ormas, parent: folder?.pdf,
          timeoutMs: driveCepat.timeoutMs, retries: driveCepat.retries, clientKey: `pendaftaran:${p.id}:dok:${d.id}`,
        });
        const key = 'gd:' + g;
        // Simpan progres per berkas sebelum lanjut ke berkas berikutnya.
        db.prepare('update pendaftaran_dokumen set storage_key=? where id=?').run(key, d.id);
        d.storage_key = key; keys.set(d.id, key); uploaded.push(g);
      } catch (e) {
        console.error(`Google Drive gagal menyimpan ${d.nama_file}, memakai penyimpanan lokal:`, e.message);
        driveDown = true; driveWarning = true;
        keys.set(d.id, keLokal(src, FILES, d.storage_key));
      }
    }
    if (p.logo_key) {
      if (isDrive(p.logo_key)) logoKey = p.logo_key;
      else {
        const src = cariBerkasPending(p.logo_key, p.logo_local_key);
        if (!src) throw new Error('Logo tidak ditemukan di penyimpanan sementara');
        asalLogo = src;
        if (driveDown) {
          logoKey = keLokal(src, LOGOS, p.logo_key);
          if (driveOn()) driveWarning = true;
        } else {
          try {
            const g = await driveUpload(src, `Logo - ${p.logo_nama || 'logo'}`, {
              kind: 'logo', mime: sniffImg(src), kode, nama: p.nama_ormas, parent: folder?.logo,
              timeoutMs: driveCepat.timeoutMs, retries: driveCepat.retries, clientKey: `pendaftaran:${p.id}:logo`,
            });
            logoKey = 'gd:' + g;
            db.prepare('update pendaftaran_ormas set logo_key=? where id=?').run(logoKey, p.id);
            uploaded.push(g);
          } catch (e) {
            console.error('Google Drive gagal menyimpan logo, memakai penyimpanan lokal:', e.message);
            driveDown = true; driveWarning = true;
            logoKey = keLokal(src, LOGOS, p.logo_key);
          }
        }
      }
    }
  } catch (e) { undo(); console.error('Gagal memproses berkas pendaftaran:', e.message); return res.status(502).json({ error: `Berkas gagal diunggah: ${e.message}` }); }
  const catatanItemSebelum = db.prepare(`select id,item_key,catatan from pendaftaran_item where pendaftaran_id=? and status='revisi' and catatan is not null`).all(p.id);
  let r;
  try {
    r = db.transaction(() => {
      let kat = db.prepare('select id from kategori where lower(nama_kategori)=lower(?)').get(kn);
      if (!kat) kat = { id: db.prepare('insert into kategori(nama_kategori,status_aktif,urutan) values(?,1,?)').run(kn, db.prepare('select coalesce(max(urutan),0)+1 n from kategori').get().n).lastInsertRowid };
      const row = rowOf({ ...JSON.parse(p.data), nama_ormas: p.nama_ormas, kategori_id: kat.id }, {});
      row.status_publikasi = 'Publik'; // tampil di katalog setelah disetujui
      row.status_dokumen = pdocs.filter((d) => REQ_DOCS.includes(d.jenis)).length >= REQ_DOCS.length ? 'Lengkap' : 'Belum Lengkap';
      const cols = Object.keys(row);
      const id = db.prepare(`insert into ormas(kode_ormas,logo_key,${cols.join(',')},created_at,updated_at,created_by,updated_by) values(?,?,${cols.map(() => '?').join(',')},?,?,?,?)`)
        .run(kode, logoKey, ...cols.map((c) => row[c]), now(), now(), req.admin.id, req.admin.id).lastInsertRowid;
      const tApprove = now();
      pdocs.forEach((d) => db.prepare('insert into dokumen_ormas(ormas_id,jenis_dokumen,nama_file,storage_key,mime_type,ukuran_file,uploaded_at,uploaded_by,klasifikasi_akses,pending,status_verifikasi,verifikasi_oleh,verifikasi_at) values(?,?,?,?,?,?,?,?,?,0,?,?,?)')
        .run(id, d.jenis, d.nama_file, keys.get(d.id), docMime(d.jenis, d.nama_file), d.ukuran, tApprove, req.admin.id, klas(d.jenis), 'terverifikasi', req.admin.id, tApprove));
      db.prepare(`update pendaftaran_ormas set status='disetujui',ormas_id=?,kategori_nama=?,catatan=null,batas_revisi=null,tanggal_dikembalikan=null,pengingat_3hari=0,izin_khusus=0,updated_at=? where id=?`).run(id, kn, now(), p.id);
      db.prepare("update pendaftaran_item set status='terverifikasi',catatan=null,updated_at=? where pendaftaran_id=?").run(now(), p.id);
      catatRiwayat(p.id, 'disetujui', 'Pendaftaran disetujui', null, 'admin');
      return { id, kode };
    }).immediate();
  } catch (e) { undo(); console.error('Gagal menyetujui pendaftaran:', e.message); return res.status(500).json({ error: 'Pendaftaran gagal disetujui. Tidak ada data yang berubah.' }); }
  // Bersihkan berkas sementara memakai sumber yang benar-benar dipakai di atas.
  // local_key lama bisa sudah terhapus, sedangkan berkas terkini masih di PENDING.
  const hapusSementara = (key) => { if (key) unlink(PENDING, key); };
  pdocs.forEach((d) => { hapusSementara(asalDok.get(d.id)); hapusSementara(d.local_key); hapusSementara(d.storage_key); });
  hapusSementara(asalLogo); hapusSementara(p.logo_local_key); hapusSementara(p.logo_key);
  organizeOrmas(r.id); // jaring pengaman: rapikan berkas lama yang masih ada di folder induk Drive
  // Riwayat catatan pemeriksaan pendaftaran ikut terbawa ke dashboard ormas setelah disetujui.
  if (p.catatan) catatCatatanAdmin({ ormasId: r.id, pendaftaranId: p.id, sumber: 'pendaftaran', kategori: 'Pendaftaran', judul: 'Catatan pemeriksaan pendaftaran', isi: p.catatan, link: '/portal/data', oleh: req.admin.username });
  for (const ri of db.prepare(`select id,label,catatan from pendaftaran_riwayat where pendaftaran_id=? and oleh='admin' and catatan is not null`).all(p.id))
    catatCatatanAdmin({ ormasId: r.id, pendaftaranId: p.id, sumber: 'riwayat_pendaftaran', kategori: 'Pendaftaran', judul: ri.label || 'Catatan pendaftaran', isi: ri.catatan, link: '/portal/data', oleh: req.admin.username, kunci: `riwayat_pendaftaran|riwayat:${ri.id}` });
  for (const it of catatanItemSebelum)
    catatCatatanAdmin({ ormasId: r.id, pendaftaranId: p.id, sumber: 'revisi_item', kategori: 'Pendaftaran', judul: `Revisi item: ${it.item_key}`, isi: it.catatan, link: '/portal/data', oleh: req.admin.username, kunci: `revisi_item|item:${it.id}` });
  const portal = newPortalAccount(r.id, r.kode); // ditampilkan sekali kepada admin untuk diberikan ke ormas
  log(req, 'setujui_pendaftaran', r.id, `Menyetujui pendaftaran ${r.kode}: ${p.nama_ormas}`);
  notifAdmin(req, `Menyetujui pendaftaran ormas baru ${r.kode} (${p.nama_ormas})`, r.id);
  notifOrmas(r.id, { kategori: 'Information', jenis: 'selamat_datang', judul: 'Selamat datang di SIDOMAS', pesan: 'Pendaftaran ormas Anda sudah disetujui. Lengkapi data dan dokumen lewat menu Data Ormas, lalu unggah PDF Laporan Kegiatan Tahunan lewat menu Laporan Tahunan.' });
  if (driveWarning) console.warn(`[Drive] ${r.kode}: ${DRIVE_WARNING}`);
  // Bila ada berkas yang jatuh ke lokal, coba unggah ulang di latar belakang setelah
  // approval selesai. Admin tidak perlu menunggu atau mengulang proses ACC.
  if (driveWarning && driveOn()) setTimeout(() => { sinkronkanBerkasLokal(r.id).catch((e) => console.error('[Drive] Sinkron susulan gagal:', e.message)); }, 10000);
  res.json({ ...r, portal, tracking_id: p.tracking_id, ...(driveWarning ? { warning: DRIVE_WARNING } : {}) });
});

app.post('/api/admin/pendaftaran/:id/reject', auth('manage_ormas'), (req, res) => {
  const p = db.prepare(`select * from pendaftaran_ormas where id=? and status in ('tindaklanjuti','dikembalikan')`).get(+req.params.id);
  if (!p) return res.status(404).json({ error: 'Pendaftaran tidak ditemukan atau sudah diproses' });
  const alasan = String(req.body?.catatan || '').trim().slice(0, 500);
  // Berkas sengaja TIDAK dihapus agar admin bisa membatalkan kekeliruan menolak
  // dan menyetujui pendaftaran yang sama. Penghapusan permanen tidak dilakukan
  // otomatis di sini; data tetap aman di penyimpanan sementara/Drive.
  db.transaction(() => {
    db.prepare(`update pendaftaran_ormas set status='ditolak',catatan=?,batas_revisi=null,tanggal_dikembalikan=null,pengingat_3hari=0,izin_khusus=0,updated_at=? where id=?`).run(alasan, now(), p.id);
    catatRiwayat(p.id, 'ditolak', 'Pendaftaran ditolak', alasan || null, 'admin');
  })();
  log(req, 'tolak_pendaftaran', null, `Menolak pendaftaran ormas baru: ${p.nama_ormas}`);
  res.json({ ok: true });
});

// --- Perubahan dari portal: keputusan diambil PER ITEM (kolom/logo/dokumen) ---
// Endpoint umum ini hanya menyelesaikan sisa usulan yang sudah diputus per item.
// Kolom dan berkas TIDAK pernah disetujui massal lewat sini.
app.post('/api/admin/ormas/:id/verify', auth('manage_ormas'), async (req, res) => {
  const id = +req.params.id;
  const o = db.prepare('select * from ormas where id=?').get(id);
  if (!o) return res.status(404).json({ error: 'Data tidak ditemukan' });
  const pd = pendingOf(id);
  if (!pd) return res.status(400).json({ error: 'Tidak ada perubahan yang menunggu verifikasi' });
  const items = itemPerubahan(id, true);
  const pdocs = db.prepare('select * from dokumen_ormas where ormas_id=? and pending=1 order by id').all(id);
  let driveWarning = false;

  // Kompatibilitas data lama: bila belum ada item per kolom, terapkan kolom yang diusulkan.
  // Untuk usulan baru, semua kolom sudah diterapkan satu per satu lewat endpoint item.
  if (!items.length) {
    const cols = Object.keys(pd.data).filter((k) => PORTAL_FIELDS.includes(k));
    db.transaction(() => {
      db.prepare(`update ormas set ${cols.map((k) => k + '=?').join(',')}${cols.length ? ',' : ''}catatan_penolakan='',updated_at=?,updated_by=? where id=?`)
        .run(...cols.map((k) => (INT_FIELDS.includes(k) ? (String(pd.data[k] ?? '') === '' ? null : +pd.data[k]) : String(pd.data[k] ?? ''))), now(), req.admin.id, id);
    })();
  }
  // Logo lama (tanpa item) tetap bisa diterapkan lewat tombol umum.
  if (pd.logo_key && !items.some((x) => x.item_key === 'logo')) {
    const src = path.join(PENDING, path.basename(pd.logo_key));
    if (!fs.existsSync(src)) return res.status(404).json({ error: 'Logo baru tidak ditemukan di penyimpanan sementara' });
    const siap = await siapkanDrive(o.kode_ormas, o.nama_ormas);
    const uploaded = [], moved = [];
    try {
      const r = await pindahKeResmi({ src, key: pd.logo_key, dir: LOGOS, folder: siap.folder, fallback: siap.fallback, nama: `Logo - ${pd.logo_nama || 'logo'}`, mime: sniffImg(src), kind: 'logo', kode: o.kode_ormas, namaOrmas: o.nama_ormas, uploaded, moved, driveOpts: { clientKey: `${o.kode_ormas}:logo:${path.basename(String(pd.logo_key))}` } });
      db.transaction(() => {
        db.prepare('update ormas set logo_key=?,updated_at=?,updated_by=? where id=?').run(r.key, now(), req.admin.id, id);
        db.prepare('update perubahan_ormas set logo_key=NULL,logo_nama=NULL,remove_logo=0,updated_at=? where ormas_id=?').run(now(), id);
      })();
      if (o.logo_key) await hapusLogo(o.logo_key);
      if (r.local && driveOn()) driveWarning = true;
    } catch (e) {
      uploaded.forEach((g) => driveDelete(g));
      moved.forEach(([dst, asal]) => { try { fs.renameSync(dst, asal); } catch {} });
      console.error('Gagal memverifikasi logo:', e.message);
      return res.status(502).json({ error: `Logo gagal diterapkan: ${e.message}` });
    }
  }
  const sisa = db.prepare("select 1 from perubahan_item where ormas_id=? and status in ('menunggu','perlu_perbaikan') limit 1").get(id);
  const sisaDok = db.prepare('select 1 from dokumen_ormas where ormas_id=? and pending=1 limit 1').get(id);
  const pdSekarang = pendingOf(id);
  const logoMenunggu = !!pdSekarang?.logo_key || !!pdSekarang?.remove_logo;
  db.transaction(() => {
    db.prepare('update ormas set status_dokumen=?,catatan_penolakan=\'\',updated_at=?,updated_by=? where id=?')
      .run(statusDokumenOtomatis(id), now(), req.admin.id, id);
    if (!sisa && !sisaDok && !logoMenunggu) {
      db.prepare('delete from perubahan_ormas where ormas_id=?').run(id);
      hapusItemSelesai(id);
    }
  })();
  organizeOrmas(id);
  if (driveWarning && driveOn()) setTimeout(() => { sinkronkanBerkasLokal(id).catch((e) => console.error('[Drive] Sinkron susulan gagal:', e.message)); }, 10000);
  const tersisa = (sisa ? 1 : 0) + (sisaDok ? 1 : 0) + (logoMenunggu ? 1 : 0);
  log(req, 'verifikasi_perubahan', id, `Memverifikasi perubahan ${o.kode_ormas}: ${items.length} item kolom/logo diputus, ${pdocs.length} berkas tetap diverifikasi per dokumen${tersisa ? `, ${tersisa} item masih menunggu` : ''}`);
  notifAdmin(req, `Memverifikasi perubahan dari ${o.kode_ormas} (${o.nama_ormas})`, id);
  notifOrmas(id, { kategori: 'Information', jenis: 'verifikasi', judul: tersisa ? 'Sebagian perubahan diverifikasi' : 'Perubahan diverifikasi',
    pesan: tersisa ? 'Sebagian perubahan sudah diverifikasi dan diterapkan. Item lain masih menunggu keputusan admin per item.' : 'Seluruh perubahan yang Anda ajukan sudah diverifikasi dan diterapkan ke katalog.' });
  if (driveWarning) console.warn(`[Drive] ${o.kode_ormas}: ${DRIVE_WARNING}`);
  res.json({ ok: true, item_tersisa: tersisa, ...(driveWarning ? { warning: DRIVE_WARNING } : {}) });
});

// Verifikasi SATU berkas. Keputusan hanya menyentuh baris dokumen_id yang dikirim,
// sehingga menyetujui/menolak berkas lain tidak pernah mengubah berkas ini.
app.post('/api/admin/ormas/:id/dok/:dokumen_id/verifikasi', auth('manage_ormas'), async (req, res) => {
  const id = +req.params.id, dokId = +req.params.dokumen_id;
  const o = db.prepare('select * from ormas where id=?').get(id);
  // Query memakai ormas_id + dokumen_id: ID dokumen milik ormas lain harus ditolak.
  const d = db.prepare('select * from dokumen_ormas where id=? and ormas_id=? and jenis_dokumen is not null').get(dokId, id);
  if (!o || !d) return res.status(404).json({ error: 'Dokumen tidak ditemukan pada ormas ini' });
  if ((d.jenis_dokumen === LEGAL_DOC || d.jenis_dokumen === 'badan_hukum') && o.legal_status !== 'ya') return res.status(400).json({ error: `Status kepemilikan harus "Sudah Memiliki" sebelum memverifikasi ${DOC_TYPES.legal}` });
  if (d.status_verifikasi === 'terverifikasi' && !d.pending) return res.status(409).json({ error: `${dokLabel(d.jenis_dokumen)} sudah disetujui dan terkunci.` });
  const status = ['terverifikasi', 'perlu_perbaikan'].includes(req.body?.status) ? req.body.status : '';
  if (!status) return res.status(400).json({ error: 'Status verifikasi tidak valid' });
  const catatan = String(req.body?.catatan || '').trim().slice(0, 1000);
  if (status === 'perlu_perbaikan' && !catatan) return res.status(400).json({ error: 'Alasan perbaikan wajib ditulis agar ormas tahu apa yang harus diperbaiki' });
  // Saat menyetujui usulan versi baru, berkas resmi lama diganti hanya setelah keputusan ini diambil.
  const oldDocs = status === 'terverifikasi'
    ? db.prepare('select id,nama_file,storage_key from dokumen_ormas where ormas_id=? and jenis_dokumen=? and pending=0 and id<>?').all(id, d.jenis_dokumen, d.id)
    : [];

  let storageKey = d.storage_key, driveWarning = false;
  const uploaded = [], moved = [];
  const undo = () => {
    uploaded.forEach((g) => driveDelete(g));
    moved.forEach(([dst, asal]) => { try { fs.renameSync(dst, asal); } catch {} });
  };
  if (status === 'terverifikasi' && d.pending) {
    const key = String(d.storage_key || '');
    const src = path.join(PENDING, path.basename(key));
    // Unggahan portal ada di folder pending. Berkas resmi sudah tersimpan di FILES/Drive.
    const sudahResmi = key.startsWith('gd:') || fs.existsSync(path.join(FILES, path.basename(key)));
    if (fs.existsSync(src)) {
      const siap = await siapkanDrive(o.kode_ormas, o.nama_ormas);
      try {
        const r = await pindahKeResmi({
          src, key, dir: FILES, folder: siap.folder, fallback: siap.fallback,
          nama: `${dokLabel(d.jenis_dokumen)} - ${d.nama_file}`, mime: docMime(d.jenis_dokumen, d.nama_file), kind: 'pdf',
          kode: o.kode_ormas, namaOrmas: o.nama_ormas, uploaded, moved,
          driveOpts: { clientKey: `${o.kode_ormas}:${d.jenis_dokumen}:${path.basename(String(key))}` },
        });
        storageKey = r.key;
        driveWarning = siap.fallback || (r.local && driveOn());
        if (!r.local) fs.rmSync(src, { force: true });
      } catch (e) {
        undo();
        console.error(`Gagal memindahkan ${dokLabel(d.jenis_dokumen)}:`, e.message);
        return res.status(502).json({ error: `${dokLabel(d.jenis_dokumen)} gagal dipindahkan: ${e.message}` });
      }
    } else if (!sudahResmi) {
      return res.status(404).json({ error: `Berkas ${dokLabel(d.jenis_dokumen)} tidak ditemukan di penyimpanan sementara` });
    }
  }

  try {
    db.transaction(() => {
      oldDocs.forEach((x) => db.prepare('delete from dokumen_ormas where id=?').run(x.id));
      db.prepare(`update dokumen_ormas set storage_key=?,pending=?,status_verifikasi=?,catatan_verifikasi=?,verifikasi_oleh=?,verifikasi_at=?,perlu_verifikasi_ulang=0,uploaded_by=coalesce(uploaded_by,?) where id=?`)
        .run(storageKey, status === 'terverifikasi' ? 0 : 1, status, status === 'perlu_perbaikan' ? catatan : null, req.admin.id, now(), req.admin.id, d.id);
      const sisa = db.prepare("select 1 from perubahan_item where ormas_id=? and status in ('menunggu','perlu_perbaikan') limit 1").get(id);
      const sisaDok = db.prepare('select 1 from dokumen_ormas where ormas_id=? and pending=1 and id<>? limit 1').get(id, d.id);
      const pd = pendingOf(id);
      const logoMenunggu = !!pd?.logo_key || !!pd?.remove_logo;
      const adaItem = db.prepare('select 1 from perubahan_item where ormas_id=? limit 1').get(id);
      if (pd && !sisa && !sisaDok && !logoMenunggu) {
        // Setiap kolom sudah diputus satu per satu lewat endpoint item. Bila ada item,
        // keberadaan baris usulan lama tidak boleh lagi dianggap "menunggu verifikasi".
        const dataSama = PORTAL_FIELDS.every((k) => String(pd.data[k] ?? '') === String(o[k] ?? ''));
        if (adaItem || dataSama) {
          db.prepare('delete from perubahan_ormas where ormas_id=?').run(id);
          hapusItemSelesai(id);
        }
      }
      db.prepare('update ormas set status_dokumen=?,catatan_penolakan=?,updated_at=?,updated_by=? where id=?')
        .run(statusDokumenOtomatis(id, o.legal_status), '', now(), req.admin.id, id);
    })();
  } catch (e) {
    undo();
    console.error('Gagal menyimpan verifikasi dokumen:', e.message);
    return res.status(500).json({ error: 'Verifikasi dokumen gagal disimpan.' });
  }
  if (d.pending && status === 'terverifikasi') unlink(PENDING, d.storage_key); // no-op bila berkas sudah dipindah
  if (oldDocs.length) await Promise.all(oldDocs.map((x) => hapusStored(x.storage_key)));
  organizeOrmas(id);
  if (driveWarning && driveOn()) setTimeout(() => { sinkronkanBerkasLokal(id).catch((e) => console.error('[Drive] Sinkron susulan gagal:', e.message)); }, 10000);
  // Catatan perbaikan melekat pada dokumen ini (bukan catatan admin umum).
  oldDocs.forEach((x) => catatRiwayatDokumen({ ormasId: id, dokumenId: x.id, jenis: d.jenis_dokumen, nama: dokLabel(d.jenis_dokumen),
    namaFile: x.nama_file, aksi: 'diganti', status: 'terverifikasi', oleh: req.admin.username }));
  catatRiwayatDokumen({ ormasId: id, dokumenId: d.id, jenis: d.jenis_dokumen, nama: dokLabel(d.jenis_dokumen), namaFile: d.nama_file,
    aksi: status === 'terverifikasi' ? 'setujui' : 'tolak', status, catatan, oleh: req.admin.username });
  const keputusan = status === 'terverifikasi' ? 'disetujui' : 'perlu perbaikan';
  simpanCatatanKeputusan(id, sumberCatatanDokumen(d.jenis_dokumen), `${dokLabel(d.jenis_dokumen)} ${keputusan}`, catatan, req.admin.username);
  log(req, 'verifikasi_dokumen', id, `${dokLabel(d.jenis_dokumen)} ${o.kode_ormas}: ${keputusan}${catatan ? ` — ${catatan}` : ''}`);
  notifAdmin(req, `${o.kode_ormas}: ${dokLabel(d.jenis_dokumen)} ${keputusan}`, id);
  notifOrmas(id, status === 'terverifikasi'
    ? { kategori: 'Information', jenis: [LEGAL_DOC, 'badan_hukum'].includes(d.jenis_dokumen) ? 'legal' : 'verifikasi', judul: `${dokLabel(d.jenis_dokumen)} disetujui`, pesan: `${dokLabel(d.jenis_dokumen)} Anda sudah diverifikasi admin.` }
    : { kategori: 'Required Action', jenis: [LEGAL_DOC, 'badan_hukum'].includes(d.jenis_dokumen) ? 'legal' : 'revisi', judul: `${dokLabel(d.jenis_dokumen)} perlu perbaikan`, pesan: catatan });
  if (driveWarning) console.warn(`[Drive] ${o.kode_ormas}: ${DRIVE_WARNING}`);
  res.json({ ok: true, status, catatan: status === 'perlu_perbaikan' ? catatan : null, ...(driveWarning ? { warning: DRIVE_WARNING } : {}) });
});

// Keputusan SATU kolom usulan. Hanya baris perubahan_item yang bersangkutan yang diubah.
app.post('/api/admin/ormas/:id/item/:item_id/verifikasi', auth('manage_ormas'), (req, res) => {
  const id = +req.params.id, itemId = +req.params.item_id;
  const o = db.prepare('select * from ormas where id=?').get(id);
  const it = db.prepare('select * from perubahan_item where id=? and ormas_id=?').get(itemId, id);
  if (!o || !it) return res.status(404).json({ error: 'Item perubahan tidak ditemukan pada ormas ini' });
  if (it.status === 'terverifikasi') return res.status(409).json({ error: `${it.label} sudah disetujui dan terkunci.` });
  const status = ['terverifikasi', 'perlu_perbaikan'].includes(req.body?.status) ? req.body.status : '';
  if (!status) return res.status(400).json({ error: 'Status verifikasi tidak valid' });
  const catatan = String(req.body?.catatan || '').trim().slice(0, 1000);
  if (status === 'perlu_perbaikan' && !catatan) return res.status(400).json({ error: 'Alasan perbaikan wajib ditulis agar ormas tahu apa yang harus diperbaiki' });

  const pd = pendingOf(id);
  const key = it.item_key;
  db.transaction(() => {
    db.prepare(`update perubahan_item set status=?,catatan=?,perlu_verifikasi_ulang=0,verifikasi_oleh=?,verifikasi_at=?,updated_at=? where id=?`)
      .run(status, status === 'perlu_perbaikan' ? catatan : null, req.admin.id, now(), now(), it.id);
    if (status === 'terverifikasi' && pd && key !== 'logo') {
      // Gabungkan dengan data resmi dulu: normalizeLegal butuh legal_status untuk memutuskan
      // apakah field legal boleh dipakai. Memanggilnya dengan satu kolom saja membuat nilai
      // yang baru disetujui dikembalikan ke nilai lama (bug "sudah ACC tapi masih kosong").
      const val = { ...o, [key]: String(pd.data[key] ?? '') };
      normalizeLegal(val, o); // "tidak" menyembunyikan isian tanpa menghapus data lama
      db.prepare(`update ormas set ${key}=?,catatan_penolakan='',updated_at=?,updated_by=? where id=?`)
        .run(INT_FIELDS.includes(key) ? (val[key] === '' ? null : +val[key]) : val[key], now(), req.admin.id, id);
    }
    if (status === 'terverifikasi' && key === 'logo' && pd?.logo_key) {
      const src = path.join(PENDING, path.basename(pd.logo_key));
      if (fs.existsSync(src)) {
        const keyLogo = pd.logo_key;
        fs.renameSync(src, path.join(LOGOS, path.basename(keyLogo)));
        db.prepare('update ormas set logo_key=?,updated_at=?,updated_by=? where id=?').run(keyLogo, now(), req.admin.id, id);
        void hapusLogo(o.logo_key);
        db.prepare('update perubahan_ormas set logo_key=NULL,logo_nama=NULL,remove_logo=0,updated_at=? where ormas_id=?').run(now(), id);
      }
    }
    if (status === 'terverifikasi' && key === 'logo' && pd?.remove_logo) {
      db.prepare('update ormas set logo_key=NULL,updated_at=?,updated_by=? where id=?').run(now(), req.admin.id, id);
      void hapusLogo(o.logo_key);
      db.prepare('update perubahan_ormas set logo_key=NULL,logo_nama=NULL,remove_logo=0,updated_at=? where ormas_id=?').run(now(), id);
    }
    const sisa = db.prepare("select 1 from perubahan_item where ormas_id=? and status in ('menunggu','perlu_perbaikan') and id<>? limit 1").get(id, it.id);
    const sisaDok = db.prepare('select 1 from dokumen_ormas where ormas_id=? and pending=1 limit 1').get(id);
    const pdSekarang = pendingOf(id);
    const logoMenunggu = !!pdSekarang?.logo_key || !!pdSekarang?.remove_logo;
    if (!sisa && !sisaDok && !logoMenunggu) {
      db.prepare('delete from perubahan_ormas where ormas_id=?').run(id);
      hapusItemSelesai(id);
    }
    db.prepare('update ormas set status_dokumen=?,updated_at=?,updated_by=? where id=?').run(statusDokumenOtomatis(id), now(), req.admin.id, id);
  })();
  organizeOrmas(id);
  catatRiwayatDokumen({ ormasId: id, jenis: key, nama: it.label, aksi: status === 'terverifikasi' ? 'setujui' : 'tolak', status, catatan,
    oleh: req.admin.username, tipe: it.tipe });
  simpanCatatanKeputusan(id, sumberCatatanItem(key), `${it.label} ${status === 'terverifikasi' ? 'disetujui' : 'perlu perbaikan'}`, catatan, req.admin.username);
  log(req, 'verifikasi_item', id, `${it.label} ${o.kode_ormas}: ${status === 'terverifikasi' ? 'disetujui' : `perlu perbaikan: ${catatan}`}`);
  notifAdmin(req, `${o.kode_ormas}: ${it.label} ${status === 'terverifikasi' ? 'disetujui' : 'perlu perbaikan'}`, id);
  notifOrmas(id, status === 'terverifikasi'
    ? { kategori: 'Information', jenis: 'verifikasi', judul: `${it.label} disetujui`, pesan: `Perubahan ${it.label} sudah diverifikasi admin.` }
    : { kategori: 'Required Action', jenis: 'revisi', judul: `${it.label} perlu perbaikan`, pesan: catatan });
  res.json({ ok: true, status, catatan: status === 'perlu_perbaikan' ? catatan : null });
});

// Tolak perubahan lama yang belum punya item per kolom. Untuk usulan baru, tiap item
// ditolak lewat endpoint per item/per dokumen agar tidak merusak item lain.
app.post('/api/admin/ormas/:id/reject', auth('manage_ormas'), (req, res) => {
  const id = +req.params.id;
  const o = db.prepare('select * from ormas where id=?').get(id);
  if (!o) return res.status(404).json({ error: 'Data tidak ditemukan' });
  const pd = pendingOf(id);
  if (!pd) return res.status(400).json({ error: 'Tidak ada perubahan yang menunggu verifikasi' });
  const catatan = String(req.body?.catatan || '').trim().slice(0, 900);
  const items = itemPerubahan(id, true);
  if (items.length) return res.status(400).json({ error: 'Gunakan tombol Tolak pada masing-masing item/dokumen yang perlu diperbaiki.' });
  const pdocs = db.prepare('select * from dokumen_ormas where ormas_id=? and pending=1').all(id);
  db.transaction(() => {
    pdocs.forEach((d) => {
      db.prepare('update dokumen_ormas set status_verifikasi=?,catatan_verifikasi=?,verifikasi_oleh=?,verifikasi_at=? where id=?')
        .run('perlu_perbaikan', catatan, req.admin.id, now(), d.id);
      catatRiwayatDokumen({ ormasId: id, dokumenId: d.id, jenis: d.jenis_dokumen, nama: dokLabel(d.jenis_dokumen), namaFile: d.nama_file,
        aksi: 'tolak', status: 'perlu_perbaikan', catatan, oleh: req.admin.username });
    });
    db.prepare('delete from perubahan_ormas where ormas_id=?').run(id);
    db.prepare('update ormas set status_dokumen=?,catatan_penolakan=?,updated_at=?,updated_by=? where id=?').run(statusDokumenOtomatis(id), catatan, now(), req.admin.id, id);
  })();
  simpanCatatanKeputusan(id, 'revisi', `Perubahan ${o.kode_ormas} ditolak`, catatan, req.admin.username);
  log(req, 'tolak_perubahan', id, `Menolak perubahan dari ormas ${o.kode_ormas}${catatan ? ': ' + catatan : ''}`);
  notifAdmin(req, `Menolak perubahan dari ${o.kode_ormas} (${o.nama_ormas})`, id);
  notifOrmas(id, { kategori: 'Required Action', jenis: 'revisi', judul: 'Permintaan revisi: perubahan ditolak admin', pesan: catatan || 'Perubahan yang Anda ajukan ditolak admin. Periksa data dan dokumen Anda, lalu ajukan kembali.' });
  res.json({ ok: true });
});

app.delete('/api/admin/ormas/:id', auth('manage_ormas'), (req, res) => {
  const o = db.prepare('select * from ormas where id=?').get(+req.params.id);
  if (!o) return res.status(404).json({ error: 'Data tidak ditemukan' });
  const docs = db.prepare('select storage_key,pending from dokumen_ormas where ormas_id=?').all(o.id);
  const laps = db.prepare('select dokumentasi_key k,dokumentasi_pending p from laporan_tahunan where ormas_id=?').all(o.id);
  const pl = db.prepare('select logo_key from perubahan_ormas where ormas_id=?').get(o.id);
  db.prepare('delete from ormas where id=?').run(o.id);
  docs.forEach((d) => removeStored(d.storage_key, !!d.pending)); removeLogoFile(o.logo_key);
  laps.forEach((l) => l.k && removeStored(l.k, !!l.p)); // dokumentasi laporan tahunan ikut dihapus (pending/local/Drive)
  if (pl?.logo_key) unlink(PENDING, pl.logo_key);
  if (driveOn()) driveDeleteFolder(o.kode_ormas); // folder ormas ikut dibuang ke Sampah Drive
  log(req, 'hapus_ormas', null, `Menghapus ${o.kode_ormas}: ${o.nama_ormas}`);
  notifAdmin(req, `Menghapus ${o.kode_ormas}: ${o.nama_ormas}`, null);
  res.json({ ok: true });
});

app.get('/api/admin/files/:id', auth('view_docs'), (req, res) => {
  const d = db.prepare('select * from dokumen_ormas where id=?').get(+req.params.id);
  if (!d) return res.status(404).json({ error: 'Dokumen tidak ditemukan' });
  sendPdf(req, res, d, req.query.dl === '1', 'akses_dokumen_admin');
});

// --- Ekspor ---
const sendXlsx = async (res, name, header, rows) => {
  try {
    const title = 'DATA ORGANISASI KEMASYARAKATAN (ORMAS)';
    const cols = header.length + 1, A = (n) => ({ style: 'thin', color: { argb: 'FF94A3B8' } });
    const wb = new ExcelJS.Workbook(); wb.creator = 'SIDOMAS';
    const ws = wb.addWorksheet('Data Ormas', {
      views: [{ state: 'frozen', ySplit: 4 }],
      pageSetup: { paperSize: header.length > 12 ? 8 : 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0, horizontalCentered: true, printTitlesRow: '4:4', margins: { left: 0.4, right: 0.4, top: 0.6, bottom: 0.6, header: 0.3, footer: 0.3 } },
      headerFooter: { oddFooter: '&LSIDOMAS - Bidang Poldagri&CHalaman &P dari &N&RDicetak &D' },
    });
    ws.mergeCells(1, 1, 1, cols); Object.assign(ws.getCell(1, 1), { value: title }); ws.getCell(1, 1).font = { bold: true, size: 14, color: { argb: 'FF0B2250' } };
    ws.mergeCells(2, 1, 2, cols); ws.getCell(2, 1).value = `Bidang Poldagri - Tanggal cetak: ${new Date().toLocaleDateString('id-ID', { timeZone: 'Asia/Jakarta', dateStyle: 'long' })} - Jumlah data: ${rows.length}`; ws.getCell(2, 1).font = { size: 10, color: { argb: 'FF475569' } };
    const data = [['No', ...header], ...rows.map((r, i) => [i + 1, ...r.map((v) => (v == null ? '' : String(v)))])];
    data.forEach((r, i) => ws.getRow(4 + i).values = r);
    ws.getColumn(1).width = 5;
    header.forEach((h, c) => { const m = Math.max(h.length * 0.9, ...rows.map((r) => String(r[c] ?? '').length)); ws.getColumn(c + 2).width = Math.min(42, Math.max(10, Math.ceil(m) + 2)); });
    data.forEach((_, i) => { const row = ws.getRow(4 + i); row.eachCell({ includeEmpty: true }, (cell, n) => {
      cell.border = { top: A(), left: A(), bottom: A(), right: A() };
      cell.alignment = { vertical: i ? 'top' : 'middle', horizontal: i === 0 || n === 1 ? 'center' : 'left', wrapText: true };
      if (i === 0) { cell.font = { bold: true, color: { argb: 'FFFFFFFF' } }; cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0B2250' } }; }
      else if (i % 2 === 0) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
    }); });
    ws.autoFilter = { from: { row: 4, column: 1 }, to: { row: 4, column: cols } };
    const buf = await wb.xlsx.writeBuffer();
    res.set({ 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': `attachment; filename="${name}"`, 'Cache-Control': 'no-store' });
    res.send(Buffer.from(buf));
  } catch (e) { console.error(e.message); if (!res.headersSent) res.status(500).json({ error: 'Gagal membuat file Excel' }); }
};
app.get('/api/admin/export/ormas', auth('export'), (req, res) => {
  const { items } = listOrmas(req.query, { paginate: false });
  log(req, 'ekspor_csv', null, `Ekspor Excel ${items.length} data ormas`);
  const legalLabel = (s) => ({ ya: 'Ya', tidak: 'Tidak' })[s] || 'Belum ditentukan';
  sendXlsx(res, `data-ormas-${today()}.xlsx`,
    ['ID Ormas', 'Nama Ormas', 'Bidang (Kategori)', 'Bentuk', 'Bidang Kegiatan', 'Kemantren', 'Alamat Kantor/Sekretariat', 'Nomor Telepon Ketua', 'Nomor Telepon Ormas', 'Email Ormas', 'Ketua', 'Sekretaris', 'Bendahara', 'Memiliki Salinan Badan Hukum / Legal Standing', 'Salinan Badan Hukum / Legal Standing - Jenis', 'Salinan Badan Hukum / Legal Standing - Nomor', 'Salinan Badan Hukum / Legal Standing - Tahun', 'Salinan Badan Hukum / Legal Standing - Berlaku s/d', 'SKTO - Nomor', 'SKTO - Tahun', 'SKTO - Berlaku s/d', 'Status Validasi', 'Jumlah Anggota', 'Anggota Perempuan', 'Anggota Lansia', 'Anggota Disabilitas', 'Link Dokumentasi', 'Instagram', 'Status Dokumen', 'Status Operasional', 'Status Publikasi', 'Dokumen Wajib Terunggah (dari 4)', 'Tanggal Dibuat', 'Tanggal Diperbarui'],
    items.map((o) => [o.kode_ormas, o.nama_ormas, o.nama_kategori, o.bentuk, o.bidang_kegiatan, o.kemantren, o.alamat, o.nomor_whatsapp_ketua, o.telepon_ormas, o.email_ormas, o.nama_ketua, o.sekretaris, o.bendahara, legalLabel(o.legal_status), o.legal_jenis, o.nomor_sk, o.legal_tahun, o.legal_berlaku_sd, o.skto_nomor, o.skto_tahun, o.skto_berlaku_sd, o.validasi, o.anggota_total, o.anggota_perempuan, o.anggota_lansia, o.anggota_disabilitas, o.link_dokumentasi, o.link_instagram, o.status_dokumen, o.status_operasional, o.status_publikasi, o.jumlah_dok, o.created_at, o.updated_at]));
});
// --- Log ---
app.get('/api/admin/logs', auth('view_logs'), (req, res) => {
  const page = Math.max(1, +req.query.page || 1), size = 25, t = `%${req.query.q || ''}%`;
  const w = `where (ringkasan like ? or nama_pengguna like ? or jenis_aktivitas like ?)`;
  const total = db.prepare(`select count(*) c from log_aktivitas ${w}`).get(t, t, t).c;
  const items = db.prepare(`select l.*,o.kode_ormas from log_aktivitas l left join ormas o on o.id=l.ormas_id ${w.replace(/ringkasan|nama_pengguna|jenis_aktivitas/g, (m) => 'l.' + m)} order by l.id desc limit ? offset ?`).all(t, t, t, size, (page - 1) * size);
  res.json({ items, total, page, pageSize: size });
});

// --- Manajemen admin ---
const superCount = (exceptId) => db.prepare(`select a.id,r.permissions from admin a join roles r on r.id=a.role_id where a.status_akun='aktif' and a.id!=?`).all(exceptId).filter((x) => JSON.parse(x.permissions).includes('manage_admins')).length;
app.get('/api/admin/accounts', auth('manage_admins'), (req, res) => res.json({
  items: db.prepare('select a.id,a.nama,a.username,a.email,a.role_id,r.nama_role,a.status_akun,a.last_login,a.created_at from admin a join roles r on r.id=a.role_id order by a.id').all(),
  roles: db.prepare('select id,nama_role from roles').all(),
}));
const validAcc = (b, creating) => {
  if (!String(b.nama || '').trim()) return 'Nama lengkap wajib diisi';
  if (creating && !/^[a-zA-Z0-9._-]{3,30}$/.test(b.username || '')) return 'Username 3-30 karakter (huruf, angka, titik, strip, garis bawah)';
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(b.email || '')) return 'Email tidak valid';
  if (!db.prepare('select 1 from roles where id=?').get(+b.role_id)) return 'Role tidak valid';
  if ((creating || b.password) && !validPassword(b.password, [b.username, b.email])) return PW_MSG;
  return null;
};
app.post('/api/admin/accounts', auth('manage_admins'), (req, res) => {
  const b = req.body || {}, err = validAcc(b, true); if (err) return res.status(400).json({ error: err });
  try {
    const id = db.prepare('insert into admin(nama,username,email,password_hash,role_id,must_change,created_at,updated_at) values(?,?,?,?,?,1,?,?)').run(b.nama.trim(), b.username, b.email.trim().toLowerCase(), bcrypt.hashSync(b.password, 10), +b.role_id, now(), now()).lastInsertRowid;
    log(req, 'tambah_admin', null, `Menambah akun ${b.username}`); notifAdmin(req, `Menambah akun admin ${b.username}`); res.json({ id });
  } catch { res.status(400).json({ error: 'Username atau email sudah digunakan' }); }
});
app.put('/api/admin/accounts/:id', auth('manage_admins'), (req, res) => {
  const id = +req.params.id, b = req.body || {}, t = db.prepare('select a.*,r.permissions from admin a join roles r on r.id=a.role_id where a.id=?').get(id);
  if (!t) return res.status(404).json({ error: 'Akun tidak ditemukan' });
  const err = validAcc({ ...b, username: t.username }, false); if (err) return res.status(400).json({ error: err });
  const status = b.status_akun === 'nonaktif' ? 'nonaktif' : 'aktif';
  const newSuper = JSON.parse(db.prepare('select permissions from roles where id=?').get(+b.role_id).permissions).includes('manage_admins');
  if (JSON.parse(t.permissions).includes('manage_admins') && t.status_akun === 'aktif' && (!newSuper || status !== 'aktif') && superCount(id) === 0)
    return res.status(400).json({ error: 'Tidak dapat menonaktifkan atau menurunkan hak akses akun terakhir dengan kewenangan tertinggi' });
  try {
    db.prepare('update admin set nama=?,email=?,role_id=?,status_akun=?,updated_at=? where id=?').run(b.nama.trim(), b.email.trim().toLowerCase(), +b.role_id, status, now(), id);
    if (b.password) db.prepare('update admin set password_hash=?,must_change=1 where id=?').run(bcrypt.hashSync(b.password, 10), id);
  } catch { return res.status(400).json({ error: 'Email sudah digunakan' }); }
  if (+b.role_id !== t.role_id) log(req, 'ubah_role', null, `Mengubah role akun ${t.username}`);
  log(req, 'ubah_admin', null, `Mengubah akun ${t.username}${b.password ? ' (reset password)' : ''}${status !== t.status_akun ? ` (${status})` : ''}`);
  notifAdmin(req, `Mengubah akun admin ${t.username}${status !== t.status_akun ? ` (${status})` : ''}`);
  res.json({ ok: true });
});

app.delete('/api/admin/accounts/:id', auth('manage_admins'), (req, res) => {
  const id = +req.params.id, t = db.prepare('select a.*,r.permissions from admin a join roles r on r.id=a.role_id where a.id=?').get(id);
  if (!t) return res.status(404).json({ error: 'Akun tidak ditemukan' });
  if (id === req.admin.id) return res.status(400).json({ error: 'Anda tidak dapat menghapus akun yang sedang Anda pakai' });
  if (JSON.parse(t.permissions).includes('manage_admins') && t.status_akun === 'aktif' && superCount(id) === 0)
    return res.status(400).json({ error: 'Tidak dapat menghapus akun terakhir dengan kewenangan tertinggi' });
  db.transaction(() => {
    db.prepare('update ormas set created_by=null where created_by=?').run(id);
    db.prepare('update ormas set updated_by=null where updated_by=?').run(id);
    db.prepare('update dokumen_ormas set uploaded_by=null where uploaded_by=?').run(id);
    db.prepare('delete from admin where id=?').run(id); // token reset ikut terhapus (cascade)
  })();
  log(req, 'hapus_admin', null, `Menghapus akun ${t.username}`);
  notifAdmin(req, `Menghapus akun admin ${t.username}`);
  res.json({ ok: true });
});

// --- Pengaturan ---
const SETTING_KEYS = ['app_name', 'max_pdf_mb', 'session_minutes', 'login_max_attempts', 'catalog_public', 'recovery_from', 'maintenance_mode', 'maintenance_message'];
const BOOL_SETTINGS = ['catalog_public', 'maintenance_mode'];
app.get('/api/admin/settings', auth('manage_settings'), (req, res) => res.json({
  settings: Object.fromEntries(SETTING_KEYS.map((k) => [k, S(k)])), timezone: 'Asia/Jakarta',
  categories: db.prepare('select * from kategori order by urutan,id').all(),
}));
app.put('/api/admin/settings', auth('manage_settings'), (req, res) => {
  const b = req.body || {}, rng = (k, lo, hi) => Number.isInteger(+b[k]) && +b[k] >= lo && +b[k] <= hi;
  if (!String(b.app_name || '').trim() || b.app_name.length > 80) return res.status(400).json({ error: 'Nama aplikasi wajib diisi (maks. 80 karakter)' });
  if (!rng('max_pdf_mb', 1, 100)) return res.status(400).json({ error: 'Batas ukuran PDF 1-100 MB' });
  if (!rng('session_minutes', 5, 1440)) return res.status(400).json({ error: 'Masa sesi 5-1440 menit' });
  if (!rng('login_max_attempts', 3, 50)) return res.status(400).json({ error: 'Batas percobaan login 3-50' });
  if (!/^[^@\s]+@[^@\s]+$/.test(b.recovery_from || '')) return res.status(400).json({ error: 'Email pengirim tidak valid' });
  db.transaction(() => SETTING_KEYS.forEach((k) => setSetting(k, BOOL_SETTINGS.includes(k) ? (b[k] === true || b[k] === 'true' ? 'true' : 'false') : String(b[k] ?? '').trim())))();
  log(req, 'ubah_pengaturan', null, 'Mengubah pengaturan sistem'); notifAdmin(req, 'Mengubah pengaturan sistem'); res.json({ ok: true });
});
app.put('/api/admin/categories', auth('manage_settings'), (req, res) => {
  const list = req.body?.items;
  if (!Array.isArray(list) || !list.length) return res.status(400).json({ error: 'Daftar kategori tidak boleh kosong' });
  const seen = new Set();
  for (const it of list) {
    const n = String(it?.nama_kategori || '').trim();
    if (!n || n.length > 80) return res.status(400).json({ error: 'Nama kategori wajib diisi (maks. 80 karakter)' });
    if (seen.has(n.toLowerCase())) return res.status(400).json({ error: `Kategori "${n}" tertulis ganda` });
    seen.add(n.toLowerCase());
  }
  const existing = db.prepare('select id,nama_kategori from kategori').all();
  const exIds = new Set(existing.map((x) => x.id));
  const keep = new Set(list.filter((i) => i.id && exIds.has(+i.id)).map((i) => +i.id));
  const removed = existing.filter((x) => !keep.has(x.id));
  for (const r of removed) {
    const c = db.prepare('select count(*) c from ormas where kategori_id=?').get(r.id).c;
    if (c) return res.status(400).json({ error: `Kategori "${r.nama_kategori}" dipakai ${c} ormas sehingga tidak bisa dihapus. Pindahkan ormasnya ke kategori lain, atau nonaktifkan saja.` });
  }
  try {
    db.transaction(() => {
      removed.forEach((r) => db.prepare('delete from kategori where id=?').run(r.id));
      keep.forEach((id) => db.prepare('update kategori set nama_kategori=? where id=?').run('__tmp_' + id, id)); // agar tukar nama tidak bentrok
      list.forEach((it, i) => {
        const n = String(it.nama_kategori).trim(), st = it.status_aktif === false || it.status_aktif === 0 ? 0 : 1;
        if (it.id && exIds.has(+it.id)) db.prepare('update kategori set nama_kategori=?,status_aktif=?,urutan=? where id=?').run(n, st, i + 1, +it.id);
        else db.prepare('insert into kategori(nama_kategori,status_aktif,urutan) values(?,?,?)').run(n, st, i + 1);
      });
    })();
  } catch { return res.status(400).json({ error: 'Gagal menyimpan kategori. Periksa nama yang ganda.' }); }
  log(req, 'ubah_pengaturan', null, `Mengubah daftar kategori (${list.length} kategori)`);
  notifAdmin(req, `Mengubah daftar kategori (${list.length} kategori)`);
  res.json({ ok: true, categories: db.prepare('select * from kategori order by urutan,id').all() });
});

// --- Fitur tambahan: notifikasi admin, notifikasi HP, dokumen kedaluwarsa, cek sesi PDF ---
setupFitur({ app, auth });
// --- Revisi Batch 4-7: dashboard ormas, laporan kegiatan tahunan, pengumuman (lihat batch.js) ---
backfillCatatan(); // Batch 15: catatan admin lama yang nyata dipindah ke tabel riwayat
setupBatch({ app, auth, portalAuth, upload, uploadPending, toDrive, siapkanFolderOrmas, promosiLaporan, fail, removeStored, sendPdf, cleanName, organizeOrmas, sinkronkanBerkasLokal, log, notifAdmin, driveWarning: DRIVE_WARNING });
setupCatatan({ app, auth, portalAuth, log });
// --- Batch 10: tracking pendaftaran, verifikasi kode akses, revisi 30 hari (lihat tracking.js) ---
setupTracking({ app, limiter, auth, uploadPending, cleanName, log, liveBroadcast, sendWA, sendMail: (to, subject, text) => sendMail(to, subject, text).then(() => true).catch((e) => { console.error('[EMAIL] Gagal mengirim notifikasi tracking:', e.message); return false; }) });

// --- Mode pemeliharaan: halaman ---
function sendMaintenancePage(req, res) {
  // Halaman maintenance tidak boleh di-cache: setelah Super Admin mematikan mode,
  // browser harus segera memuat situs normal, termasuk saat tombol Back ditekan.
  res.status(maintenanceOn() ? 503 : 200);
  res.set({ 'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate', Pragma: 'no-cache', Expires: '0', 'Retry-After': '10' });
  res.removeHeader('Content-Security-Policy'); // halaman pemeliharaan memakai CSS/JS inline
  try {
    let html = fs.readFileSync(MAINTENANCE_FILE, 'utf8');
    const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] || c));
    // Catatan/pesan resmi dari Super Admin (kolom "Pesan perawatan" di Pengaturan).
    const catatan = String(S('maintenance_message') || '').trim();
    let items = '';
    if (catatan) {
      items += `<div style="border:3px solid #1E1B4B;border-radius:14px;background:#FEF3C7;padding:14px 18px;box-shadow:6px 6px 0 #1E1B4B;"><div style="font-family:'JetBrains Mono',monospace;font-weight:700;font-size:11px;letter-spacing:.1em;color:#B45309;">CATATAN DARI SUPER ADMIN</div><div style="font-size:15px;font-weight:700;color:#1E1B4B;white-space:pre-wrap;">${esc(catatan)}</div></div>`;
    }
    const pengumuman = db.prepare(`select id,kategori,judul,pesan from pengumuman where aktif=1 and ormas_id is null order by id desc limit 5`).all();
    for (const p of pengumuman) {
      items += `<div style="border:3px solid #1E1B4B;border-radius:14px;background:#fff;padding:14px 18px;box-shadow:6px 6px 0 #F59E0B;"><div style="font-family:'JetBrains Mono',monospace;font-weight:700;font-size:11px;letter-spacing:.1em;color:#0D9488;">${esc(p.kategori || 'PENGUMUMAN')}</div><div style="font-weight:800;font-size:18px;color:#1E1B4B;">${esc(p.judul)}</div><div style="font-size:14px;color:#334155;">${esc(p.pesan)}</div></div>`;
    }
    if (items) html = html.replace('<!--PENGUMUMAN-->', items);
    return res.type('html').send(html);
  } catch {
    return res.type('html').send(`<!doctype html><html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Sedang Dirawat | SIDOMAS</title></head><body style="font-family:system-ui,sans-serif;display:grid;min-height:100vh;place-items:center;margin:0;background:#fffbeb;color:#1e1b4b"><main style="max-width:34rem;padding:2rem;text-align:center"><h1>SIDOMAS sedang dirawat</h1><p>Kami sedang melakukan pemeliharaan agar data tetap aman. Silakan coba lagi beberapa saat lagi.</p></main></body></html>`);
  }
}
app.get('/', (req, res, next) => { if (maintenanceOn() && !adminBypassesMaint(getAdmin(req))) return sendMaintenancePage(req, res); return next(); });
app.get('/maintenance', (req, res) => sendMaintenancePage(req, res));
app.get('/maintenance.html', (req, res) => sendMaintenancePage(req, res));

// ---------- Static & error ----------
app.use('/api', (req, res) => res.status(404).json({ error: 'Endpoint tidak ditemukan' }));
const dist = path.join(__dirname, '../client/dist');
if (fs.existsSync(dist)) { app.use(express.static(dist)); app.get(/^(?!\/api).*/, (req, res) => res.sendFile(path.join(dist, 'index.html'))); }
app.use((err, req, res, next) => { console.error(err.message); res.status(500).json({ error: 'Terjadi kesalahan pada server' }); });

console.log(driveOn() ? 'Penyimpanan PDF dan logo: Google Drive (backup database harian ke Drive aktif)' : 'Penyimpanan PDF dan logo: lokal (folder data/). Isi GDRIVE_URL dan GDRIVE_SECRET di .env untuk memakai Google Drive.');
if (!smtpOn()) console.warn('PERINGATAN: SMTP belum diatur di .env, email reset password TIDAK akan terkirim (tautan hanya dicetak di sini).');
if (driveOn()) {
  // Jika gagal (mis. internet putus sesaat) dicoba lagi 5, 15, dan 45 menit kemudian, tidak menunggu 6 jam berikutnya.
  const jalankanBackup = () => retry(() => backupDb(), [5 * 60000, 15 * 60000, 45 * 60000])
    .then((r) => r.id && console.log('Backup database ke Google Drive berhasil.'))
    .catch((e) => console.error('Backup database gagal setelah beberapa kali percobaan:', e.message));
  setTimeout(jalankanBackup, 90 * 1000); // sekali setelah server hidup, lalu dicek tiap 6 jam (maksimal 1 backup per 20 jam)
  setInterval(jalankanBackup, 6 * 3600 * 1000);
  // Berkas resmi yang masih lokal (mis. upload Drive timeout saat approval) dicoba
  // dipindah ke Drive saat server hidup dan dicek ulang tiap 6 jam.
  setTimeout(() => sinkronkanBerkasLokal().catch((e) => console.error('[Drive] Sinkron awal gagal:', e.message)), 30 * 1000);
  setInterval(() => sinkronkanBerkasLokal().catch((e) => console.error('[Drive] Sinkron berkala gagal:', e.message)), 6 * 3600 * 1000);
}
hd.purge(); setInterval(() => hd.purge(), 3600 * 1000).unref(); // bersihkan catatan token dicabut dan batas WhatsApp yang sudah lewat
setTimeout(cekKedaluwarsa, 20 * 1000); // pengingat SKTO / legal standing yang hampir atau sudah kedaluwarsa
setInterval(cekKedaluwarsa, 6 * 3600 * 1000);
setTimeout(cekPengingatOrmas, 40 * 1000); // pengingat untuk dashboard ormas: dokumen, Legal Standing, laporan tahunan
setInterval(cekPengingatOrmas, 6 * 3600 * 1000);
setTimeout(cekTracking, 50 * 1000); // Batch 10: tutup revisi yang habis + pengingat 3 hari sebelum batas
setInterval(cekTracking, 60 * 60 * 1000);
app.listen(PORT, () => console.log(`SIDOMAS server berjalan di http://localhost:${PORT} [versi: v7 batch 4-16 legal-standing + kontak + dashboard-ormas + laporan-tahunan + katalog-publik + tracking-otp-email-wa + badge-laporan + keamanan-dokumen + catatan-admin + password-realtime]`));
