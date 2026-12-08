export function extensionFoto(mime: string, name = ""): "png" | "webp" | "heic" | "jpg" {
  const m = `${mime} ${name}`.toLowerCase();
  if (m.includes("png")) return "png";
  if (m.includes("webp")) return "webp";
  if (m.includes("heic") || m.includes("heif")) return "heic";
  return "jpg";
}

export function tipoFoto(mime: string, ext: string): string {
  if (ext === "png") return "image/png";
  if (ext === "webp") return "image/webp";
  if (ext === "heic") return "image/heic";
  if (mime.startsWith("image/")) return mime;
  return "image/jpeg";
}
