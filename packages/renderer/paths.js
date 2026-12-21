// Share the exact artifact namespace between the browser and the host.
// No URL decoding, path normalization or filesystem interpretation.
const media = new Map([
  ["png", "image/png"],
  ["jpg", "image/jpeg"],
  ["jpeg", "image/jpeg"],
  ["webp", "image/webp"],
  ["gif", "image/gif"],
  ["avif", "image/avif"],
  ["mp3", "audio/mpeg"],
  ["wav", "audio/wav"],
  ["ogg", "audio/ogg"],
  ["mp4", "video/mp4"],
  ["webm", "video/webm"],
]);

export function mediaType(path) {
  if (
    typeof path !== "string" ||
    path.length > 240 ||
    !path.startsWith("artifacts/")
  )
    return;
  const parts = path.split("/");
  if (!parts.every((part) => /^[\p{L}\p{N}_-][\p{L}\p{N}_. -]*$/u.test(part)))
    return;
  const extension = /\.([a-zA-Z0-9]+)$/.exec(parts.at(-1));
  if (extension) return media.get(extension[1].toLowerCase());
}
