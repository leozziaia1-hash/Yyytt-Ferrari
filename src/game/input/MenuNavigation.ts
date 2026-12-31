import { Key, ProController } from './ProController';

export function clearSelection() {
  document.querySelector('[data-pad-focus]')?.removeAttribute('data-pad-focus');
}

const center = (el: HTMLElement) => {
  const box = el.getBoundingClientRect();
  return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
};

// Rectangles follow both landscape and portrait layouts. L/R also let the
// player step through all items in document order, including scrollable lists.
function neighbor(items: HTMLElement[], current: HTMLElement, direction: number) {
  const origin = center(current);
  const horizontal = direction === Key.Left || direction === Key.Right;
  const sign = direction === Key.Left || direction === Key.Up ? -1 : 1;
  let closest = current,
    best = Infinity;
  for (const item of items) {
    const p = center(item);
    const dx = p.x - origin.x,
      dy = p.y - origin.y;
    const forward = sign * (horizontal ? dx : dy),
      side = Math.abs(horizontal ? dy : dx);
    if (forward < 3) continue;
    const score = forward + side * 2 + (side * side) / forward;
    if (score < best) {
      best = score;
      closest = item;
    }
  }
  return closest;
}

export function navigate(pad: ProController) {
  const { pressed, direction } = pad;
  if (!direction && !(pressed & (Key.A | Key.B | Key.Plus | Key.L | Key.R))) return;
  const scope =
    document.querySelector<HTMLDialogElement>('dialog[open]') ??
    Array.from(document.querySelectorAll<HTMLElement>('[data-pad-scope]')).at(-1);
  if (!scope) return;
  const items = Array.from(
    scope.querySelectorAll<HTMLElement>('button,[data-pad-item],input:not([type=hidden]):not([type=file])')
  ).filter(
    (el) =>
      !el.matches(':disabled') && el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden'
  );
  if (pressed & Key.B) {
    items.find((el) => el.hasAttribute('data-pad-back'))?.click();
    return;
  }
  if (!items.length) return;
  let item =
    items.find((el) => el.hasAttribute('data-pad-focus')) ??
    items.find((el) => el.hasAttribute('data-pad-start')) ??
    items.find((el) => el.getAttribute('aria-pressed') === 'true') ??
    items[0];
  if (pressed & (Key.L | Key.R)) {
    item = items[(items.indexOf(item) + (pressed & Key.L ? -1 : 1) + items.length) % items.length];
  } else if (direction) {
    if (
      item instanceof HTMLInputElement &&
      item.type === 'range' &&
      (direction === Key.Left || direction === Key.Right)
    ) {
      if (direction === Key.Left) item.stepDown();
      else item.stepUp();
      item.dispatchEvent(new Event('input', { bubbles: true }));
    } else item = neighbor(items, item, direction);
  }
  clearSelection();
  item.dataset.padFocus = '';
  item.focus({ preventScroll: true });
  item.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  if (pressed & (Key.A | Key.Plus)) item.click();
}
