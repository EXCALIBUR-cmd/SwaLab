import Link from "next/link";

const cards = [
  { href: "/register", who: "Front desk", title: "Register an order", text: "Pick tests and delivery. One label per tube; the patient gets a tracking link at once." },
  { href: "/board", who: "Everyone", title: "Desk board", text: "Every open order, what needs a person first, and the full history of each one." },
  { href: "/station", who: "Collection & lab staff", title: "Scan station", text: "Scan tubes as they move. Works offline: scans wait on the device and sync later." },
  { href: "/review", who: "Technician / doctor / desk", title: "Review & release", text: "Verify, approve and send each result. Every sign-off is tied to the result version it saw." },
  { href: "/lab", who: "Technician / owner", title: "Lab status", text: "Analyser down, a batch run cancelled, a holiday: one switch moves every affected patient's time, once." },
  { href: "/poster", who: "Waiting room", title: "QR poster", text: "Patients scan it, enter their order number + last 4 phone digits." },
  { href: "/staff", who: "Owner", title: "Staff", text: "Switch an account off when someone leaves; it stops working on their next action." },
];

export default function Home() {
  return (
    <main className="mx-auto max-w-3xl px-4 py-10">
      <p className="text-sm font-semibold text-teal-700">SwaLab prototype</p>
      <h1 className="mt-1 text-3xl font-semibold">Parcel-style tracking for lab reports</h1>
      <p className="mt-3 text-slate-600">
        We can&apos;t make tests run faster. This makes the wait visible and honest: every test is scanned as it
        moves, the estimate is worked out from where it really is, and patients can check progress themselves.
      </p>
      <p className="mt-2 text-xs text-slate-500">
        All patients, phone numbers, staff PINs and test timings here are mocked. No messages are actually sent. Demo staff
        sign-ins are listed on the sign-in screen.
      </p>
      <div className="mt-8 grid gap-4 sm:grid-cols-2">
        {cards.map((c) => (
          <Link key={c.href} href={c.href} className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm hover:border-teal-400">
            <p className="text-xs font-medium uppercase tracking-wide text-slate-500">{c.who}</p>
            <h2 className="mt-1 text-lg font-semibold">{c.title}</h2>
            <p className="mt-1 text-sm text-slate-600">{c.text}</p>
          </Link>
        ))}
      </div>
    </main>
  );
}
