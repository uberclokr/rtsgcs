import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "RTSGCS",
  description: "RTS-style multi-UAV ground control station",
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body className="antialiased">{children}</body>
    </html>
  );
}
