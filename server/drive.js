// Klien penyimpanan Google Drive (lewat jembatan Google Apps Script, lihat docs/google-apps-script.gs)
import fs from 'fs';

export const driveOn = () => !!(process.env.GDRIVE_URL && process.env.GDRIVE_SECRET);
// Apps Script memakai LockService.waitLock(30000) saat membuat/mencari folder ormas. Bila beberapa
// berkas diunggah bersamaan, antrean lock bisa melewati 15 detik. Default dinaikkan dan semua
// panggilan diserial supaya antrean tidak salah didiagnosa sebagai gangguan jaringan.
const timeoutMs = (opts = {}) => Math.min(180000, Math.max(3000, +(opts.timeoutMs || process.env.GDRIVE_TIMEOUT_MS) || 60000));
const retries = (opts = {}) => Math.min(3, Math.max(0, +(opts.retries ?? process.env.GDRIVE_RETRIES ?? 2)));

let antrean = Promise.resolve();
const jeda = (ms) => new Promise((r) => setTimeout(r, ms));
const transien = (s) => /timeout|timed out|abort|network|fetch failed|socket|econn|etimedout|gateway|502|503|504|lock|busy|try again|rate limit|quota/i.test(String(s || ''));

// Serialkan SEMUA panggilan ke Apps Script. Timeout dihitung saat request benar-benar dikirim,
// bukan saat fungsi dipanggil, supaya berkas yang mengantre tidak dianggap gagal.
const call = (payload, opts = {}) => {
  const jalan = antrean.then(() => rawCall(payload, 0, opts), () => rawCall(payload, 0, opts));
  antrean = jalan.then(() => undefined, () => undefined);
  return jalan;
};

async function rawCall(payload, attempt = 0, opts = {}) {
  const batas = timeoutMs(opts);
  let adaRespons = false;
  let pesan = '';
  let r;
  try {
    r = await fetch(process.env.GDRIVE_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ secret: process.env.GDRIVE_SECRET, ...payload }),
      redirect: 'follow',
      signal: AbortSignal.timeout(batas),
    });
    adaRespons = true;
    const text = await r.text();
    let j;
    try { j = JSON.parse(text); }
    catch { throw new Error('respons Google Drive tidak valid. Periksa GDRIVE_URL dan pengaturan deployment Apps Script (akses harus "Anyone")'); }
    if (!j.ok) throw new Error(`[${payload.action || 'drive'}] ${j.error || 'ditolak oleh Google Drive'}`);

    // Balikan wajib sesuai aksi. Tanpa ini, response bentuk lain bisa menghasilkan gd:undefined.
    if (payload.action === 'upload' && !j.id) throw new Error('[upload] Google Drive tidak mengembalikan id berkas');
    if (payload.action === 'ensure_folder' && !(j.folder || j.pdf)) throw new Error('[ensure_folder] Google Drive tidak mengembalikan id folder');
    if (payload.action === 'download' && typeof j.data !== 'string') throw new Error('[download] Google Drive tidak mengembalikan isi berkas');
    return j;
  } catch (e) {
    pesan = e.message || String(e);
    // Upload yang sudah sampai ke server TIDAK diulang agar tidak membuat berkas ganda.
    // Aksi idempoten dan kegagalan sebelum respons dikirim boleh diulang terbatas.
    const bolehUlang = payload.action !== 'upload' || !adaRespons;
    if (attempt < retries(opts) && bolehUlang && transien(pesan)) {
      await jeda(300 * (attempt + 1));
      return rawCall(payload, attempt + 1, opts);
    }
    if (/^\[/.test(pesan)) throw e; // error aplikasi dari Apps Script, bukan gangguan koneksi
    throw new Error(`tidak bisa menghubungi Google Drive dalam ${batas} ms (${pesan})`);
  }
}

// opts.kind: 'pdf' (bawaan) | 'logo' | 'backup'; opts.mime: tipe file
// opts.kode + opts.nama: dipakai Apps Script untuk memilih folder ormas yang benar.
// opts.parent: kompatibilitas untuk script lama; tidak dipakai jika kode dikirim.
export async function driveUpload(filePath, name, opts = {}) {
  return (await call({ action: 'upload', name, kind: opts.kind || 'pdf', mime: opts.mime || 'application/pdf', kode: opts.kode || undefined, nama: opts.nama || undefined, parent: opts.parent || undefined, clientKey: opts.clientKey || undefined, data: fs.readFileSync(filePath).toString('base64') }, { timeoutMs: opts.timeoutMs, retries: opts.retries })).id;
}
// Pastikan SATU folder ormas ada SEBELUM berkas diunggah, lalu pakai id-nya sebagai tujuan upload PDF dan logo.
export async function driveEnsureFolder(kode, nama, opts = {}) {
  return call({ action: 'ensure_folder', kode, nama }, { timeoutMs: opts.timeoutMs, retries: opts.retries });
}
export async function driveDownload(id) {
  return Buffer.from((await call({ action: 'download', id })).data, 'base64');
}
export async function driveDelete(id) {
  try { await call({ action: 'delete', id }); } catch (e) { console.error('Gagal menghapus file di Google Drive:', e.message); }
}

// Merapikan berkas lama ke folder ormas: "Ormas-001 - Nama Ormas". Untuk unggahan baru, pakai driveEnsureFolder + driveUpload({ parent }).
export async function driveOrganize(kode, nama, ids) {
  return call({ action: 'organize', kode, nama, ids });
}
export async function driveDeleteFolder(kode) {
  try { await call({ action: 'delete_folder', kode }); } catch (e) { console.error('Gagal menghapus folder ormas di Google Drive:', e.message); }
}
// Buang file lepas di folder induk yang tidak lagi tercatat di database (sisa uji/upload gagal).
export async function driveCleanRoot(ids) {
  return call({ action: 'bersihkan_induk', ids });
}
// Lihat isi Drive: file lepas di induk + tiap folder ormas dan jumlah isinya.
export async function driveLaporan() {
  return call({ action: 'laporan_drive' });
}
// Buang folder ormas yang kodenya tidak ada di database (termasuk folder uji TES-SIDOMAS).
export async function driveCleanFoldersYatim(kodes) {
  return call({ action: 'hapus_folder_yatim', kodes });
}
