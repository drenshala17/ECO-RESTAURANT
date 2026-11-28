import { Suspense } from "react";
import ChefDashboardContent from "./chef-dashboard-content";

export default function ChefDashboardPage() {
  return (
    <Suspense
      fallback={
        <main className="min-h-screen bg-[#11100e] px-5 py-10 text-[#a9a39a]">
          Duke ngarkuar panelin...
        </main>
      }
    >
      <ChefDashboardContent />
    </Suspense>
  );
}
