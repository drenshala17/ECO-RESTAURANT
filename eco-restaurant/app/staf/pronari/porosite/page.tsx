import Link from "next/link";
import OwnerOrdersPanel from "../owner-orders-panel";

export default function OwnerOrdersPage() {
  return (
    <main className="min-h-screen bg-[#11100e] text-[#f5efe4]">
      <div className="mx-auto max-w-7xl space-y-6 px-5 py-8 sm:px-8 sm:py-10 lg:px-12">
        <Link
          href="/staf/pronari"
          className="inline-flex rounded-lg text-sm text-[#d8b976] transition hover:text-[#f5efe4]"
        >
          ← Kthehu te Dashboard
        </Link>
        <section>
          <p className="text-xs font-semibold uppercase tracking-[0.3em] text-[#c6a15b]">
            Operacionet
          </p>
          <h1 className="mt-2 text-3xl font-light tracking-tight">
            Porositë
          </h1>
          <p className="mt-2 text-sm text-[#a9a39a]">
            Filtroni porositë sipas statusit. Statusi i porosive nuk ndryshohet
            nga ky panel.
          </p>
        </section>
        <OwnerOrdersPanel />
      </div>
    </main>
  );
}
