import { Suspense } from "react";
import { Tracker } from "./Tracker";

// The token is only known at request time, so the tracker streams in inside Suspense.
export default function TrackPage() {
  return (
    <Suspense fallback={<main className="mx-auto max-w-md p-6 text-center text-slate-500">Loading…</main>}>
      <Tracker />
    </Suspense>
  );
}
