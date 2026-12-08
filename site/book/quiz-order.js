// Quiz answers are shuffled at show time. The story still stores which option is right
// by its place in the list. The page compares the words, so a shuffle cannot mark the
// wrong sentence correct.

export function shuffledOptions(options, answerIndex, random = Math.random) {
  const items = options.map((text, index) => ({ text, correct: index === answerIndex }));
  for (let i = items.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    const swap = items[i];
    items[i] = items[j];
    items[j] = swap;
  }
  return items;
}
