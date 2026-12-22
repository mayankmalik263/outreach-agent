import type { Metadata } from "next";
import { Inter_Tight } from "next/font/google";
import "./globals.css";

// Dune Desk uses one family: light weights for big numbers, 400–600 for text.
const interTight = Inter_Tight({
  variable: "--font-inter-tight",
  subsets: ["latin"],
  weight: ["300", "400", "500", "600"],
});

export const metadata: Metadata = {
  title: "Outreach Agent",
  description: "Find founders, write personal emails with Claude, approve, and send from Gmail.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${interTight.variable} h-full antialiased`}>
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}
