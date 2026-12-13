import { APP, CITIES, CITY_BOOT, DEFAULT_CITY } from "@/cities";
import { allThemesCss, themeOf } from "@/cities/theme";
import type { Metadata, Viewport } from "next";
import { Archivo, IBM_Plex_Mono, Public_Sans } from "next/font/google";
import "maplibre-gl/dist/maplibre-gl.css";
import "@/app/globals.css";

// Archivo's width axis gives the condensed, signage-like display face.
const archivo = Archivo({ variable: "--font-archivo", subsets: ["latin"], axes: ["wdth"] });
const publicSans = Public_Sans({ variable: "--font-public-sans", subsets: ["latin"] });
const plexMono = IBM_Plex_Mono({ variable: "--font-plex-mono", subsets: ["latin"], weight: ["400", "500"] });

// The browser bar takes the default city's colors; the page itself follows the chosen city.
const theme = themeOf(CITIES[DEFAULT_CITY]);

export const metadata: Metadata = {
  title: APP.name,
  description: "What's happening in your city right now, and where it's busy",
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
    // data-city is set by CITY_BOOT before React loads, so the server's markup won't match it.
    <html
      lang="en"
      suppressHydrationWarning
      className={`${archivo.variable} ${publicSans.variable} ${plexMono.variable} h-full antialiased`}
    >
      <head>
        {/* Every city's colors, and the chosen city picked before first paint so nothing flashes. */}
        <style>{allThemesCss()}</style>
        <script dangerouslySetInnerHTML={{ __html: CITY_BOOT }} />
      </head>
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}
