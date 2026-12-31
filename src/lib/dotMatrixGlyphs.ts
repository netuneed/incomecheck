const STEP = 10;
const CHAR_GAP = 14;
const SPACE_WIDTH = 26;
const GLYPH_ROWS = 7;

// Crisp 7-row circular dot-matrix glyphs matching Aura Dark v6 & v0.9.7 currencies
export const DOT_GLYPHS: Record<string, readonly string[]> = {
  '0': [
    '.###.',
    '#...#',
    '#...#',
    '#...#',
    '#...#',
    '#...#',
    '.###.'
  ],
  '1': [
    '.#.',
    '##.',
    '.#.',
    '.#.',
    '.#.',
    '.#.',
    '###'
  ],
  '2': [
    '.###.',
    '#...#',
    '....#',
    '...#.',
    '..#..',
    '.#...',
    '#####'
  ],
  '3': [
    '.###.',
    '#...#',
    '....#',
    '..##.',
    '....#',
    '#...#',
    '.###.'
  ],
  '4': [
    '...#.',
    '..##.',
    '.#.#.',
    '#..#.',
    '#####',
    '...#.',
    '...#.'
  ],
  '5': [
    '#####',
    '#....',
    '####.',
    '....#',
    '....#',
    '#...#',
    '.###.'
  ],
  '6': [
    '.###.',
    '#...#',
    '#....',
    '####.',
    '#...#',
    '#...#',
    '.###.'
  ],
  '7': [
    '#####',
    '....#',
    '...#.',
    '..#..',
    '.#...',
    '.#...',
    '.#...'
  ],
  '8': [
    '.###.',
    '#...#',
    '#...#',
    '.###.',
    '#...#',
    '#...#',
    '.###.'
  ],
  '9': [
    '.###.',
    '#...#',
    '#...#',
    '.####',
    '....#',
    '#...#',
    '.###.'
  ],
  '+': [
    '.....',
    '..#..',
    '..#..',
    '#####',
    '..#..',
    '..#..',
    '.....'
  ],
  '-': [
    '....',
    '....',
    '....',
    '####',
    '....',
    '....',
    '....'
  ],
  '₽': [
    '.###.',
    '.#..#',
    '.#..#',
    '####.',
    '.#...',
    '####.',
    '.#...'
  ],
  '$': [
    '..#..',
    '.####',
    '#.#..',
    '.###.',
    '..#.#',
    '####.',
    '..#..'
  ],
  '€': [
    '..###',
    '.#...',
    '####.',
    '#....',
    '####.',
    '.#...',
    '..###'
  ],
  '£': [
    '..##.',
    '.#..#',
    '.#...',
    '####.',
    '.#...',
    '.#...',
    '#####'
  ],
  '₸': [
    '#####',
    '.....',
    '#####',
    '..#..',
    '..#..',
    '..#..',
    '..#..'
  ],
  '₴': [
    '.###.',
    '....#',
    '#####',
    '..#..',
    '#####',
    '#....',
    '.###.'
  ],
  '.': [
    '.',
    '.',
    '.',
    '.',
    '.',
    '.',
    '#'
  ],
  ',': [
    '..',
    '..',
    '..',
    '..',
    '..',
    '.#',
    '#.'
  ],
  'I': [
    '###',
    '.#.',
    '.#.',
    '.#.',
    '.#.',
    '.#.',
    '###'
  ],
  'C': [
    '.###.',
    '#...#',
    '#....',
    '#....',
    '#....',
    '#...#',
    '.###.'
  ],
  'n': [
    '....',
    '....',
    '###.',
    '#..#',
    '#..#',
    '#..#',
    '#..#'
  ],
  'c': [
    '....',
    '....',
    '.###',
    '#...',
    '#...',
    '#...',
    '.###'
  ],
  'o': [
    '....',
    '....',
    '.##.',
    '#..#',
    '#..#',
    '#..#',
    '.##'
  ],
  'm': [
    '.....',
    '.....',
    '##.##',
    '#.#.#',
    '#.#.#',
    '#...#',
    '#...#'
  ],
  'e': [
    '....',
    '....',
    '.##.',
    '#..#',
    '####',
    '#...',
    '.###'
  ],
  'h': [
    '#...',
    '#...',
    '###.',
    '#..#',
    '#..#',
    '#..#',
    '#..#'
  ],
  'k': [
    '#...',
    '#...',
    '#..#',
    '#.#.',
    '##..',
    '#.#.',
    '#..#'
  ]
};

export interface DotPoint {
  cx: number;
  cy: number;
}

export interface DotMatrixLayout {
  dots: DotPoint[];
  width: number;
  height: number;
  charBoundaries: number[];
}

export function layoutDotMatrix(text: string): DotMatrixLayout {
  const dots: DotPoint[] = [];
  const charBoundaries: number[] = [];
  let cursorX = 4;
  const padY = 4;
  let hasGlyph = false;

  for (let idx = 0; idx < text.length; idx += 1) {
    const ch = text[idx];
    if (ch === ' ' || ch === '\u00A0' || ch === '\u202F') {
      charBoundaries.push(cursorX + 4);
      cursorX += SPACE_WIDTH;
      hasGlyph = false;
      continue;
    }

    const bitmap = DOT_GLYPHS[ch];
    if (!bitmap) {
      charBoundaries.push(cursorX);
      cursorX += SPACE_WIDTH * 0.7;
      hasGlyph = false;
      continue;
    }

    if (hasGlyph) {
      cursorX += CHAR_GAP;
    }

    charBoundaries.push(cursorX - (hasGlyph ? CHAR_GAP * 0.48 : 3));

    const cols = bitmap[0]?.length ?? 5;
    for (let row = 0; row < bitmap.length; row += 1) {
      const line = bitmap[row];
      for (let col = 0; col < line.length; col += 1) {
        if (line[col] === '#') {
          dots.push({
            cx: cursorX + col * STEP + STEP / 2,
            cy: padY + row * STEP + STEP / 2
          });
        }
      }
    }

    cursorX += cols * STEP;
    hasGlyph = true;
  }

  charBoundaries.push(cursorX + 3);

  return {
    dots,
    width: Math.max(10, cursorX + 4),
    height: GLYPH_ROWS * STEP + padY * 2,
    charBoundaries
  };
}

export function formatDotAmount(value: number, currencySymbol = '₽'): string {
  const rounded = Math.round(value);
  const absStr = Math.abs(rounded)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  const prefix = rounded > 0 ? '+' : rounded < 0 ? '-' : '';
  return `${prefix}${absStr} ${currencySymbol}`;
}
