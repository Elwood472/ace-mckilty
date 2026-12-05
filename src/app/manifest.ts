import type { MetadataRoute } from "next";

/** Basic web manifest — helps “Add to Home Screen” on phones. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Ace McKilty Gift Registry",
    short_name: "Ace McKilty",
    description:
      "Ace McKilty — Gift Registry wish lists shared by email invite.",
    start_url: "/",
    display: "standalone",
    background_color: "#ffffff",
    theme_color: "#000080",
    icons: [
      {
        src: "/icon",
        sizes: "32x32",
        type: "image/png",
      },
      {
        src: "/apple-icon",
        sizes: "180x180",
        type: "image/png",
      },
    ],
  };
}
