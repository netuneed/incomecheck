import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const ROOT_DIR = process.cwd();
const RES_DIR = path.resolve(ROOT_DIR, 'android', 'app', 'src', 'main', 'res');
const PUBLIC_DIR = path.resolve(ROOT_DIR, 'public');

// Exact 5x5 circular dot-matrix "+" glyph matching DotMatrixText.tsx
// (RADIUS / STEP = 3.9 / 10 = 0.39)
const PLUS_BITMAP = [
  '..#..',
  '..#..',
  '#####',
  '..#..',
  '..#..'
];

const DOT_RATIO = 0.39;
const HALF_EXTENT_IN_STEPS = 2 + DOT_RATIO; // 2.39 steps from center to outer edge of furthest dot

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c ^= buf[i];
    for (let k = 0; k < 8; k += 1) {
      c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function encodePng(width, height, rgba) {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * (width * 4 + 1);
    raw[rowStart] = 0; // filter None
    rgba.copy(raw, rowStart + 1, y * width * 4, (y + 1) * width * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const compressed = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', compressed),
    pngChunk('IEND', Buffer.alloc(0))
  ]);
}

function clampByte(v) {
  return Math.max(0, Math.min(255, Math.round(v)));
}

function buildPlusDots() {
  const dots = [];
  const step = 1 / HALF_EXTENT_IN_STEPS;
  const radius = step * DOT_RATIO;
  const halfGrid = (PLUS_BITMAP.length - 1) / 2; // 2

  for (let row = 0; row < PLUS_BITMAP.length; row += 1) {
    for (let col = 0; col < PLUS_BITMAP[row].length; col += 1) {
      if (PLUS_BITMAP[row][col] === '#') {
        dots.push({
          x: (col - halfGrid) * step,
          y: (row - halfGrid) * step,
          r: radius
        });
      }
    }
  }
  return { dots, step, radius };
}

const { dots: PLUS_DOTS } = buildPlusDots();

/**
 * Renders a mathematically symmetric circular dot-matrix white "+" on pure #000000
 * (or transparent for adaptive foreground) with soft velvet luminescence radiating
 * directly from the dots themselves.
 */
