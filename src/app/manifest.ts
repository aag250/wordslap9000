import type { MetadataRoute } from "next";

/** Web app manifest: lets phones install wordslap as an app (on Android, Chrome makes it a real app). */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "wordslap",
    short_name: "wordslap",
    description: "A word game for friends",
    start_url: "/",
    scope: "/",
    display: "standalone",
    orientation: "portrait",
    background_color: "#f4f1ea",
    theme_color: "#1f4e3d",
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
