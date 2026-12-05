import { renderFeatured, renderGroups, validateRegistry } from './registry.js';

const target = document.getElementById('tools');

try {
  const response = await fetch('./tools.json', { cache: 'no-cache' });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const registry = await response.json();
  const problems = validateRegistry(registry);
  if (problems.length > 0) throw new Error(problems.join('; '));
  // Both renderers escape every piece of text from tools.json.
  target.innerHTML = renderFeatured(registry) + renderGroups(registry);
} catch (error) {
  target.textContent = `Could not load the tool list (${error.message}).`;
}