function renderDotPlusPng({ width, height, background, emblemScale, roundClip = false }) {
  const rgba = Buffer.alloc(width * height * 4);
  const cx = width / 2;
  const cy = height / 2;
  const minDim = Math.min(width, height);
  const scale = (minDim / 2) * emblemScale;
  const roundR = minDim / 2 - 0.5;

  const scaledDots = PLUS_DOTS.map((d) => ({
    px: cx + d.x * scale,
    py: cy + d.y * scale,
    pr: d.r * scale
  }));

  const pr = scaledDots[0].pr;
  // Tight crisp AA feather (~0.55px half-width for razor-sharp circle edges at every density)
  const aaHalf = Math.max(0.45, Math.min(0.85, minDim / 320));
  // Soft velvet glow radii relative to dot radius (matching --glow-hero-dots OLED feel)
  const tightHaloR = pr * 2.85;
  const velvetHaloR = pr * 6.2;
  // Keep adaptive foreground glow cleanly inside safe area
  const maxAllowedGlowR = background ? minDim * 0.49 : minDim * 0.36;

  for (let y = 0; y < height; y += 1) {
    const py = y + 0.5;
    for (let x = 0; x < width; x += 1) {
      const px = x + 0.5;
      const idx = (y * width + x) * 4;

      let maskAlpha = 1;
      if (roundClip) {
        const distCenter = Math.hypot(px - cx, py - cy);
        if (distCenter > roundR + 0.75) continue;
        maskAlpha =
          distCenter <= roundR - 0.75 ? 1 : Math.max(0, (roundR + 0.75 - distCenter) / 1.5);
      }

      // Compute exact dot coverage + velvet glow emitted strictly by the 9 dots
      let dotCov = 0;
      let glowField = 0;

      for (let i = 0; i < scaledDots.length; i += 1) {
        const d = scaledDots[i];
        const dist = Math.hypot(px - d.px, py - d.py);

        if (dist <= pr + aaHalf) {
          const cov =
            dist <= pr - aaHalf
              ? 1
              : Math.max(0, Math.min(1, (pr + aaHalf - dist) / (2 * aaHalf)));
          if (cov > dotCov) dotCov = cov;
        }

        if (dist < velvetHaloR) {
          // Broad velvet falloff from each dot
          const vt = 1 - dist / velvetHaloR;
          glowField += 0.068 * vt * vt * vt;
        }

        if (dist < tightHaloR) {
          // Subtle inner luminous edge hugging each dot
          const tt = 1 - dist / tightHaloR;
          glowField += 0.125 * tt * tt;
        }
      }

      // Smooth vignette clamp on transparent adaptive foreground so glow never clips on any mask
      let glowAlpha = 1 - Math.exp(-glowField);
      if (!background) {
        const distCenter = Math.hypot(px - cx, py - cy);
        if (distCenter >= maxAllowedGlowR) {
          glowAlpha = 0;
        } else if (distCenter > maxAllowedGlowR * 0.58) {
          const fade = 1 - (distCenter - maxAllowedGlowR * 0.58) / (maxAllowedGlowR * 0.42);
          glowAlpha *= fade * fade;
        }
      }
      glowAlpha = Math.min(0.4, glowAlpha);

      // Composite crisp white dot over white velvet glow over optional #000000 background
      const fgAlpha = Math.min(1, dotCov + glowAlpha * (1 - dotCov));

      if (background) {
        const outR = background[0] * (1 - fgAlpha) + 255 * fgAlpha;
        const outG = background[1] * (1 - fgAlpha) + 255 * fgAlpha;
        const outB = background[2] * (1 - fgAlpha) + 255 * fgAlpha;
        rgba[idx] = clampByte(outR);
        rgba[idx + 1] = clampByte(outG);
        rgba[idx + 2] = clampByte(outB);
        rgba[idx + 3] = clampByte(background[3] * maskAlpha);
      } else {
        if (fgAlpha <= 0.001) continue;
        rgba[idx] = 255;
        rgba[idx + 1] = 255;
        rgba[idx + 2] = 255;
        rgba[idx + 3] = clampByte(fgAlpha * 255 * maskAlpha);
      }
    }
  }

  return encodePng(width, height, rgba);
}

function circlePathD(cx, cy, r) {
  const fmt = (n) => Number(n.toFixed(3));
  return `M${fmt(cx - r)},${fmt(cy)}a${fmt(r)},${fmt(r)} 0 1,0 ${fmt(r * 2)},0a${fmt(r)},${fmt(r)} 0 1,0 ${fmt(-r * 2)},0Z`;
}

function buildNotificationVectorXml() {
  // 24dp x 24dp monochrome white circular-dot "+" (step 4.0, r = 1.56 = 0.39 * step)
  const step = 4.0;
  const r = step * DOT_RATIO;
  const paths = [];
  for (let row = 0; row < PLUS_BITMAP.length; row += 1) {
    for (let col = 0; col < PLUS_BITMAP[row].length; col += 1) {
      if (PLUS_BITMAP[row][col] === '#') {
        const cx = 12 + (col - 2) * step;
        const cy = 12 + (row - 2) * step;
        paths.push(`    <path android:fillColor="#FFFFFF" android:pathData="${circlePathD(cx, cy, r)}" />`);
      }
    }
  }
  return `<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="24dp"
    android:height="24dp"
    android:viewportWidth="24"
    android:viewportHeight="24">
${paths.join('\n')}
</vector>
`;
}

