/** The longest side of a photo after preparation, in pixels. */
export const MAX_EDGE = 1600;
/** The API's upload limit (`MAX_UPLOAD_BYTES`). */
export const MAX_BYTES = 8 * 1024 * 1024;
/** What the file picker offers; everything is re-encoded to JPEG. */
export const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

/**
 * Re-encodes the photo in the browser: at most 1600 px on the long edge, JPEG 0.86.
 * That keeps uploads small and drops EXIF data, including GPS location.
 * `createImageBitmap` applies the EXIF orientation by default, so a portrait
 * phone photo stays upright.
 */
export async function preparePhoto(file: Blob): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('encode'))), 'image/jpeg', 0.86),
  );
}
