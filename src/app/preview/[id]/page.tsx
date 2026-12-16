"use client";

import { Suspense } from "react";
import { useParams } from "next/navigation";
import { Shell } from "@/components/Shell";
import { Tracker } from "../../track/[token]/Tracker";

// Desk and owner: see exactly what the patient sees for an order, without the patient's link.
function Preview() {
  const { id } = useParams<{ id: string }>();
  return (
    <div className="rounded-xl border border-dashed bg-slate-50">
      <p className="px-4 pt-3 text-xs text-slate-500">Preview of the patient&apos;s page for {decodeURIComponent(id)}</p>
      <Tracker source={`/api/orders/${encodeURIComponent(id)}/patient`} />
    </div>
  );
}

export default function PreviewPage() {
  return (
    <Shell title="Patient view" capability="orders:patient_preview">
      {() => (
        <Suspense fallback={<p>Loading…</p>}>
          <Preview />
        </Suspense>
      )}
    </Shell>
  );
}
