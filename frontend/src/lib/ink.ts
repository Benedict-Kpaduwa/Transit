/** How bright a "#rrggbb" colour looks, from 0 to 1 (WCAG relative luminance). */
export function luminance(color: string): number {
  const hex = /^#?([0-9a-f]{6})$/i.exec(color.trim())?.[1];
  if (!hex) return 0;
  const [r, g, b] = [0, 2, 4].map((i) => {
    const part = parseInt(hex.slice(i, i + 2), 16) / 255;
    return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/**
 * Black or white, whichever reads better on a route's colour. The better of
 * the two always has a contrast of at least 4.5 to 1, whatever the colour.
 */
export const inkOn = (color: string) => (luminance(color) > 0.179 ? "#000000" : "#ffffff");
