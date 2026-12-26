"use client";

import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import Footer from "@/components/Footer";
import Header from "@/components/Header";

/** Puts the portal's header and footer around every page except the landing page, which has its own. */
export default function Shell({ children }: { children: ReactNode }) {
  if (usePathname() === "/") return children;
  return (
    <>
      <Header />
      <main className="main">{children}</main>
      <Footer />
    </>
  );
}
