// Pembaruan realtime: server mengirim sinyal "tick" lewat SSE setiap ada perubahan data.
// Semua halaman yang memakai useFetch/onLive ikut menyegarkan data tanpa refresh browser.
type Fn = () => void;
const subs = new Set<Fn>();
let es: EventSource | null = null;
let timer: any = null;
let fallback: any = null;
let opened = false;
let visibilityBound = false;
let nextFallback = 0;

const emit = () => { subs.forEach((f) => f()); };
const fire = (delay = 80) => {
  clearTimeout(timer);
  timer = setTimeout(emit, delay);
};

function stop() {
  clearTimeout(timer);
  clearInterval(fallback);
  fallback = null;
  if (es) { es.close(); es = null; }
}

// Saat dev lewat Vite (:5173), SSE diarahkan langsung ke API (:3001) supaya tidak
// menyita socket HTTP/1.1 milik halaman (browser membatasi ~6 koneksi per host).
// di produksi tetap memakai origin yang sama (/api/live).
const liveUrl = () => {
  const dev = /^(localhost|127\.0\.0\.1)$/.test(location.hostname) && location.port === '5173';
  return (dev ? 'http://127.0.0.1:3001' : '') + '/api/live';
};

function start() {
  if (!subs.size || es || typeof EventSource === 'undefined') return;
  es = new EventSource(liveUrl());
  es.addEventListener('tick', () => fire(80));
  es.onopen = () => { nextFallback = 0; if (opened) fire(0); opened = true; }; // sambung ulang: segarkan data
  es.onerror = () => { /* EventSource sudah retry otomatis; jangan menambah badai request. */ };
  // Fallback hanya bila SSE benar-benar tidak bisa dibuka, dan paling sering 1 menit sekali.
  fallback = setInterval(() => {
    if (!es || es.readyState === EventSource.OPEN) { nextFallback = 0; return; }
    if (Date.now() < nextFallback) return;
    nextFallback = Date.now() + 60000;
    fire(0);
  }, 10000);
  if (!visibilityBound) {
    document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && fire(0));
    visibilityBound = true;
  }
}

export function onLive(fn: Fn) {
  subs.add(fn);
  start();
  return () => {
    subs.delete(fn);
    if (!subs.size) stop();
  };
}

// Pembaruan dari aksi lokal supaya badge/langsung segar tanpa menunggu sinyal server.
export function refreshLive() { fire(0); }

// HMR Vite bisa mengganti modul tanpa unmount; tutup SSE lama agar tidak menumpuk.
if ((import.meta as any).hot) (import.meta as any).hot.dispose(stop);
