/**
 * Pure TypeScript deterministic Code128-B barcode encoder producing crisp
 * scalable SVG bars for 38x25mm thermal barcode rolls & A4 24-up sticker sheets.
 * Supports ASCII characters 32..126 cleanly without external native libraries.
 */

// Code 128 patterns (indices 0..106): each string has 6 bar/space module widths (stop = 7)
const CODE128_PATTERNS: readonly string[] = [
  "212222", "222122", "222221", "121223", "121322", "131222", "122213", "122312",
  "132212", "221213", "221312", "231212", "112232", "122132", "122231", "113222",
  "123122", "123221", "223211", "221132", "221231", "213212", "223112", "312131",
  "311222", "321122", "321221", "312212", "322112", "322211", "212123", "212321",
  "232121", "111323", "131123", "131321", "112313", "132113", "132311", "211313",
  "231113", "231311", "112133", "112331", "132131", "113123", "113321", "133121",
  "313121", "211331", "231131", "213113", "213311", "213131", "311123", "311321",
  "331121", "312113", "312311", "332111", "314111", "221411", "431111", "111224",
  "111422", "121124", "121421", "141122", "141221", "112214", "112412", "122114",
  "122411", "142112", "142211", "241211", "221114", "413111", "241112", "134111",
  "111242", "121142", "121241", "114212", "124112", "124211", "411212", "421112",
  "421211", "212141", "214121", "412121", "111143", "111341", "131141", "114113",
  "114311", "411113", "411311", "113141", "114131", "311141", "411131", "211412",
  "211214", "211232", "2331112",
];

const START_B = 104;
const STOP_CODE = 106;

export interface Code128SvgResult {
  codeValue: string;
  totalModules: number;
  bars: Array<{ x: number; width: number }>;
  svg: string;
}

export function encodeCode128B(rawText: string): Code128SvgResult {
  const sanitized = rawText.replace(/[^\x20-\x7e]/g, "").trim() || "KIRANAOS";
  const codes: number[] = [START_B];
  let checksum = START_B;

  for (let i = 0; i < sanitized.length; i++) {
    const code = sanitized.charCodeAt(i) - 32;
    codes.push(code);
    checksum += code * (i + 1);
  }
  codes.push(checksum % 103);
  codes.push(STOP_CODE);

  const quietModules = 10;
  let cursor = quietModules;
  const bars: Array<{ x: number; width: number }> = [];

  for (const sym of codes) {
    const pattern = CODE128_PATTERNS[sym]!;
    for (let i = 0; i < pattern.length; i++) {
      const width = Number(pattern[i]);
      if (i % 2 === 0) {
        bars.push({ x: cursor, width });
      }
      cursor += width;
    }
  }

  const totalModules = cursor + quietModules;
  const height = 44;
  const rects = bars
    .map((b) => `<rect x="${b.x}" y="0" width="${b.width}" height="${height}" fill="#172B4D" />`)
    .join("");

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${totalModules} ${height}" shape-rendering="crispEdges" role="img" aria-label="Barcode ${sanitized}">${rects}</svg>`;

  return {
    codeValue: sanitized,
    totalModules,
    bars,
    svg,
  };
}
