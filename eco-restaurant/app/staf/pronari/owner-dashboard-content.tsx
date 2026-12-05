import Link from "next/link";
import DeliveryControl from "./delivery-control";
import OwnerOrdersPanel from "./owner-orders-panel";
import OwnerOverviewStatistics from "./owner-overview-statistics";

export default function OwnerDashboardContent() {
  return (
    <main className="min-h-screen bg-[#11100e] text-[#f5efe4]">
      <div className="mx-auto max-w-7xl space-y-8 px-5 py-8 sm:px-8 sm:py-10 lg:px-12">
        <section
          aria-labelledby="welcome-heading"
          className="rounded-3xl border border-[#c6a15b]/25 bg-gradient-to-br from-[#201c15] via-[#191714] to-[#151310] p-6 sm:p-8"
        >
          <p className="text-xs font-semibold uppercase tracking-[0.3em] text-[#c6a15b]">
            Përmbledhje
          </p>
          <h1
            id="welcome-heading"
            className="mt-3 text-3xl font-light tracking-tight sm:text-4xl"
          >
            Mirë se vini, Pronari.
          </h1>
          <p className="mt-2 max-w-2xl text-sm leading-6 text-[#a9a39a]">
            Pasqyra e aktivitetit dhe operacioneve të restorantit.
          </p>
        </section>

        <DeliveryControl />

        <section aria-labelledby="statistics-heading">
          <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.3em] text-[#c6a15b]">
                Aktiviteti
              </p>
              <h2
                id="statistics-heading"
                className="mt-2 text-2xl font-light tracking-tight"
              >
                Statistikat kryesore
              </h2>
            </div>
            <Link
              href="/staf/pronari/statistikat"
              className="text-sm font-medium text-[#d8b976] transition hover:text-[#f5efe4]"
            >
              Të gjitha statistikat →
            </Link>
          </div>
          <OwnerOverviewStatistics />
        </section>

        <section aria-labelledby="recent-orders-heading">
          <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.3em] text-[#c6a15b]">
                Operacionet
              </p>
              <h2
                id="recent-orders-heading"
                className="mt-2 text-2xl font-light tracking-tight"
              >
                Porositë e fundit
              </h2>
            </div>
            <Link
              href="/staf/pronari/porosite"
              className="rounded-xl border border-[#c6a15b]/60 px-4 py-2.5 text-sm font-medium text-[#d8b976] transition hover:bg-[#c6a15b]/10"
            >
              Shiko të gjitha porositë
            </Link>
          </div>
          <OwnerOrdersPanel compact limit={5} />
        </section>
      </div>
    </main>
  );
}
