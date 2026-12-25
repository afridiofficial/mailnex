import type { Metadata } from "next";
// A proposal is a private document: no index, no archive, no referrer.
export const metadata: Metadata = { title: "Proposal — MailNex Owner",
  robots: { index: false, follow: false, noarchive: true, nocache: true } };
export default function L({ children }: { children: React.ReactNode }) { return children; }
