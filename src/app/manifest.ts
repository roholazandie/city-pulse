import { APP } from "@/cities";
import { DEFAULT_THEME } from "@/cities/theme";
import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: APP.name,
    short_name: "Pulse",
    description: "What's happening in your city right now, and where it's busy",
    start_url: "/",
    display: "standalone",
    background_color: DEFAULT_THEME.brand,
    theme_color: DEFAULT_THEME.brand,
    icons: [
      { src: "/icons/192.png", sizes: "192x192", type: "image/png" },
      { src: "/icons/512.png", sizes: "512x512", type: "image/png" },
    ],
  };
}
