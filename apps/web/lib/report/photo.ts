/**
 * Redraws a photo smaller, as JPEG. A phone photo drops from about 5 MB to under 1 MB, which matters on a slow
 * connection, and the hidden details the camera stored in it (place, time, phone model) are left behind.
 */
export async function shrinkPhoto(file: Blob, longestSide: number): Promise<Blob> {
  const image = await createImageBitmap(file, { imageOrientation: 'from-image' });
  try {
    if (Math.min(image.width, image.height) < 64) throw new Error('PHOTO_TOO_SMALL');
    const scale = Math.min(1, longestSide / Math.max(image.width, image.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(image.width * scale);
    canvas.height = Math.round(image.height * scale);
    const context = canvas.getContext('2d');
    if (!context) throw new Error('PHOTO_NOT_READABLE');
    context.fillStyle = 'white';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return await new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('PHOTO_NOT_READABLE'))), 'image/jpeg', 0.82));
  } finally { image.close(); }
}
/** Same limit as the picture the API keeps. */
export const REPORT_PHOTO_SIDE = 2048;
/** Enough for advice, and light enough not to slow the person down. */
export const ADVICE_PHOTO_SIDE = 1024;
