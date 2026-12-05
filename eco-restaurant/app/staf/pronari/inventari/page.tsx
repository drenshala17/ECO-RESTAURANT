import Link from "next/link";

export default function OwnerInventoryPage() {
  return (
    <main className="min-h-screen bg-[#11100e] text-[#f5efe4]">
      <div className="mx-auto max-w-4xl space-y-6 px-5 py-8 sm:px-8 sm:py-10 lg:px-12">
        <Link
          href="/staf/pronari"
          className="inline-flex rounded-lg text-sm text-[#d8b976] transition hover:text-[#f5efe4]"
        >
          ← Kthehu te Dashboard
        </Link>
        <section className="rounded-3xl border border-[#c6a15b]/25 bg-[#1a1815] p-6 sm:p-8">
          <p className="text-xs font-semibold uppercase tracking-[0.3em] text-[#c6a15b]">
            Menaxhimi i restorantit
          </p>
          <h1 className="mt-3 text-3xl font-light tracking-tight">
            Inventari
          </h1>
          <p className="mt-4 text-sm leading-6 text-[#a9a39a]">
            Menaxhimi i inventarit është në zhvillim dhe do të jetë i
            disponueshëm në një përditësim të ardhshëm.
          </p>
        </section>
      </div>
    </main>
  );
}
