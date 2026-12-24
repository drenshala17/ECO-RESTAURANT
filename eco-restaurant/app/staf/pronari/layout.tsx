import type { ReactNode } from "react";
import { Suspense } from "react";
import Link from "next/link";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import {
  findAndRenewStaffSession,
  STAFF_SESSION_COOKIE_NAME,
} from "@/lib/client-session";
import StaffLogoutButton from "../kuzhinier/logout-button";

const ownerLinks = [
  { href: "/staf/pronari", label: "Dashboard" },
  { href: "/staf/pronari/porosite", label: "Porositë" },
  { href: "/staf/pronari/menuja", label: "Menuja" },
  { href: "/staf/pronari/statistikat", label: "Statistikat" },
  { href: "/staf/pronari/inventari", label: "Inventari" },
] as const;

export default async function OwnerLayout({
  children,
}: Readonly<{ children: ReactNode }>) {
  return (
    <Suspense
      fallback={
        <main
          className="min-h-screen bg-[#11100e] px-5 py-10 text-[#a9a39a]"
          role="status"
        >
          <div className="mx-auto max-w-7xl">
            <p className="text-xs font-semibold uppercase tracking-[0.3em] text-[#c6a15b]">
              ECO-RESTAURANT
            </p>
            <p className="mt-4 text-sm">
              Po verifikohet sesioni i pronarit...
            </p>
          </div>
        </main>
      }
    >
      <OwnerLayoutContent>{children}</OwnerLayoutContent>
    </Suspense>
  );
}

async function OwnerLayoutContent({
  children,
}: Readonly<{ children: ReactNode }>) {
  const token = (await cookies()).get(STAFF_SESSION_COOKIE_NAME)?.value;
  const staff = token ? await findAndRenewStaffSession(token) : null;

  if (!staff || staff.role !== "owner") {
    redirect("/staf/kyc");
  }

  return (
    <div className="min-h-screen bg-[#11100e] text-[#f5efe4]">
      <header className="border-b border-[#c6a15b]/20 bg-[#11100e]/95">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-5 py-4 sm:px-8 lg:px-12">
          <div className="flex items-center gap-4">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.3em] text-[#c6a15b]">
                ECO-RESTAURANT
              </p>
              <p className="mt-1 text-sm text-[#d8d0c3]">
                Paneli i Pronarit · {staff.display_name}
              </p>
            </div>
          </div>
          <StaffLogoutButton />
          <nav
            aria-label="Navigimi i pronarit"
            className="grid w-full grid-cols-2 gap-2 sm:grid-cols-5"
          >
            {ownerLinks.map((link) => (
              <Link
                key={link.href}
                href={link.href}
                className="rounded-xl border border-[#4b4439] px-3 py-2.5 text-center text-sm text-[#d8d0c3] transition hover:border-[#c6a15b]/60 hover:text-[#f5efe4]"
              >
                {link.label}
              </Link>
            ))}
          </nav>
        </div>
      </header>
      {children}
    </div>
  );
}
