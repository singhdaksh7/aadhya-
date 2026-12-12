import path from "node:path";
import sharp from "sharp";
import { uploadRootDir } from "./storage.js";

// The same local files served by the upload route. Never fetch a CMS URL over the network.
export async function artworkDimensions(url) {
  const match = typeof url === "string" && url.match(/^\/uploads\/products\/([\w-]+\.(?:jpe?g|png|webp|avif|gif))(?:\?[^#]*)?$/i);
  if (!match) return undefined;
  try {
    const { width, height, orientation } = await sharp(path.join(uploadRootDir, match[1])).metadata();
    if (width && height) return orientation >= 5 && orientation <= 8 ? { width: height, height: width } : { width, height };
  } catch {
    // External, removed, or unreadable media can still use the browser's natural dimensions.
  }
  return undefined;
}
