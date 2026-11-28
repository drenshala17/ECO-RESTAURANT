import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import {
  findAndRenewStaffSession,
  STAFF_SESSION_COOKIE_NAME,
} from "@/lib/client-session";
import StaffLogoutButton from "./logout-button";
import ChefOrdersPanel from "./orders-panel";

const inventoryAlerts = ["Përbërës që mungojnë", "Nivel i ulët"] as const;

export default async function ChefDashboardContent() {
  await connection();

  const token = (await cookies()).get(STAFF_SESSION_COOKIE_NAME)?.value;
  const staff = token ? await findAndRenewStaffSession(token) : null;

  if (!staff || staff.role !== "chef") {
    redirect("/staf/kyc");
  }

  return (
    <main className="min-h-screen bg-[#11100e] text-[#f5efe4]">
      <header className="border-b border-[#c6a15b]/20 bg-[#11100e]/95">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-5 py-5 sm:px-8 lg:px-12">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.3em] text-[#c6a15b]">
              ECO-RESTAURANT
            </p>
            <h1 className="mt-2 text-2xl font-light tracking-tight sm:text-3xl">
              Paneli i Kuzhinierit
            </h1>
          </div>
          <div className="flex items-center gap-4">
            <p className="hidden text-sm text-[#d8d0c3] sm:block">
              {staff.display_name}
            </p>
            <StaffLogoutButton />
          </div>
        </div>
      </header>

      <div className="mx-auto max-w-7xl space-y-10 px-5 py-10 sm:px-8 sm:py-14 lg:px-12">
        <section aria-labelledby="orders-heading">
          <div className="mb-5">
            <p className="text-xs font-semibold uppercase tracking-[0.3em] text-[#c6a15b]">
              Shërbimi
            </p>
            <h2
              id="orders-heading"
              className="mt-2 text-2xl font-light tracking-tight sm:text-3xl"
            >
              Porositë
            </h2>
          </div>

          <ChefOrdersPanel />
        </section>

        <section aria-labelledby="inventory-heading">
          <div className="mb-5">
            <p className="text-xs font-semibold uppercase tracking-[0.3em] text-[#c6a15b]">
              Përbërësit
            </p>
            <h2
              id="inventory-heading"
              className="mt-2 text-2xl font-light tracking-tight sm:text-3xl"
            >
              Inventari
            </h2>
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            {inventoryAlerts.map((alert) => (
              <article
                key={alert}
                className="rounded-2xl border border-[#4b4439] bg-[#1a1815] p-5 sm:p-6"
              >
                <h3 className="text-lg font-medium text-[#f5efe4]">{alert}</h3>
                <p className="mt-4 rounded-xl border border-dashed border-[#5d5549] px-4 py-6 text-sm leading-6 text-[#a9a39a]">
                  Të dhënat e inventarit nuk janë lidhur ende me këtë panel.
                </p>
              </article>
            ))}
          </div>
        </section>
      </div>
    </main>
  );
}
