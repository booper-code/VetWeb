export const MAX_SIGNATURE_DATA_URL_LENGTH = 150_000;
export const MAX_SIGNATURE_UPLOAD_BYTES = 10 * 1024 * 1024;
export const SIGNATURE_MAX_WIDTH = 560;
export const SIGNATURE_MAX_HEIGHT = 200;

const PNG_DATA_URL_RE = /^data:image\/png;base64,[A-Za-z0-9+/=]+$/;

export type CleanSignatureOptions = {
  /** 0 (keep faint strokes) to 100 (remove heavy paper shadows). Default: 55. */
  strength?: number;
  /** Render cleaned ink as crisp dark ink (#111827). Default: true. */
  darkenInk?: boolean;
};

export type SignatureBounds = {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
};

export function isValidSignatureDataUrl(value: unknown): value is string {
  return (
    typeof value === 'string'
    && value.length >= 30
    && value.length <= MAX_SIGNATURE_DATA_URL_LENGTH
    && PNG_DATA_URL_RE.test(value)
  );
}

/**
 * Separable sliding-window maximum (morphological dilation) over a 2D luminance buffer.
 * Estimates the local paper brightness underneath ink strokes so uneven phone lighting
 * and shadows normalize cleanly to uniform white without washing out the signature.
 */
function localMax2D(src: Float32Array, width: number, height: number, radius: number): Float32Array {
  const horiz = new Float32Array(width * height);
  const out = new Float32Array(width * height);
  const deque = new Int32Array(Math.max(width, height));

  // Horizontal pass
  for (let y = 0; y < height; y++) {
    const row = y * width;
    let head = 0;
    let tail = 0;
    let right = 0;
    for (let x = 0; x < width; x++) {
      const targetRight = Math.min(width - 1, x + radius);
      while (right <= targetRight) {
        const val = src[row + right];
        while (tail > head && src[row + deque[tail - 1]] <= val) tail--;
        deque[tail++] = right;
        right++;
      }
      const leftBound = x - radius;
      while (head < tail && deque[head] < leftBound) head++;
      horiz[row + x] = src[row + deque[head]];
    }
  }

  // Vertical pass
  for (let x = 0; x < width; x++) {
    let head = 0;
    let tail = 0;
    let bottom = 0;
    for (let y = 0; y < height; y++) {
      const targetBottom = Math.min(height - 1, y + radius);
      while (bottom <= targetBottom) {
        const val = horiz[bottom * width + x];
        while (tail > head && horiz[deque[tail - 1] * width + x] <= val) tail--;
        deque[tail++] = bottom;
        bottom++;
      }
      const topBound = y - radius;
      while (head < tail && deque[head] < topBound) head++;
      out[y * width + x] = horiz[deque[head] * width + x];
    }
  }

  return out;
}

/**
 * Strips paper background and shadows from RGBA pixel data in-place, leaving
 * anti-aliased signature ink on a transparent background. Returns the tight
 * bounding box of visible ink, or null if no ink remains.
 */
export function cleanSignaturePixels(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  options: CleanSignatureOptions = {},
): SignatureBounds | null {
  const strength = Math.max(0, Math.min(100, options.strength ?? 55));
  const darkenInk = options.darkenInk ?? true;
  const total = width * height;
  if (total === 0) return null;

  const luminance = new Float32Array(total);
  for (let i = 0; i < total; i++) {
    const offset = i * 4;
    const alpha = data[offset + 3];
    if (alpha < 16) {
      luminance[i] = 255;
    } else {
      luminance[i] = 0.299 * data[offset] + 0.587 * data[offset + 1] + 0.114 * data[offset + 2];
    }
  }

  const radius = Math.max(12, Math.min(28, Math.round(Math.min(width, height) * 0.08)));
  const background = localMax2D(luminance, width, height, radius);

  // Higher strength removes darker gray shadows; lower strength preserves lighter strokes.
  const paperCutoff = 0.96 - (strength / 100) * 0.26;
  const inkFull = Math.max(0.15, paperCutoff - 0.18);
  const featherSpan = Math.max(0.05, paperCutoff - inkFull);

  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = y * width + x;
      const offset = idx * 4;
      const srcAlpha = data[offset + 3];
      if (srcAlpha < 16) {
        data[offset + 3] = 0;
        continue;
      }

      const bg = Math.max(background[idx], 40);
      const rel = luminance[idx] / bg;

      let alphaNorm: number;
      if (rel >= paperCutoff) {
        alphaNorm = 0;
      } else if (rel <= inkFull) {
        alphaNorm = 1;
      } else {
        const t = (paperCutoff - rel) / featherSpan;
        alphaNorm = t * t * (3 - 2 * t);
      }

      const outAlpha = Math.round(alphaNorm * srcAlpha);
      if (outAlpha < 8) {
        data[offset + 3] = 0;
        continue;
      }

      if (darkenInk) {
        data[offset] = 17;
        data[offset + 1] = 24;
        data[offset + 2] = 39;
      } else {
        const scale = 255 / bg;
        data[offset] = Math.min(255, Math.round(data[offset] * scale * 0.85));
        data[offset + 1] = Math.min(255, Math.round(data[offset + 1] * scale * 0.85));
        data[offset + 2] = Math.min(255, Math.round(data[offset + 2] * scale * 0.85));
      }
      data[offset + 3] = outAlpha;

      if (outAlpha >= 24) {
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
    }
  }

  return maxX >= minX && maxY >= minY ? { minX, minY, maxX, maxY } : null;
}

