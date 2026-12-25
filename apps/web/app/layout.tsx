import "./globals.css";
import type { Metadata, Viewport } from "next";
// MailNex — the owner's private, single-user outreach system.
// Brand: docs/brand/mailnex/README.md. Not a SaaS: no signup, no pricing.
export const metadata: Metadata = {
  title: { default: "MailNex — Dashboard", template: "MailNex — %s" },
  description: "Automated outreach. Meaningful connections. the owner's private client-acquisition system.",
  manifest: "/manifest.webmanifest",
  applicationName: "MailNex",
  icons: {
    icon: [
      { url: "/brand/favicon.svg", type: "image/svg+xml" },
      { url: "/brand/favicon-32.png", sizes: "32x32", type: "image/png" },
      { url: "/brand/favicon-16.png", sizes: "16x16", type: "image/png" },
      { url: "/brand/favicon.ico", sizes: "any" },
    ],
    apple: [{ url: "/brand/mailnex-app-icon-512.png", sizes: "512x512" }],
  },
};
export const viewport: Viewport = { width: "device-width", initialScale: 1,
  themeColor: [{ media: "(prefers-color-scheme: light)", color: "#F8FAFC" }, { media: "(prefers-color-scheme: dark)", color: "#111827" }] };
export default function Layout({ children }: { children: React.ReactNode }) {
  // Light is the default, always. Dark applies only if the owner chose it here
  // before — never from the OS, never on a first visit. Inline and tiny so
  // there is no flash of the wrong theme.
  return <html lang="en" suppressHydrationWarning><body>
    <script dangerouslySetInnerHTML={{ __html:
      "try{if(localStorage.getItem('mailnex-theme')==='dark')document.documentElement.dataset.theme='dark'}catch(e){}" }} />
    {children}
    {/* Offline shell only (public/sw.js): one static page + brand marks.
        API data and authenticated pages are never cached. */}
    <script dangerouslySetInnerHTML={{ __html:
      "if('serviceWorker' in navigator)addEventListener('load',function(){navigator.serviceWorker.register('/sw.js').catch(function(){})})" }} />
    </body></html>;
}
