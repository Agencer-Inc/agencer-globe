import type { Metadata, Viewport } from "next";
import ErrorBoundary from '@/components/ErrorBoundary';
import { EARLY_LOOK } from '@/lib/look';
import "./globals.css";

/*
 * WHY THIS FILE IS NOW SHORT.
 *
 * It used to carry the full public-product surface of the project this one
 * descends from: a product name and wordmark, a marketing title and
 * description, fifty-odd SEO keywords, a canonical URL, OpenGraph and Twitter
 * cards, an author organisation and a JSON-LD WebApplication record. Every one
 * of those named someone else's product, pointed at someone else's domain and
 * credited someone else's organisation.
 *
 * Two separate reasons they are gone, and both matter:
 *
 *   THE BRAND IS NOT OURS. This page descends from Osiris (MIT). MIT asks that
 *   the copyright notice and licence text travel with the source, and they do —
 *   LICENSE is untouched and README says where the code came from. What MIT
 *   does NOT grant is the name, the mark or the domain, so none of them appear
 *   on a page we serve.
 *
 *   NOTHING HERE IS A LANDING PAGE. This surface is a helper the brain performs
 *   answers on, framed in another app. Social cards, a canonical URL and a
 *   structured-data record are all claims about a public page that would each
 *   be false here, and a search engine indexing an embedded control surface is
 *   a bug, not a win. Hence `robots: noindex` and no cards at all.
 *
 * A title still has to exist, because the browser shows something regardless
 * and the alternative is the URL. It is deliberately a plain noun.
 */

export const viewport: Viewport = {
  themeColor: "#06060C",
  width: "device-width",
  initialScale: 1,
  maximumScale: 5,
  colorScheme: "dark",
};

export const metadata: Metadata = {
  title: "Globe",
  description: "Interactive globe surface.",
  robots: { index: false, follow: false },
  icons: { icon: "/favicon.svg" },
  other: {
    "apple-mobile-web-app-capable": "yes",
    "apple-mobile-web-app-status-bar-style": "black-translucent",
    "mobile-web-app-capable": "yes",
    "msapplication-TileColor": "#06060C",
    "msapplication-config": "none",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    // EARLY_LOOK writes the look's ground on <html> before React wakes.
    <html lang="en" dir="ltr" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: EARLY_LOOK }} />
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
      </head>
      <body className="antialiased">
        <ErrorBoundary name="Globe">
          {children}
        </ErrorBoundary>
      </body>
    </html>
  );
}
