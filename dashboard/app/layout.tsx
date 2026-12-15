import type { Metadata } from "next";
import { Urbanist } from "next/font/google";
import "./globals.css";

const urbanist = Urbanist({
  variable: "--font-urbanist",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "Dashboard — Pizzería",
  description: "Consola administrativa de la pizzería",
};

// Tema único, solo oscuro: no hay toggle de claro/oscuro en este proyecto.
export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="es" className={`${urbanist.variable} h-full dark`}>
      <body className="min-h-full antialiased">{children}</body>
    </html>
  );
}
