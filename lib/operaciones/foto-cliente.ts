// Achica la foto en el celular antes de mandarla. Una foto de iPhone
// pesa varios MB; varias juntas tiran la página y el servidor las rechaza.

const LADO = 1600;
const CALIDAD = 0.72;

function esJpegChico(file: File): boolean {
  return file.size > 0 && file.size < 450_000 && /jpe?g/i.test(`${file.type} ${file.name}`);
}

async function bitmapChico(file: File): Promise<ImageBitmap> {
  try {
    return await createImageBitmap(file, { resizeWidth: LADO, resizeQuality: "medium" });
  } catch {
    return await createImageBitmap(file);
  }
}

/** Devuelve un JPEG liviano. Si el celular no puede leerla, lo dice. */
export async function fotoParaSubir(file: File): Promise<File> {
  if (esJpegChico(file)) return file;
  let bitmap: ImageBitmap;
  try {
    bitmap = await bitmapChico(file);
  } catch {
    if (file.size < 1_200_000) return file;
    throw new Error("El celular no pudo leer esa foto. Tomala de nuevo.");
  }
  const largo = Math.max(bitmap.width, bitmap.height);
  const escala = largo > LADO ? LADO / largo : 1;
  const w = Math.max(1, Math.round(bitmap.width * escala));
  const h = Math.max(1, Math.round(bitmap.height * escala));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    bitmap.close();
    throw new Error("El celular no pudo preparar la foto.");
  }
  ctx.drawImage(bitmap, 0, 0, w, h);
  bitmap.close();
  const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, "image/jpeg", CALIDAD));
  canvas.width = 0;
  canvas.height = 0;
  if (!blob) throw new Error("El celular no pudo preparar la foto.");
  const base = (file.name || "foto").replace(/\.[^.]+$/, "") || "foto";
  return new File([blob], `${base}.jpg`, { type: "image/jpeg" });
}

/** Una por una, para no llenar la memoria del celular. */
export async function achicarFotos(fd: FormData, nombres: string[]): Promise<void> {
  for (const nombre of nombres) {
    const files = fd.getAll(nombre).filter((x): x is File => x instanceof File && x.size > 0);
    if (files.length === 0) continue;
    fd.delete(nombre);
    for (const file of files) {
      const lista = await fotoParaSubir(file);
      fd.append(nombre, lista);
    }
  }
}

export function mensajeFotoCliente(e: unknown): string {
  const m = e instanceof Error ? e.message : "";
  if (!m || /failed to fetch|network|payload|too large|body exceeded|unexpected|413/i.test(m)) {
    return "El celular no pudo enviar las fotos. Volvé a tomarlas y guardá de nuevo.";
  }
  return m;
}
