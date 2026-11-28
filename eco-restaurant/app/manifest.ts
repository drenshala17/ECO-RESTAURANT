import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "ECO-RESTAURANT",
    short_name: "ECO",
    description: "Porositni dhe ndiqni porositë tuaja në ECO-RESTAURANT.",
    start_url: "/",
    display: "standalone",
    background_color: "#11100e",
    theme_color: "#11100e",
    icons: [
      {
        src: "/icon.svg",
        sizes: "any",
        type: "image/svg+xml",
      },
    ],
  };
}
