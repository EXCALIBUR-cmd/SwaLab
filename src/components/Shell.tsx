import Link from "next/link";

// Staff pages share a simple header. Patient pages (track, find) don't use it.
export function Shell({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="mx-auto w-full max-w-5xl px-4 py-6">
      <header className="no-print mb-6 flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link href="/" className="text-sm font-semibold text-teal-700">SwaLab</Link>
          <h1 className="text-2xl font-semibold">{title}</h1>
        </div>
        <nav className="flex flex-wrap gap-2 text-sm">
          {[
            ["/register", "Register"],
            ["/board", "Desk board"],
            ["/station", "Scan station"],
            ["/poster", "QR poster"],
          ].map(([href, label]) => (
            <Link key={href} href={href} className="rounded-full border border-slate-300 bg-white px-3 py-1 hover:bg-slate-100">
              {label}
            </Link>
          ))}
        </nav>
      </header>
      {children}
    </div>
  );
}
