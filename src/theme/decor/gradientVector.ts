/**
 * Converts a CSS-style gradient angle (0 = bottom-to-top, 90 = left-to-right,
 * 135 = top-left to bottom-right) into SVG `x1/y1/x2/y2` fractions of the
 * shape's bounding box, so a gradient reads the same in Figma, CSS and here.
 */
export const gradientVector = (angle: number) => {
  const rad = ((angle - 90) * Math.PI) / 180;
  const dx = Math.cos(rad) / 2;
  const dy = Math.sin(rad) / 2;
  /** Rounds to three decimal places. */
  const round = (n: number) => Math.round(n * 1000) / 1000;
  return {
    x1: round(0.5 - dx),
    y1: round(0.5 - dy),
    x2: round(0.5 + dx),
    y2: round(0.5 + dy),
  };
};
