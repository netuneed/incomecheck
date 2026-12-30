import { useMemo } from 'react';
import QRCode from 'qrcode';

interface QrCodeSvgProps {
  value: string;
  size?: number;
  label?: string;
}

/**
 * Pure local SVG QR code renderer (zero external APIs, zero network requests).
 * Uses a high-contrast warm quiet-zone pad so any phone camera / AyuGram scanner reads instantly.
 */
export function QrCodeSvg({ value, size = 208, label = 'QR code' }: QrCodeSvgProps) {
  const pathData = useMemo(() => {
    try {
      const qr = QRCode.create(value, { errorCorrectionLevel: 'M' });
      const count = qr.modules.size;
      const data = qr.modules.data;
      const parts: string[] = [];

      for (let row = 0; row < count; row += 1) {
        for (let col = 0; col < count; col += 1) {
          if (data[row * count + col]) {
            parts.push(`M${col},${row}h1v1h-1z`);
          }
        }
      }

      return { count, d: parts.join('') };
    } catch {
      return null;
    }
  }, [value]);

  if (!pathData) return null;

  const margin = 3;
  const total = pathData.count + margin * 2;

  return (
    <div className="tg-qr-frame" role="img" aria-label={label} draggable={false}>
      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${total} ${total}`}
        shapeRendering="crispEdges"
        className="tg-qr-svg"
        aria-hidden="true"
      >
        <rect x="0" y="0" width={total} height={total} fill="#F5F3EC" rx="2.5" />
        <g transform={`translate(${margin}, ${margin})`}>
          <path d={pathData.d} fill="#0A0A0B" />
        </g>
      </svg>
    </div>
  );
}
