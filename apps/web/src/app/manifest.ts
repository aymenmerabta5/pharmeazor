import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "pharmeazor",
    short_name: "pharmeazor",
    description: "Verified answers for your pharmacy",
    start_url: "/",
    display: "standalone",
    background_color: "#f6f4ee",
    theme_color: "#1c4537",
    icons: [
      { src: "/favicon.ico", sizes: "any", type: "image/x-icon" },
      { src: "/icon.png", sizes: "512x512", type: "image/png" },
    ],
  };
}
