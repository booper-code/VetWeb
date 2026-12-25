export const MAX_CLINIC_LOGO_DATA_URL_LENGTH = 150_000;
export const MAX_CLINIC_LOGO_UPLOAD_BYTES = 10 * 1024 * 1024;
export const CLINIC_LOGO_MAX_DIM = 320;

const LOGO_DATA_URL_RE = /^data:image\/(png|webp|jpeg);base64,[A-Za-z0-9+/=]+$/;

export function isValidClinicLogoDataUrl(value: unknown): value is string {
  return (
    typeof value === 'string'
    && value.length >= 30
    && value.length <= MAX_CLINIC_LOGO_DATA_URL_LENGTH
    && LOGO_DATA_URL_RE.test(value)
  );
}

export function processClinicLogoFile(file: File): Promise<string> {
  if (!file.type.startsWith('image/')) {
    return Promise.reject(new Error('Please select an image file (PNG, WebP, or JPG).'));
  }
  if (file.size > MAX_CLINIC_LOGO_UPLOAD_BYTES) {
    return Promise.reject(new Error('Logo image is too large. Please use a file under 10 MB.'));
  }

  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      try {
        const srcW = img.naturalWidth;
        const srcH = img.naturalHeight;
        if (!srcW || !srcH) {
          reject(new Error('Logo image has no dimensions.'));
          return;
        }
        let scale = Math.min(1, CLINIC_LOGO_MAX_DIM / Math.max(srcW, srcH));
        for (let attempt = 0; attempt < 5; attempt++) {
          const outW = Math.max(1, Math.round(srcW * scale));
          const outH = Math.max(1, Math.round(srcH * scale));
          const canvas = document.createElement('canvas');
          canvas.width = outW;
          canvas.height = outH;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            reject(new Error('Canvas 2D is unavailable in this browser.'));
            return;
          }
          ctx.clearRect(0, 0, outW, outH);
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = 'high';
          ctx.drawImage(img, 0, 0, outW, outH);

          // Try PNG first to preserve transparency; fall back to WebP/JPEG if large.
          const png = canvas.toDataURL('image/png');
          if (isValidClinicLogoDataUrl(png)) {
            resolve(png);
            return;
          }
          const webp = canvas.toDataURL('image/webp', 0.88);
          if (isValidClinicLogoDataUrl(webp)) {
            resolve(webp);
            return;
          }
          scale *= 0.72;
        }
        reject(new Error('Logo image is still too large after resizing. Try a simpler PNG or JPG logo.'));
      } catch (err) {
        reject(err instanceof Error ? err : new Error('Could not process clinic logo.'));
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Could not read that image. Try a PNG, WebP, or JPG file.'));
    };
    img.src = objectUrl;
  });
}