function buildMonochromeAdaptiveVectorXml() {
  // 108dp x 108dp adaptive monochrome icon matching ic_launcher_foreground safe-zone (emblemScale 0.44)
  const scale = (108 / 2) * 0.44;
  const step = scale / HALF_EXTENT_IN_STEPS;
  const r = step * DOT_RATIO;
  const paths = [];
  for (let row = 0; row < PLUS_BITMAP.length; row += 1) {
    for (let col = 0; col < PLUS_BITMAP[row].length; col += 1) {
      if (PLUS_BITMAP[row][col] === '#') {
        const cx = 54 + (col - 2) * step;
        const cy = 54 + (row - 2) * step;
        paths.push(`    <path android:fillColor="#FFFFFF" android:pathData="${circlePathD(cx, cy, r)}" />`);
      }
    }
  }
  return `<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="108dp"
    android:height="108dp"
    android:viewportWidth="108"
    android:viewportHeight="108">
${paths.join('\n')}
</vector>
`;
}

function buildWebIconSvg(size, cornerRadius, emblemScale) {
  const half = size / 2;
  const scale = half * emblemScale;
  const step = scale / HALF_EXTENT_IN_STEPS;
  const r = step * DOT_RATIO;
  const fmt = (n) => Number(n.toFixed(2));

  const glowCircles = [];
  const crispCircles = [];
  for (let row = 0; row < PLUS_BITMAP.length; row += 1) {
    for (let col = 0; col < PLUS_BITMAP[row].length; col += 1) {
      if (PLUS_BITMAP[row][col] === '#') {
        const cx = half + (col - 2) * step;
        const cy = half + (row - 2) * step;
        glowCircles.push(
          `    <circle cx="${fmt(cx)}" cy="${fmt(cy)}" r="${fmt(r * 3.1)}" fill="url(#dotVelvetGlow)"/>`
        );
        crispCircles.push(
          `    <circle cx="${fmt(cx)}" cy="${fmt(cy)}" r="${fmt(r)}" fill="#FFFFFF"/>`
        );
      }
    }
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" fill="none">
  <defs>
    <radialGradient id="dotVelvetGlow" cx="50%" cy="50%" r="50%">
      <stop offset="0%" stop-color="#FFFFFF" stop-opacity="0.22"/>
      <stop offset="48%" stop-color="#FFFFFF" stop-opacity="0.07"/>
      <stop offset="100%" stop-color="#FFFFFF" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="${size}" height="${size}" rx="${cornerRadius}" fill="#000000"/>
  <g>
${glowCircles.join('\n')}
  </g>
  <g>
${crispCircles.join('\n')}
  </g>
</svg>
`;
}

function writeFileEnsure(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, data);
}

function main() {
  if (!fs.existsSync(RES_DIR)) {
    throw new Error(`Android res directory not found at ${RES_DIR}`);
  }

  // Ensure pure OLED #000000 adaptive icon background
  writeFileEnsure(
    path.join(RES_DIR, 'values', 'ic_launcher_background.xml'),
    `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <color name="ic_launcher_background">#000000</color>
</resources>
`
  );

  // Monochrome notification icon (24dp) & adaptive monochrome icon (108dp)
  writeFileEnsure(path.join(RES_DIR, 'drawable', 'ic_stat_plus.xml'), buildNotificationVectorXml());
  writeFileEnsure(
    path.join(RES_DIR, 'drawable', 'ic_launcher_monochrome.xml'),
    buildMonochromeAdaptiveVectorXml()
  );

  const adaptiveXml = `<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@color/ic_launcher_background"/>
    <foreground android:drawable="@mipmap/ic_launcher_foreground"/>
    <monochrome android:drawable="@drawable/ic_launcher_monochrome"/>
</adaptive-icon>
`;
  writeFileEnsure(path.join(RES_DIR, 'mipmap-anydpi-v26', 'ic_launcher.xml'), adaptiveXml);
  writeFileEnsure(path.join(RES_DIR, 'mipmap-anydpi-v26', 'ic_launcher_round.xml'), adaptiveXml);

  const mipmapDensities = [
    { dir: 'mipmap-mdpi', legacy: 48, adaptive: 108 },
    { dir: 'mipmap-hdpi', legacy: 72, adaptive: 162 },
    { dir: 'mipmap-xhdpi', legacy: 96, adaptive: 216 },
    { dir: 'mipmap-xxhdpi', legacy: 144, adaptive: 324 },
    { dir: 'mipmap-xxxhdpi', legacy: 192, adaptive: 432 }
  ];

  for (const d of mipmapDensities) {
    const baseDir = path.join(RES_DIR, d.dir);

    // Adaptive foreground (transparent background, "+" centered in safe zone)
    writeFileEnsure(
      path.join(baseDir, 'ic_launcher_foreground.png'),
      renderDotPlusPng({
        width: d.adaptive,
        height: d.adaptive,
        background: null,
        emblemScale: 0.44
      })
    );

    // Legacy square launcher icon on pure #000000 OLED
    writeFileEnsure(
      path.join(baseDir, 'ic_launcher.png'),
      renderDotPlusPng({
        width: d.legacy,
        height: d.legacy,
        background: [0, 0, 0, 255],
        emblemScale: 0.6
      })
    );

    // Legacy round launcher icon on pure #000000 OLED
    writeFileEnsure(
      path.join(baseDir, 'ic_launcher_round.png'),
      renderDotPlusPng({
        width: d.legacy,
        height: d.legacy,
        background: [0, 0, 0, 255],
        emblemScale: 0.56,
        roundClip: true
      })
    );
  }

  // Android splash screens: pure #000000 with centered white dot-matrix "+"
  const splashTargets = [
    { dir: 'drawable', w: 512, h: 512, scale: 0.34 },
    { dir: 'drawable-port-mdpi', w: 320, h: 480, scale: 0.32 },
    { dir: 'drawable-port-hdpi', w: 480, h: 800, scale: 0.32 },
    { dir: 'drawable-port-xhdpi', w: 720, h: 1280, scale: 0.3 },
    { dir: 'drawable-port-xxhdpi', w: 960, h: 1600, scale: 0.28 },
    { dir: 'drawable-port-xxxhdpi', w: 1280, h: 1920, scale: 0.26 },
    { dir: 'drawable-land-mdpi', w: 480, h: 320, scale: 0.32 },
    { dir: 'drawable-land-hdpi', w: 800, h: 480, scale: 0.32 },
    { dir: 'drawable-land-xhdpi', w: 1280, h: 720, scale: 0.3 },
    { dir: 'drawable-land-xxhdpi', w: 1600, h: 960, scale: 0.28 },
    { dir: 'drawable-land-xxxhdpi', w: 1920, h: 1280, scale: 0.26 }
  ];

  for (const s of splashTargets) {
    writeFileEnsure(
      path.join(RES_DIR, s.dir, 'splash.png'),
      renderDotPlusPng({
        width: s.w,
        height: s.h,
        background: [0, 0, 0, 255],
        emblemScale: s.scale
      })
    );
  }

  // PWA / Web icons (SVG + high-res PNG + Apple Touch Icon)
  writeFileEnsure(path.join(PUBLIC_DIR, 'favicon.svg'), buildWebIconSvg(64, 18, 0.66));
  writeFileEnsure(path.join(PUBLIC_DIR, 'icons', 'icon-192.svg'), buildWebIconSvg(192, 48, 0.62));
  writeFileEnsure(path.join(PUBLIC_DIR, 'icons', 'icon-512.svg'), buildWebIconSvg(512, 128, 0.62));
  writeFileEnsure(
    path.join(PUBLIC_DIR, 'icons', 'icon-192.png'),
    renderDotPlusPng({
      width: 192,
      height: 192,
      background: [0, 0, 0, 255],
      emblemScale: 0.6
    })
  );
  writeFileEnsure(
    path.join(PUBLIC_DIR, 'icons', 'icon-512.png'),
    renderDotPlusPng({
      width: 512,
      height: 512,
      background: [0, 0, 0, 255],
      emblemScale: 0.6
    })
  );
  writeFileEnsure(
    path.join(PUBLIC_DIR, 'icons', 'apple-touch-icon.png'),
    renderDotPlusPng({
      width: 180,
      height: 180,
      background: [0, 0, 0, 255],
      emblemScale: 0.6
    })
  );

  console.log('Generated IncomeCheck v0.7.0 OLED dot-matrix "+" icons for Android & Web/PWA');
}

main();
