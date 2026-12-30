/** A single transient inspector, independent of tool and paper selection. */
export function inspectors() {
  const triggers = Array.from(
    document.querySelectorAll<HTMLButtonElement>('button[aria-controls]'),
  ).filter((b) =>
    document.getElementById(b.getAttribute('aria-controls') ?? '')?.classList.contains('popup'),
  );
  let shown: HTMLButtonElement | undefined;
  function set(b: HTMLButtonElement, open: boolean) {
    const target = document.getElementById(b.getAttribute('aria-controls') ?? '');
    if (target) target.hidden = !open;
    b.setAttribute('aria-expanded', String(open));
  }
  function close() {
    if (!shown) return false;
    set(shown, false);
    shown = undefined;
    return true;
  }
  for (const button of triggers) {
    set(button, false);
    button.onclick = () => {
      const wasOpen = shown === button;
      close();
      if (!wasOpen) {
        shown = button;
        set(button, true);
      }
    };
  }
  document.addEventListener('pointerdown', (e) => {
    if (e.target instanceof Element && !e.target.closest('.popup') && !shown?.contains(e.target))
      close();
  });
  return close;
}
