const TRAILING_CURRENCY_RE = /\s[₽$€₸₴£]$/;

export function getDotDisplayNumericEnd(display: string): number {
  return TRAILING_CURRENCY_RE.test(display) ? display.length - 2 : display.length;
}

export function formatDotInputDisplay(raw: string, currencySymbol = '₽'): string {
  const cleaned = raw.replace(/\s+/g, '').replace(',', '.');
  if (!cleaned) return `0 ${currencySymbol}`;
  const hasDot = cleaned.includes('.');
  const [intRaw, fracRaw = ''] = cleaned.split('.');
  const intDigits = intRaw.replace(/\D/g, '').replace(/^0+(?=\d)/, '') || '0';
  const groupedInt = intDigits.replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  if (hasDot) {
    const fracDigits = fracRaw.replace(/\D/g, '').slice(0, 2);
    return `${groupedInt}.${fracDigits} ${currencySymbol}`;
  }
  return `${groupedInt} ${currencySymbol}`;
}

/**
 * Maps an `<input>` selectionStart inside raw numeric text (e.g. `"7000"`)
 * to the exact character boundary index inside formatted DotMatrix text (e.g. `"7 000 ₽"` or `"7 000 $"`),
 * accounting for inserted thousands spaces and the trailing `" <symbol>"`.
 */
export function mapRawCaretToDisplayIndex(
  raw: string,
  rawSelectionStart: number | null | undefined,
  formattedText?: string,
  currencySymbol = '₽'
): number {
  const display = formattedText ?? formatDotInputDisplay(raw, currencySymbol);
  const numericEnd = getDotDisplayNumericEnd(display);
  const compact = raw.replace(/\s+/g, '').replace(',', '.');
  if (!compact) return 0;

  const clampedRawPos = Math.min(
    raw.length,
    Math.max(0, rawSelectionStart ?? raw.length)
  );

  // Count how many leading zeros before digits were stripped in formatDotInputDisplay
  const [intRaw] = compact.split('.');
  const digitsBeforeDot = intRaw.replace(/\D/g, '');
  const strippedLeadingZeros =
    digitsBeforeDot.length > 1
      ? digitsBeforeDot.length - (digitsBeforeDot.replace(/^0+(?=\d)/, '') || '0').length
      : 0;

  // Count meaningful characters (digits & first dot) in raw[0..clampedRawPos)
  let rawMeaningful = 0;
  let seenDot = false;
  let seenFracDigits = 0;
  let leadingZerosRemaining = strippedLeadingZeros;
  for (let i = 0; i < clampedRawPos; i += 1) {
    const ch = raw[i];
    if (ch >= '0' && ch <= '9') {
      if (!seenDot && leadingZerosRemaining > 0 && ch === '0') {
        leadingZerosRemaining -= 1;
        continue;
      }
      if (seenDot) {
        if (seenFracDigits >= 2) continue;
        seenFracDigits += 1;
      }
      rawMeaningful += 1;
    } else if ((ch === '.' || ch === ',') && !seenDot) {
      seenDot = true;
      // If user typed leading "." (e.g. ".5"), display prepended "0" before "."
      if (digitsBeforeDot.length === 0) {
        rawMeaningful += 1;
      }
      rawMeaningful += 1;
    }
  }

  if (rawMeaningful === 0) return 0;

  let passed = 0;
  for (let i = 0; i < numericEnd; i += 1) {
    const ch = display[i];
    if (ch === ' ' || ch === '\u00A0' || ch === '\u202F') continue;
    passed += 1;
    if (passed === rawMeaningful) {
      return i + 1;
    }
  }
  return numericEnd;
}

/**
 * Inverse mapping: converts a tapped character boundary index in formatted text
 * back to the corresponding index in the raw `<input>` string.
 */
export function mapDisplayIndexToRawIndex(
  raw: string,
  displayIndex: number,
  formattedText?: string,
  currencySymbol = '₽'
): number {
  const display = formattedText ?? formatDotInputDisplay(raw, currencySymbol);
  const numericEnd = getDotDisplayNumericEnd(display);
  const clampedDisp = Math.min(numericEnd, Math.max(0, displayIndex));
  if (!raw.trim()) return 0;

  let targetMeaningful = 0;
  for (let i = 0; i < clampedDisp; i += 1) {
    const ch = display[i];
    if (ch !== ' ' && ch !== '\u00A0' && ch !== '\u202F') {
      targetMeaningful += 1;
    }
  }

  if (targetMeaningful === 0) return 0;

  let passed = 0;
  let seenDot = false;
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    if ((ch >= '0' && ch <= '9') || ((ch === '.' || ch === ',') && !seenDot)) {
      if (ch === '.' || ch === ',') seenDot = true;
      passed += 1;
      if (passed === targetMeaningful) {
        return i + 1;
      }
    }
  }
  return raw.length;
}
