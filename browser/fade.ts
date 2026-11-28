/** Marks `node` with `data-overflowing`, and tips its full text, while its content overflows its width. */
export function installFade(node: HTMLElement): () => void {
  const update = () => {
    const overflowing = node.scrollWidth > node.clientWidth + 1;
    node.toggleAttribute('data-overflowing', overflowing);
    if (overflowing) node.dataset.appTip = node.textContent ?? '';
    else delete node.dataset.appTip;
  };
  const resize = new ResizeObserver(update);
  const content = new MutationObserver(update);
  resize.observe(node);
  content.observe(node, { childList: true, characterData: true, subtree: true });
  update();
  return () => {
    resize.disconnect();
    content.disconnect();
  };
}
