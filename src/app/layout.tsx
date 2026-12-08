import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: { default: "PMC CRM", template: "%s · PMC CRM" },
  description: "Call management, lead intelligence and business tracking",
  robots: { index: false, follow: false },
};

/** Applies the saved Light/Dark/System choice (see ThemeToggle) and a hidden sidebar (see SidebarToggle) before the first paint. */
const THEME_SCRIPT = `try{var t=localStorage.getItem("pmc-theme");var d=t==="dark"||(t==="system"&&matchMedia("(prefers-color-scheme: dark)").matches);document.documentElement.classList.toggle("dark",d);document.documentElement.style.colorScheme=d?"dark":"light"}catch(e){}try{if(localStorage.getItem("pmc-sidebar")==="collapsed")document.documentElement.dataset.sidebar="collapsed"}catch(e){}`;

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    // The script below sets the `dark` class and data-sidebar before React hydrates, so <html> may differ from the server render.
    <html lang="en" className={`${geistSans.variable} ${geistMono.variable} h-full`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body className="min-h-full font-sans">{children}</body>
    </html>
  );
}
