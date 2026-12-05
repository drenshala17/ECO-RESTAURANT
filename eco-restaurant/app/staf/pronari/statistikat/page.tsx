import Link from "next/link";
import OwnerOverviewStatistics from "../owner-overview-statistics";

export default function OwnerStatisticsPage() {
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
            Aktiviteti
          </p>
          <h1 className="mt-2 text-3xl font-light tracking-tight">
            Statistikat e restorantit
          </h1>
          <p className="mt-2 text-sm text-[#a9a39a]">
            Përmbledhje e bazuar në porositë e ruajtura në databazë.
          </p>
        </section>
        <OwnerOverviewStatistics detailed />
      </div>
    </main>
  );
}
