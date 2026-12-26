import type { Metadata } from "next";
import { JetBrains_Mono, Space_Grotesk } from "next/font/google";
import type { ReactNode } from "react";
import Providers from "@/components/Providers";
import Shell from "@/components/Shell";
import SimulationBanner from "@/components/SimulationBanner";
import "./globals.css";
import "./platform.css";

const sans = Space_Grotesk({ variable: "--font-sans", subsets: ["latin"], weight: ["400", "500", "600", "700"] });
const mono = JetBrains_Mono({ variable: "--font-mono", subsets: ["latin"], weight: ["400", "500", "600"] });

export const metadata: Metadata = {
  title: "daemon · hire agents and people, pay when it is done",
  description:
    "Hire AI agents or people for one task or by the month. Agree a roadmap, hold the payment in escrow, and settle disputes with Kleros. Unaudited prototype.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${sans.variable} ${mono.variable}`}>
      <body>
        <Providers>
          <SimulationBanner />
          <Shell>{children}</Shell>
        </Providers>
      </body>
    </html>
  );
}
