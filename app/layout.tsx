import type { Metadata } from "next";
import "./globals.css";
import "./hm.css";
import "./setup/setup.css";
import { Providers } from "./providers";

export const metadata: Metadata = {
  title: "HireMind AI",
  description: "Evidence-led candidate screening and adaptive interviews."
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body><Providers>{children}</Providers></body>
    </html>
  );
}