export function findOpaqueBounds(
  data: Uint8ClampedArray,
  width: number,
  height: number,
): SignatureBounds | null {
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (data[(y * width + x) * 4 + 3] >= 16) {
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
    }
  }
  return maxX >= minX && maxY >= minY ? { minX, minY, maxX, maxY } : null;
}

export function loadImageElementFromFile(file: File): Promise<HTMLImageElement> {
  if (!file.type.startsWith('image/')) {
    return Promise.reject(new Error('Please select an image file (PNG, JPG, or WebP).'));
  }
  if (file.size > MAX_SIGNATURE_UPLOAD_BYTES) {
    return Promise.reject(new Error('Image is too large. Please use a photo under 10 MB.'));
  }
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Could not read that image. Try a PNG, JPG, or WebP file.'));
    };
    img.src = objectUrl;
  });
}

/**
 * Processes an uploaded photo or drawn canvas into a cropped, transparent PNG
 * data URL bounded to fit Firestore storage and PDF rendering.
 */
export function processSignatureSource(
  source: HTMLImageElement | HTMLCanvasElement,
  options: CleanSignatureOptions & { alreadyClean?: boolean } = {},
): { dataUrl: string; width: number; height: number } {
  const srcW = source instanceof HTMLImageElement ? source.naturalWidth : source.width;
  const srcH = source instanceof HTMLImageElement ? source.naturalHeight : source.height;
  if (!srcW || !srcH) {
    throw new Error('Signature image has no dimensions.');
  }

  // Cap working resolution so photo processing is instantaneous on mobile/desktop.
  const maxWorkDim = 960;
  const workScale = Math.min(1, maxWorkDim / Math.max(srcW, srcH));
  const workW = Math.max(1, Math.round(srcW * workScale));
  const workH = Math.max(1, Math.round(srcH * workScale));

  const workCanvas = document.createElement('canvas');
  workCanvas.width = workW;
  workCanvas.height = workH;
  const workCtx = workCanvas.getContext('2d', { willReadFrequently: true });
  if (!workCtx) throw new Error('Canvas 2D is unavailable in this browser.');

  workCtx.clearRect(0, 0, workW, workH);
  workCtx.drawImage(source, 0, 0, workW, workH);

  const imageData = workCtx.getImageData(0, 0, workW, workH);
  const bounds = options.alreadyClean
    ? findOpaqueBounds(imageData.data, workW, workH)
    : cleanSignaturePixels(imageData.data, workW, workH, options);

  if (!bounds) {
    throw new Error('No signature strokes were detected. Try lowering the cleanup strength or drawing again.');
  }

  if (!options.alreadyClean) {
    workCtx.putImageData(imageData, 0, 0);
  }

  const pad = 10;
  const cropX = Math.max(0, bounds.minX - pad);
  const cropY = Math.max(0, bounds.minY - pad);
  const cropW = Math.min(workW - cropX, bounds.maxX - bounds.minX + 1 + pad * 2);
  const cropH = Math.min(workH - cropY, bounds.maxY - bounds.minY + 1 + pad * 2);

  let targetScale = Math.min(1, SIGNATURE_MAX_WIDTH / cropW, SIGNATURE_MAX_HEIGHT / cropH);
  for (let attempt = 0; attempt < 4; attempt++) {
    const outW = Math.max(1, Math.round(cropW * targetScale));
    const outH = Math.max(1, Math.round(cropH * targetScale));
    const outCanvas = document.createElement('canvas');
    outCanvas.width = outW;
    outCanvas.height = outH;
    const outCtx = outCanvas.getContext('2d');
    if (!outCtx) throw new Error('Canvas 2D is unavailable in this browser.');
    outCtx.clearRect(0, 0, outW, outH);
    outCtx.imageSmoothingEnabled = true;
    outCtx.imageSmoothingQuality = 'high';
    outCtx.drawImage(workCanvas, cropX, cropY, cropW, cropH, 0, 0, outW, outH);

    const dataUrl = outCanvas.toDataURL('image/png');
    if (isValidSignatureDataUrl(dataUrl)) {
      return { dataUrl, width: outW, height: outH };
    }
    targetScale *= 0.72;
  }

  throw new Error('Signature image is still too large after optimization. Try cropping closer to the signature.');
}
