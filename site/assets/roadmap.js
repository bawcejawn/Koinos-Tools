import { renderRoadmap, validateRegistry, visibleIds } from './registry.js';

const target = document.getElementById('roadmap');

function applyFilter(registry, filter) {
  const show = new Set(visibleIds(registry, filter));
  for (const button of target.querySelectorAll('[data-filter]')) {
    button.setAttribute('aria-pressed', String(button.dataset.filter === filter));
  }
  for (const step of target.querySelectorAll('.step')) {
    step.hidden = !show.has(step.dataset.id);
  }
}

try {
  const response = await fetch('../tools.json', { cache: 'no-cache' });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const registry = await response.json();
  const problems = validateRegistry(registry);
  if (problems.length > 0) throw new Error(problems.join('; '));
  target.innerHTML = renderRoadmap(registry);
  target.addEventListener('click', (event) => {
    const button = event.target.closest('[data-filter]');
    if (button) applyFilter(registry, button.dataset.filter);
  });
} catch (error) {
  target.textContent = `Could not load the roadmap (${error.message}).`;
}
