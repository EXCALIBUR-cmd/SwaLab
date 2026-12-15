"use client";

import { useEffect, useState } from "react";
import QRCode from "qrcode";
import { Shell } from "@/components/Shell";

// Printable poster for the waiting room. The QR opens /find on this same site.
function Poster() {
  const [qr, setQr] = useState<{ src: string; url: string } | null>(null);

  useEffect(() => {
    const url = `${window.location.origin}/find`;
    QRCode.toDataURL(url, { width: 480, margin: 1 }).then((src) => setQr({ src, url }));
  }, []);

  return (
    <>
      <div className="mx-auto max-w-md rounded-2xl border-4 border-teal-700 bg-white p-8 text-center">
        <p className="text-sm font-semibold uppercase tracking-wide text-teal-700">SwaLab</p>
        <h2 className="mt-2 text-3xl font-bold">Where is my report?</h2>
        <p className="mt-2 text-slate-600">Scan with your phone camera. Enter the order number from your message and the last 4 digits of your mobile number.</p>
        {qr && (
          // eslint-disable-next-line @next/next/no-img-element -- a generated data: URL, nothing to optimise
          <img src={qr.src} alt="QR code to check report status" className="mx-auto mt-6 w-64" />
        )}
        <p className="mt-4 break-all text-xs text-slate-400">{qr?.url}</p>
      </div>
      <div className="no-print mt-4 text-center">
        <button onClick={() => window.print()} className="rounded-lg bg-teal-700 px-4 py-2 text-white">Print poster</button>
      </div>
    </>
  );
}

export default function PosterPage() {
  return <Shell title="QR poster">{() => <Poster />}</Shell>;
}
