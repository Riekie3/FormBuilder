export type DropSide = "before" | "after";

// Full-width cards stack vertically, so the top/bottom half decides. Narrower
// cards can sit side by side, so there the left/right half decides.
export function dropSide(
  rect: { left: number; top: number; width: number; height: number },
  pointer: { x: number; y: number },
  fullWidth: boolean,
): DropSide {
  const past = fullWidth ? pointer.y - rect.top > rect.height / 2 : pointer.x - rect.left > rect.width / 2;
  return past ? "after" : "before";
}
