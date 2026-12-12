import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Boston Pulse",
    short_name: "Pulse",
    description: "What's happening in Boston right now, and where it's busy",
    start_url: "/",
    display: "standalone",
    background_color: "#0f1b2a",
    theme_color: "#0f1b2a",
    icons: [
      { src: "/icons/192.png", sizes: "192x192", type: "image/png" },
      { src: "/icons/512.png", sizes: "512x512", type: "image/png" },
    ],
  };
}
