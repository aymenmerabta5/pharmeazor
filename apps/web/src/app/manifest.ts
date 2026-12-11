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
    icons: [{ src: "/icon.svg", sizes: "any", type: "image/svg+xml" }],
  };
}
