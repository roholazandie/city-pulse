import { city } from "@/cities";
import { theme } from "@/cities/theme";
import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: `${city.name} Pulse`,
    short_name: "Pulse",
    description: `What's happening in ${city.name} right now, and where it's busy`,
    start_url: "/",
    display: "standalone",
    background_color: theme.brand,
    theme_color: theme.brand,
    icons: [
      { src: "/icons/192.png", sizes: "192x192", type: "image/png" },
      { src: "/icons/512.png", sizes: "512x512", type: "image/png" },
    ],
  };
}
