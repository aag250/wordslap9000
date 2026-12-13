import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "wordslap",
    short_name: "wordslap",
    start_url: "/",
    display: "standalone",
    background_color: "#f4f1ea",
    theme_color: "#1f4e3d",
  };
}
