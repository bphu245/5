import { Check, Move, RotateCcw, RotateCw, X, ZoomIn, ZoomOut } from 'lucide-react';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from '../i18n/index.tsx';

interface AvatarCropModalProps {
  imageSrc: string | null;
  onCancel: () => void;
  onApply: (croppedDataUrl: string) => void;
}

const VIEWPORT_SIZE = 216;
const OUTPUT_SIZE = 256;

export const AvatarCropModal: React.FC<AvatarCropModalProps> = ({
  imageSrc,
  onCancel,
  onApply,
}) => {
  const { t } = useTranslation();
  const imgRef = useRef<HTMLImageElement | null>(null);
  const [imgSize, setImgSize] = useState<{ width: number; height: number } | null>(null);
  const [zoom, setZoom] = useState(1);
  const [rotation, setRotation] = useState<0 | 90 | 180 | 270>(0);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const dragStartRef = useRef<{ pointerX: number; pointerY: number; startX: number; startY: number } | null>(null);
  const [applying, setApplying] = useState(false);

  const getOrientedSize = useCallback(
    (size: { width: number; height: number }, rot: number) => {
      const isQuarter = rot === 90 || rot === 270;
      return isQuarter ? { width: size.height, height: size.width } : size;
    },
    []
  );

  const getBaseScale = useCallback((w: number, h: number) => {
    return Math.max(VIEWPORT_SIZE / w, VIEWPORT_SIZE / h);
  }, []);

  const clampOffset = useCallback(
    (nextX: number, nextY: number, currentZoom: number, size: { width: number; height: number }, rot: number) => {
      const oriented = getOrientedSize(size, rot);
      const scale = getBaseScale(oriented.width, oriented.height) * currentZoom;
      const drawnW = oriented.width * scale;
      const drawnH = oriented.height * scale;
      const maxOffsetX = Math.max(0, (drawnW - VIEWPORT_SIZE) / 2);
      const maxOffsetY = Math.max(0, (drawnH - VIEWPORT_SIZE) / 2);
      return {
        x: Math.min(maxOffsetX, Math.max(-maxOffsetX, nextX)),
        y: Math.min(maxOffsetY, Math.max(-maxOffsetY, nextY)),
      };
    },
    [getBaseScale, getOrientedSize]
  );

  useEffect(() => {
    if (!imageSrc) {
      setImgSize(null);
      return;
    }
    setZoom(1);
    setRotation(0);
    setOffset({ x: 0, y: 0 });
    setApplying(false);

    const img = new Image();
    img.onload = () => {
      imgRef.current = img;
      setImgSize({ width: img.naturalWidth, height: img.naturalHeight });
    };
    img.src = imageSrc;
  }, [imageSrc]);

  useEffect(() => {
    if (!imageSrc) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !applying) {
        e.stopPropagation();
        onCancel();
      }
    };
    document.addEventListener('keydown', onKeyDown, true);
    return () => document.removeEventListener('keydown', onKeyDown, true);
  }, [imageSrc, applying, onCancel]);

  if (!imageSrc) return null;

  const handleZoomChange = (nextZoom: number) => {
    const clampedZoom = Math.min(3, Math.max(1, nextZoom));
    setZoom(clampedZoom);
    if (imgSize) {
      setOffset((prev) => clampOffset(prev.x, prev.y, clampedZoom, imgSize, rotation));
    }
  };

  const handleRotate90 = () => {
    const nextRot = (((rotation + 90) % 360) as 0 | 90 | 180 | 270);
    setRotation(nextRot);
    if (imgSize) {
      setOffset((prev) => clampOffset(prev.x, prev.y, zoom, imgSize, nextRot));
    }
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!imgSize) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragging(true);
    dragStartRef.current = {
      pointerX: e.clientX,
      pointerY: e.clientY,
      startX: offset.x,
      startY: offset.y,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragging || !dragStartRef.current || !imgSize) return;
    const dx = e.clientX - dragStartRef.current.pointerX;
    const dy = e.clientY - dragStartRef.current.pointerY;
    setOffset(clampOffset(dragStartRef.current.startX + dx, dragStartRef.current.startY + dy, zoom, imgSize, rotation));
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    setDragging(false);
    dragStartRef.current = null;
  };

  const handleApply = () => {
    const img = imgRef.current;
    if (!img || !imgSize) return;
    setApplying(true);

    try {
      const canvas = document.createElement('canvas');
      canvas.width = OUTPUT_SIZE;
      canvas.height = OUTPUT_SIZE;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const oriented = getOrientedSize(imgSize, rotation);
      const ratio = OUTPUT_SIZE / VIEWPORT_SIZE;
      const scale = getBaseScale(oriented.width, oriented.height) * zoom * ratio;
      const drawW = imgSize.width * scale;
      const drawH = imgSize.height * scale;

      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, OUTPUT_SIZE, OUTPUT_SIZE);
      ctx.save();
      ctx.beginPath();
      ctx.arc(OUTPUT_SIZE / 2, OUTPUT_SIZE / 2, OUTPUT_SIZE / 2, 0, Math.PI * 2);
      ctx.clip();

      ctx.translate(OUTPUT_SIZE / 2 + offset.x * ratio, OUTPUT_SIZE / 2 + offset.y * ratio);
      ctx.rotate((rotation * Math.PI) / 180);
      ctx.drawImage(img, -drawW / 2, -drawH / 2, drawW, drawH);
      ctx.restore();

      let dataUrl = canvas.toDataURL('image/webp', 0.85);
      if (!dataUrl.startsWith('data:image/webp')) {
        dataUrl = canvas.toDataURL('image/jpeg', 0.85);
      }
      onApply(dataUrl);
    } finally {
      setApplying(false);
    }
  };

  const orientedSize = imgSize ? getOrientedSize(imgSize, rotation) : null;
  const scale = orientedSize ? getBaseScale(orientedSize.width, orientedSize.height) * zoom : 1;

  const renderLivePreviewCircle = (targetSize: number, label: string) => {
    const k = targetSize / VIEWPORT_SIZE;
    return (
      <div className="flex flex-col items-center gap-1">
        <div
          style={{ width: targetSize, height: targetSize }}
          className="relative rounded-full overflow-hidden border border-slate-200 bg-slate-100 shadow-sm shrink-0"
        >
          {imgSize && (
            <img
              src={imageSrc}
              alt={label}
              draggable={false}
              style={{
                width: imgSize.width * scale * k,
                height: imgSize.height * scale * k,
                left: '50%',
                top: '50%',
                transform: `translate(calc(-50% + ${offset.x * k}px), calc(-50% + ${offset.y * k}px)) rotate(${rotation}deg)`,
              }}
              className="absolute max-w-none pointer-events-none select-none"
            />
          )}
        </div>
        <span className="text-[10px] font-medium text-[#6B7280]">{label}</span>
      </div>
    );
  };

  return (
    <div
      className="fixed inset-0 z-[60] bg-slate-900/60 backdrop-blur-[1px] flex items-center justify-center p-4"
      onClick={() => !applying && onCancel()}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="avatar-crop-title"
        className="bg-white border border-slate-200 rounded-2xl max-w-md w-full p-5 space-y-4 shadow-xl animate-fade-up"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-2">
          <div>
            <h3 id="avatar-crop-title" className="font-display text-base font-bold text-[#1E3A5F]">
              {t('profile.avatar.crop.title')}
            </h3>
            <p className="text-xs text-[#4B5563]">{t('profile.avatar.crop.subtitle')}</p>
          </div>
          <button
            type="button"
            onClick={onCancel}
            disabled={applying}
            className="p-1 text-slate-400 hover:text-[#1E3A5F] hover:bg-slate-100 rounded-xl"
            aria-label={t('profile.avatar.crop.cancelAria')}
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex flex-col sm:flex-row items-center justify-center gap-5">
          <div className="flex flex-col items-center gap-2">
            <div
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerUp}
              style={{ width: VIEWPORT_SIZE, height: VIEWPORT_SIZE }}
              className={`relative rounded-full overflow-hidden border-2 border-[#2563EB] bg-slate-100 shadow-inner select-none touch-none ${
                dragging ? 'cursor-grabbing' : 'cursor-grab'
              }`}
            >
              {imgSize && (
                <img
                  src={imageSrc}
                  alt={t('profile.avatar.crop.previewAlt')}
                  draggable={false}
                  style={{
                    width: imgSize.width * scale,
                    height: imgSize.height * scale,
                    left: '50%',
                    top: '50%',
                    transform: `translate(calc(-50% + ${offset.x}px), calc(-50% + ${offset.y}px)) rotate(${rotation}deg)`,
                  }}
                  className="absolute max-w-none pointer-events-none select-none"
                />
              )}
              <div className="absolute inset-0 rounded-full ring-1 ring-inset ring-white/40 pointer-events-none" />
            </div>
            <div className="inline-flex items-center gap-1.5 text-[11px] text-[#6B7280]">
              <Move className="w-3.5 h-3.5" />
              <span>{t('profile.avatar.crop.dragHint')}</span>
            </div>
          </div>

          <div className="flex sm:flex-col items-center justify-center gap-3 p-3 rounded-2xl bg-[#F8FAFC] border border-slate-200/80">
            <p className="hidden sm:block text-[11px] font-bold text-[#1E3A5F]">
              {t('profile.avatar.crop.multiPreview')}
            </p>
            {renderLivePreviewCircle(68, t('profile.avatar.crop.sizeLarge'))}
            <div className="flex items-end gap-3">
              {renderLivePreviewCircle(40, t('profile.avatar.crop.sizeMedium'))}
              {renderLivePreviewCircle(28, t('profile.avatar.crop.sizeHeader'))}
            </div>
          </div>
        </div>

        <div className="w-full flex items-center gap-2 px-1">
          <button
            type="button"
            onClick={() => handleZoomChange(zoom - 0.15)}
            disabled={zoom <= 1}
            className="p-1.5 rounded-lg border border-slate-200 text-[#4B5563] hover:bg-slate-50 disabled:opacity-40"
            aria-label={t('profile.avatar.crop.zoomOut')}
          >
            <ZoomOut className="w-4 h-4" />
          </button>
          <input
            type="range"
            min={1}
            max={3}
            step={0.02}
            value={zoom}
            onChange={(e) => handleZoomChange(Number(e.target.value))}
            aria-label={t('profile.avatar.crop.zoomRange')}
            className="flex-1 accent-[#2563EB] cursor-pointer"
          />
          <button
            type="button"
            onClick={() => handleZoomChange(zoom + 0.15)}
            disabled={zoom >= 3}
            className="p-1.5 rounded-lg border border-slate-200 text-[#4B5563] hover:bg-slate-50 disabled:opacity-40"
            aria-label={t('profile.avatar.crop.zoomIn')}
          >
            <ZoomIn className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={handleRotate90}
            className="px-2 py-1.5 rounded-lg border border-slate-200 text-[#4B5563] hover:bg-slate-50 inline-flex items-center gap-1 text-xs font-medium"
            title={t('profile.avatar.crop.rotateTitle')}
            aria-label={t('profile.avatar.crop.rotateAria')}
          >
            <RotateCw className="w-3.5 h-3.5" />
            <span>90°</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setZoom(1);
              setRotation(0);
              setOffset({ x: 0, y: 0 });
            }}
            className="p-1.5 rounded-lg border border-slate-200 text-[#4B5563] hover:bg-slate-50"
            title={t('profile.avatar.crop.resetPosition')}
            aria-label={t('profile.avatar.crop.resetPosition')}
          >
            <RotateCcw className="w-4 h-4" />
          </button>
        </div>

        <div className="flex justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={onCancel}
            disabled={applying}
            className="px-4 py-2 text-sm font-medium border border-slate-300 rounded-xl text-[#374151] hover:bg-slate-50"
          >
            {t('common.cancel')}
          </button>
          <button
            type="button"
            onClick={handleApply}
            disabled={applying || !imgSize}
            className="px-4 py-2 text-sm font-semibold bg-[#2563EB] hover:bg-[#1D4ED8] text-white rounded-xl inline-flex items-center gap-1.5 disabled:opacity-60"
          >
            <Check className="w-4 h-4" />
            <span>{applying ? t('profile.avatar.crop.compressing') : t('profile.avatar.crop.apply')}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
