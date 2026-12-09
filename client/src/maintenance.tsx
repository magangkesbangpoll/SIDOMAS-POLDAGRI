import React, { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { useFetch } from './ui';

// Gerbang mode perawatan.
// Saat aktif, halaman maintenance asli (maintenance_web.html yang disajikan server)
// ditampilkan sebagai lapisan penuh di atas halaman yang sedang dibuka. Halaman asli
// TETAP ter-mount sehingga isian/unggahan yang sedang dikerjakan (mis. form ormas)
// tidak hilang, dan begitu mode perawatan dimatikan lapisan ini hilang tanpa perlu
// pindah halaman — pengguna lanjut tepat di tempat semula.
export function MaintenanceGate({ children }: { children: React.ReactNode }) {
  const loc = useLocation();
  const { data, reload } = useFetch<any>('/public/meta');
  // Panel admin (termasuk login) tidak tertutup agar mode perawatan bisa dimatikan.
  const adminArea = loc.pathname === '/admin' || loc.pathname.startsWith('/admin/');
  const active = !adminArea && !!data?.maintenance?.active && !data?.maintenance_bypass;

  // Cadangan: pastikan status perawatan tetap segar walau sinyal realtime terlewat,
  // supaya lapisan hilang sendiri setelah maintenance selesai.
  useEffect(() => {
    const t = setInterval(() => reload(), 10000);
    return () => clearInterval(t);
  }, [reload]);

  useEffect(() => {
    if (!active) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = prev; };
  }, [active]);

  return (
    <>
      {children}
      {active && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Situs sedang dalam mode perawatan"
          style={{ position: 'fixed', inset: 0, zIndex: 2147483000, background: '#fff' }}
        >
          <iframe
            title="Situs sedang dalam perawatan"
            src="/maintenance.html?embed=1"
            style={{ width: '100%', height: '100%', border: 0, display: 'block' }}
          />
        </div>
      )}
    </>
  );
}
