// Only an owner-selected still image can cross the Home model boundary.
// Keep file names, paths and arbitrary message fields out of SDK input.
const maxImageBytes = 2 * 1024 * 1024;
export const maxEncodedImage = 4 * Math.ceil(maxImageBytes / 3);

export function readHomeImage(images) {
  const invalid = () => {
    throw Error("Attach one PNG, JPEG or WebP image up to 2 MiB.");
  };
  if (!Array.isArray(images) || images.length !== 1 || !images[0]) invalid();
  const { type, mimeType, data } = images[0];
  if (
    type !== "image" ||
    typeof data !== "string" ||
    data.length > maxEncodedImage ||
    Object.keys(images[0]).length !== 3
  )
    invalid();
  const bytes = Buffer.from(data, "base64");
  if (bytes.length > maxImageBytes || bytes.toString("base64") !== data)
    invalid();
  const signature = bytes.subarray(0, 12).toString("hex");
  if (
    (mimeType === "image/png" && signature === "89504e470d0a1a0a0000000d") ||
    (mimeType === "image/jpeg" &&
      signature.startsWith("ffd8ff") &&
      bytes.length >= 12) ||
    (mimeType === "image/webp" &&
      signature.startsWith("52494646") &&
      signature.endsWith("57454250"))
  )
    return { type, mimeType, data };
  invalid();
}
