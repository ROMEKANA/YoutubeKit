export const landscapeAspectRatio = {
  min: 1,
  max: 10,
  step: 0.1,
  initial: 2.2,
};

// 古い保存データには実機で全体が見え始めた比率を適用する。
export function restoreLandscapeAspectRatio(value: unknown) {
  const { min, max, initial } = landscapeAspectRatio;
  return typeof value === "number" && value >= min && value <= max
    ? Math.round(value * 10) / 10
    : initial;
}

// 最大化はセーフエリア内に収め、通常の横画面は現在の高さを基準に幅だけ変える。
export function appPlayerDimensions(
  current: { width: number; height: number },
  ratio: number,
  landscape: boolean,
  maximizedArea?: { width: number; height: number },
) {
  if (maximizedArea) {
    const width = Math.max(200, Math.floor(maximizedArea.width));
    const height = Math.max(200, Math.floor(maximizedArea.height));
    return {
      width,
      height: landscape
        ? height
        : Math.min(height, Math.max(200, Math.floor((width * 9) / 16))),
    };
  }
  return landscape
    ? {
        width: Math.max(200, Math.round(current.height * ratio)),
        height: current.height,
      }
    : current;
}
