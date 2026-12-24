function clampBounds(bounds, workArea) {
  const width = Math.min(Math.max(1, Number(bounds?.width) || 1), workArea.width);
  const height = Math.min(Math.max(1, Number(bounds?.height) || 1), workArea.height);
  const minX = workArea.x;
  const minY = workArea.y;
  const maxX = workArea.x + workArea.width - width;
  const maxY = workArea.y + workArea.height - height;
  return {
    x: Math.round(Math.min(maxX, Math.max(minX, Number(bounds?.x) || minX))),
    y: Math.round(Math.min(maxY, Math.max(minY, Number(bounds?.y) || minY))),
    width: Math.round(width),
    height: Math.round(height)
  };
}

function visibleArea(bounds, workArea) {
  const left = Math.max(bounds.x, workArea.x);
  const top = Math.max(bounds.y, workArea.y);
  const right = Math.min(bounds.x + bounds.width, workArea.x + workArea.width);
  const bottom = Math.min(bounds.y + bounds.height, workArea.y + workArea.height);
  return Math.max(0, right - left) * Math.max(0, bottom - top);
}

function getAnchoredNagBounds(petBounds, workArea, size = {}, gap = 12) {
  const width = Math.min(Number(size.width) || 700, workArea.width);
  const height = Math.min(Number(size.height) || 560, workArea.height);
  const pet = clampBounds(petBounds, workArea);
  const candidates = [
    { corner: 'top-left', x: pet.x - width - gap, y: pet.y - height - gap },
    { corner: 'top-right', x: pet.x + pet.width + gap, y: pet.y - height - gap },
    { corner: 'bottom-left', x: pet.x - width - gap, y: pet.y + pet.height + gap },
    { corner: 'bottom-right', x: pet.x + pet.width + gap, y: pet.y + pet.height + gap }
  ].map((candidate) => {
    const raw = { ...candidate, width, height };
    const clamped = clampBounds(raw, workArea);
    const clampDistance = Math.abs(raw.x - clamped.x) + Math.abs(raw.y - clamped.y);
    return {
      ...candidate,
      width,
      height,
      visibleArea: visibleArea(raw, workArea),
      clampDistance,
      clamped
    };
  });

  candidates.sort((a, b) => (
    b.visibleArea - a.visibleArea
    || a.clampDistance - b.clampDistance
  ));
  return { ...candidates[0].clamped, corner: candidates[0].corner };
}

// Keep the picker beside the visible sprite, not beside the much larger
// transparent hover panel. Fall back above/below on narrow displays.
function besideMascot(pet, area, size, gap = 6) {
  const left = pet.x - area.x - gap;
  const right = area.x + area.width - pet.x - pet.width - gap;
  if (Math.max(left, right) < Math.min(size.width, 340)) {
    return getAnchoredNagBounds(pet, area, size, gap);
  }
  const width = Math.min(size.width, Math.max(left, right));
  const onLeft = left >= right;
  const bounds = clampBounds({
    x: onLeft ? pet.x - width - gap : pet.x + pet.width + gap,
    y: pet.y + pet.height - size.height,
    width, height: size.height
  }, area);
  return { ...bounds, corner: onLeft ? 'left' : 'right' };
}

module.exports = {
  besideMascot,
  clampBounds,
  getAnchoredNagBounds
};
