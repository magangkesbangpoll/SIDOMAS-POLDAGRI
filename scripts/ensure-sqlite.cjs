// better-sqlite3 adalah native module. Jika versi Node berubah (mis. dari Node 24
// ke Node 22), file .node lama tidak bisa dipakai dan server gagal start dengan
// NODE_MODULE_VERSION. Script ini mendeteksi ketidakcocokan itu dan membangun ulang
// otomatis sebelum `npm run dev` / `npm start`.
const { spawnSync } = require('child_process');

function cek() {
  try {
    require('better-sqlite3');
    return true;
  } catch (e) {
    return e;
  }
}

const pertama = cek();
if (pertama === true) process.exit(0);

const pesan = String(pertama?.message || pertama || '');
if (!/NODE_MODULE_VERSION|ERR_DLOPEN_FAILED|compiled against a different Node\.js version/i.test(pesan)) {
  console.error(pertama);
  process.exit(1);
}

console.log(`[native] better-sqlite3 tidak cocok dengan Node ${process.version}. Membangun ulang...`);
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const hasil = spawnSync(npm, ['rebuild', 'better-sqlite3'], { stdio: 'inherit', shell: false });
if (hasil.error || hasil.status !== 0) {
  console.error('[native] Gagal membangun ulang better-sqlite3.');
  console.error('[native] Hentikan server yang masih berjalan, lalu jalankan: npm rebuild better-sqlite3');
  process.exit(hasil.status || 1);
}

const kedua = cek();
if (kedua !== true) {
  console.error(kedua);
  process.exit(1);
}
console.log('[native] better-sqlite3 siap dipakai.');
