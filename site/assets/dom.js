// el(tag, props, ...children): makes an element. Shared by every tool page.
// Text only: 'text' sets textContent, every other prop is an attribute (never innerHTML), so
// chain or user data passed in is never turned into HTML. Children that are null, undefined or
// false are skipped, so `cond && el(...)` works.
export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key === 'class') node.className = value;
    else if (key === 'text') node.textContent = value;
    else node.setAttribute(key, value);
  }
  for (const child of children) if (child !== null && child !== undefined && child !== false) node.append(child);
  return node;
}
