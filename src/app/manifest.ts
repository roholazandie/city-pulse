import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Boston Pulse",
    short_name: "Pulse",
    description: "Where Boston is unusually busy right now",
    start_url: "/",
    display: "standalone",
    background_color: "#12151c",
    theme_color: "#12151c",
    icons: [
      { src: "/icons/192.png", sizes: "192x192", type: "image/png" },
      { src: "/icons/512.png", sizes: "512x512", type: "image/png" },
    ],
  };
}
