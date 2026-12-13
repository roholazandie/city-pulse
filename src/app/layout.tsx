import { city } from "@/cities";
import { theme, themeCss } from "@/cities/theme";
import type { Metadata, Viewport } from "next";
import { Archivo, IBM_Plex_Mono, Public_Sans } from "next/font/google";
import "maplibre-gl/dist/maplibre-gl.css";
import "@/app/globals.css";

// Archivo's width axis gives the condensed, signage-like display face.
const archivo = Archivo({ variable: "--font-archivo", subsets: ["latin"], axes: ["wdth"] });
const publicSans = Public_Sans({ variable: "--font-public-sans", subsets: ["latin"] });
const plexMono = IBM_Plex_Mono({ variable: "--font-plex-mono", subsets: ["latin"], weight: ["400", "500"] });

export const metadata: Metadata = {
  title: `${city.name} Pulse`,
  description: `What's happening in ${city.name} right now, and where it's busy`,
  appleWebApp: { capable: true, title: "Pulse", statusBarStyle: "black-translucent" },
  icons: { icon: "/icons/192.png", apple: "/icons/180.png" },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: theme.light.background },
    { media: "(prefers-color-scheme: dark)", color: theme.dark.background },
  ],
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${archivo.variable} ${publicSans.variable} ${plexMono.variable} h-full antialiased`}>
      <head>
        {/* The city's colors, before first paint so there's no flash of the wrong palette. */}
        <style>{themeCss()}</style>
      </head>
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}
