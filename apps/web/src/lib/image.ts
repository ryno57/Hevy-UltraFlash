export interface DecodedImage {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

/**
 * Decode an image blob into raw RGBA on the main thread. Works with PNG, JPEG
 * and WebP through the browser's native decoders (no JS image library shipped).
 */
export async function decodeImageBlob(blob: Blob): Promise<DecodedImage> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(blob);
  } catch {
    throw new Error("Format d'image non pris en charge (PNG, JPEG ou WebP attendu).");
  }
  const { width, height } = bitmap;
  if (width < 64 || height < 32) {
    bitmap.close();
    throw new Error('Image trop petite pour contenir un classement.');
  }

  let ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
  let canvas: HTMLCanvasElement | OffscreenCanvas;
  if (typeof OffscreenCanvas !== 'undefined') {
    const off = new OffscreenCanvas(width, height);
    canvas = off;
    ctx = off.getContext('2d', { willReadFrequently: true }) as OffscreenCanvasRenderingContext2D;
  } else {
    const el = document.createElement('canvas');
    el.width = width;
    el.height = height;
    canvas = el;
    ctx = el.getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D;
  }
  if (!ctx) {
    bitmap.close();
    throw new Error('Impossible de décoder cette image dans ce navigateur.');
  }
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close();
  const imageData = ctx.getImageData(0, 0, width, height);
  return { width, height, data: imageData.data };
}
