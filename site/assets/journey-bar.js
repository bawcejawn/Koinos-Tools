// Journeys (item 135): the small bar a tool page shows when it was opened as a step of a journey
// (?journey=<id>.<n>, made by the guided tour page). Started by shell.js only when that parameter is there.
// Text only (textContent), no network, nothing saved: Leave just drops the parameter.

import { JOURNEYS, journeyFromLink, stepHref, stepName } from '../lib/tools/site-tour/src/journeys.js';
import { TOOLS } from './site-map.js';

const make = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
};

/** Shows the bar above the page's tool. tool = the current tool (shell.js currentTool), or null. */
export function startJourneyBar(tool, search = location.search) {
  const found = journeyFromLink(new URLSearchParams(search).get('journey'), JOURNEYS);
  if (!found) return null;
  const { journey, index } = found;
  // The link must open the step's own tool page: never show a step on another page.
  const stepTool = TOOLS.find((t) => t.id === journey.steps[index].tool);
  if (!tool || !stepTool || stepTool.page !== tool.page) return null;
  const total = journey.steps.length;
  const bar = make('nav', 'journey-bar');
  bar.setAttribute('aria-label', `Journey: ${journey.title}`);
  const head = make('p', 'journey-head');
  head.append(make('strong', null, `${journey.icon} ${journey.title}`), ` · Step ${index + 1} of ${total}`);
  const progress = make('progress', 'journey-progress');
  progress.max = total;
  progress.value = index + 1;
  const what = make('p', 'journey-do', journey.steps[index].do);
  const actions = make('p', 'journey-actions');
  if (index > 0) {
    const back = make('a', 'button secondary', '← Back');
    back.href = stepHref(journey, index - 1, TOOLS);
    actions.append(back);
  }
  const next = make('a', 'button');
  if (index < total - 1) {
    next.textContent = `Next: ${stepName(journey, index + 1, TOOLS)} →`;
    next.href = stepHref(journey, index + 1, TOOLS);
  } else {
    next.textContent = 'Done: pick another journey';
    next.href = `../site-tour/?journey=${journey.id}&done=1`;
  }
  const leave = make('a', 'journey-leave', 'Leave journey');
  const url = new URL(location.href);
  url.searchParams.delete('journey');
  leave.href = url.pathname + url.search + url.hash;
  actions.append(next, leave);
  bar.append(head, progress, what, actions);
  const main = document.querySelector('body > main');
  if (!main) return null;
  main.prepend(bar);
  return bar;
}
