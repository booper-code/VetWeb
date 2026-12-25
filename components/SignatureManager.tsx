"use client";

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { CheckCircle2, Eraser, Loader2, PenTool, Trash2, Upload } from 'lucide-react';
import {
  loadImageElementFromFile,
  processSignatureSource,
} from '@/lib/signature';

const CHECKERBOARD_STYLE: React.CSSProperties = {
  backgroundImage:
    'linear-gradient(45deg, rgba(148,163,184,0.16) 25%, transparent 25%), '
    + 'linear-gradient(-45deg, rgba(148,163,184,0.16) 25%, transparent 25%), '
    + 'linear-gradient(45deg, transparent 75%, rgba(148,163,184,0.16) 75%), '
    + 'linear-gradient(-45deg, transparent 75%, rgba(148,163,184,0.16) 75%)',
  backgroundSize: '14px 14px',
  backgroundPosition: '0 0, 0 7px, 7px -7px, -7px 0',
};

export function SignatureManager({
  savedSignature,
  signerLabel,
  isDemo,
  onSave,
  onRemove,
  triggerToast,
}: {
  savedSignature: string | null;
  signerLabel: string;
  isDemo: boolean;
  onSave: (dataUrl: string) => Promise<void>;
  onRemove: () => Promise<void>;
  triggerToast: (msg: string) => void;
}) {
  const [mode, setMode] = useState<'upload' | 'draw'>('upload');
  const [strength, setStrength] = useState(55);
  const [darkenInk, setDarkenInk] = useState(true);
  const [sourceImage, setSourceImage] = useState<HTMLImageElement | null>(null);
  const [sourceFileName, setSourceFileName] = useState('');
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [hasDrawing, setHasDrawing] = useState(false);
  const [error, setError] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [isRemoving, setIsRemoving] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const padCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawingRef = useRef(false);
  const lastPointRef = useRef<{ x: number; y: number } | null>(null);

  const recomputePhotoPreview = useCallback(
    (img: HTMLImageElement, nextStrength: number, nextDarken: boolean) => {
      try {
        const result = processSignatureSource(img, {
          strength: nextStrength,
          darkenInk: nextDarken,
        });
        setPreviewUrl(result.dataUrl);
        setError('');
      } catch (err) {
        setPreviewUrl(null);
        setError(err instanceof Error ? err.message : 'Could not clean the signature image.');
      }
    },
    [],
  );

  // Initialize high-DPI drawing canvas when switching to draw mode.
  useEffect(() => {
    if (mode !== 'draw') return;
    const canvas = padCanvasRef.current;
    if (!canvas) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = 560;
    const height = 180;
    if (canvas.width !== width * dpr || canvas.height !== height * dpr) {
      canvas.width = width * dpr;
      canvas.height = height * dpr;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.scale(dpr, dpr);
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.strokeStyle = '#111827';
        ctx.lineWidth = 2.6;
      }
    }
  }, [mode]);

  const handleFileChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = '';
    if (!file) return;
    setError('');
    try {
      const img = await loadImageElementFromFile(file);
      setSourceImage(img);
      setSourceFileName(file.name);
      recomputePhotoPreview(img, strength, darkenInk);
    } catch (err) {
      setSourceImage(null);
      setSourceFileName('');
      setPreviewUrl(null);
      setError(err instanceof Error ? err.message : 'Could not load that image.');
    }
  };

  const handleStrengthChange = (nextStrength: number) => {
    setStrength(nextStrength);
    if (sourceImage) {
      recomputePhotoPreview(sourceImage, nextStrength, darkenInk);
    }
  };

  const handleDarkenChange = (nextDarken: boolean) => {
    setDarkenInk(nextDarken);
    if (sourceImage) {
      recomputePhotoPreview(sourceImage, strength, nextDarken);
    }
  };

  const clearUploadDraft = () => {
    setSourceImage(null);
    setSourceFileName('');
    setPreviewUrl(null);
    setError('');
  };

  const getCanvasPoint = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = padCanvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((event.clientX - rect.left) / rect.width) * 560,
      y: ((event.clientY - rect.top) / rect.height) * 180,
    };
  };

  const handlePointerDown = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = padCanvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const pt = getCanvasPoint(event);
    drawingRef.current = true;
    lastPointRef.current = pt;
    ctx.beginPath();
    ctx.moveTo(pt.x, pt.y);
    ctx.lineTo(pt.x + 0.1, pt.y + 0.1);
    ctx.stroke();
    setHasDrawing(true);
    setError('');
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current) return;
    const canvas = padCanvasRef.current;
    const ctx = canvas?.getContext('2d');
    const prev = lastPointRef.current;
    if (!canvas || !ctx || !prev) return;
    const pt = getCanvasPoint(event);
    ctx.beginPath();
    ctx.moveTo(prev.x, prev.y);
    ctx.lineTo(pt.x, pt.y);
    ctx.stroke();
    lastPointRef.current = pt;
  };

  const handlePointerUp = () => {
    drawingRef.current = false;
    lastPointRef.current = null;
  };

  const clearDrawingPad = () => {
    const canvas = padCanvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (canvas && ctx) {
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.restore();
    }
    setHasDrawing(false);
    setError('');
  };

  const handleSave = async () => {
    if (isSaving) return;
    setError('');
    let finalDataUrl: string;
    try {
      if (mode === 'upload') {
        if (!previewUrl) {
          setError('Choose a signature photo first.');
          return;
        }
        finalDataUrl = previewUrl;
      } else {
        const canvas = padCanvasRef.current;
        if (!canvas || !hasDrawing) {
          setError('Draw your signature on the pad first.');
          return;
        }
        finalDataUrl = processSignatureSource(canvas, { alreadyClean: true }).dataUrl;
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not prepare your e-signature.');
      return;
    }

    setIsSaving(true);
    try {
      await onSave(finalDataUrl);
      if (mode === 'upload') clearUploadDraft();
      else clearDrawingPad();
      triggerToast(isDemo ? 'E-signature saved for this demo session.' : 'E-signature saved to your account.');
    } catch (err) {
      console.error('[Account settings] Failed to save e-signature:', err);
      setError(err instanceof Error ? err.message : 'Could not save your e-signature.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleRemove = async () => {
    if (isRemoving || !savedSignature) return;
    setIsRemoving(true);
    setError('');
    try {
      await onRemove();
      triggerToast('E-signature removed.');
    } catch (err) {
      console.error('[Account settings] Failed to remove e-signature:', err);
      setError(err instanceof Error ? err.message : 'Could not remove your e-signature.');
    } finally {
      setIsRemoving(false);
    }
  };

  return (
    <section className="vc-card vc-section">
      <div className="vc-section-head">
        <div className="flex items-center gap-2">
          <PenTool className="h-5 w-5 text-brand-text" aria-hidden="true" />
          <h2>My e-signature</h2>
        </div>
        {savedSignature && <span className="vc-badge vc-badge-teal">Saved</span>}
      </div>

      <p className="vc-note">
        Private to your login. Upload a photo of your signature on paper to remove the background automatically,
        or draw it directly. Only you can attach your saved signature when printing or exporting prescriptions.
        {isDemo ? ' In the offline demo, your signature stays in memory for this session only.' : ''}
      </p>

      {/* Current saved signature */}
      {savedSignature && (
        <div className="space-y-2 rounded-[11px] border border-line bg-canvas p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-bold uppercase tracking-wider text-content-faint">
              Active signature preview
            </span>
            <button
              type="button"
              onClick={handleRemove}
              disabled={isRemoving}
              className="vc-btn text-xs text-danger-text"
            >
              {isRemoving ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />}
              Remove signature
            </button>
          </div>
          <div className="flex flex-col items-center justify-center rounded-[9px] border border-hairline bg-white px-4 py-3 text-center">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={savedSignature}
              alt="Saved e-signature"
              className="max-h-20 max-w-full object-contain"
            />
            <div className="mt-1 w-48 border-t border-slate-400 pt-1 text-[11px] font-semibold text-slate-700">
              {signerLabel || 'Account holder'}
            </div>
          </div>
        </div>
      )}

      {/* Mode selector */}
      <div className="flex flex-wrap gap-2" role="tablist" aria-label="E-signature input method">
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'upload'}
          onClick={() => { setMode('upload'); setError(''); }}
          className={`vc-btn text-xs ${mode === 'upload' ? 'vc-btn-primary' : ''}`}
        >
          <Upload className="h-3.5 w-3.5" aria-hidden="true" />
          Upload photo (auto-clean)
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'draw'}
          onClick={() => { setMode('draw'); setError(''); }}
          className={`vc-btn text-xs ${mode === 'draw' ? 'vc-btn-primary' : ''}`}
        >
          <PenTool className="h-3.5 w-3.5" aria-hidden="true" />
          Draw signature
        </button>
      </div>

      {mode === 'upload' ? (
        <div className="space-y-3">
          <input
            ref={fileInputRef}
            type="file"
            id="signaturePhotoUpload"
            accept="image/png,image/jpeg,image/webp,image/*"
            onChange={handleFileChange}
            className="sr-only"
          />
          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor="signaturePhotoUpload" className="vc-btn cursor-pointer">
              <Upload className="h-4 w-4" aria-hidden="true" />
              {sourceImage ? 'Choose a different photo' : 'Choose signature photo'}
            </label>
            {sourceFileName && (
              <span className="truncate text-xs font-medium text-content-secondary">{sourceFileName}</span>
            )}
          </div>

          {sourceImage && (
            <div className="space-y-3 rounded-[11px] border border-line bg-canvas p-3">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-content-faint">
                    Transparent PNG preview
                  </span>
                  <div
                    style={CHECKERBOARD_STYLE}
                    className="flex h-28 items-center justify-center rounded-[9px] border border-hairline p-2"
                  >
                    {previewUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={previewUrl} alt="Cleaned transparent e-signature preview" className="max-h-24 max-w-full object-contain" />
                    ) : (
                      <span className="text-xs text-content-faint">No strokes detected</span>
                    )}
                  </div>
                </div>
                <div className="space-y-1">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-content-faint">
                    On prescription paper
                  </span>
                  <div className="flex h-28 flex-col items-center justify-center rounded-[9px] border border-hairline bg-white p-2">
                    {previewUrl ? (
                      <>
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={previewUrl} alt="Signature on paper preview" className="max-h-16 max-w-full object-contain" />
                        <div className="mt-1 w-40 border-t border-slate-400 pt-0.5 text-center text-[10px] font-semibold text-slate-700">
                          {signerLabel || 'Veterinarian'}
                        </div>
                      </>
                    ) : (
                      <span className="text-xs text-slate-400">Adjust cleanup strength</span>
                    )}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:items-center">
                <label className="vc-label">
                  Cleanup strength ({strength}%)
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={strength}
                    onChange={event => handleStrengthChange(Number(event.target.value))}
                    className="mt-1 w-full accent-teal-600"
                  />
                </label>
                <label className="flex cursor-pointer items-center gap-2 text-xs font-semibold text-content-heading">
                  <input
                    type="checkbox"
                    checked={darkenInk}
                    onChange={event => handleDarkenChange(event.target.checked)}
                    className="h-4 w-4 accent-teal-600"
                  />
                  Darken ink for crisp printing
                </label>
              </div>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={handleSave}
                  disabled={isSaving || !previewUrl}
                  className="vc-btn vc-btn-primary"
                >
                  {isSaving ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <CheckCircle2 className="h-4 w-4" aria-hidden="true" />}
                  Save e-signature
                </button>
                <button type="button" onClick={clearUploadDraft} disabled={isSaving} className="vc-btn">
                  Cancel
                </button>
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-3">
          <div className="overflow-hidden rounded-[11px] border border-line bg-white">
            <canvas
              ref={padCanvasRef}
              aria-label="Draw your signature"
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerUp}
              className="block h-40 w-full cursor-crosshair touch-none"
            />
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={handleSave}
              disabled={isSaving || !hasDrawing}
              className="vc-btn vc-btn-primary"
            >
              {isSaving ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <CheckCircle2 className="h-4 w-4" aria-hidden="true" />}
              Save drawn signature
            </button>
            <button
              type="button"
              onClick={clearDrawingPad}
              disabled={isSaving || !hasDrawing}
              className="vc-btn"
            >
              <Eraser className="h-4 w-4" aria-hidden="true" />
              Clear pad
            </button>
          </div>
        </div>
      )}

      {error && (
        <p role="alert" className="rounded-[11px] border border-danger-stroke bg-danger-wash px-3 py-2 text-xs font-bold text-danger-text">
          {error}
        </p>
      )}
    </section>
  );
}
