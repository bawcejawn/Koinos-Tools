// Writes site/code-cookbook/recipes.json from recipes/recipes.js. `--check` fails when the file is out of date.
//   npm run code-cookbook            (after changing a recipe; commit the result)
//   npm run code-cookbook -- --check
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseRecipes, toFile } from '../src/code-cookbook.js';

const SOURCE = fileURLToPath(new URL('../recipes/recipes.js', import.meta.url));
export const OUT = fileURLToPath(new URL('../../../site/code-cookbook/recipes.json', import.meta.url));
export const render = () => `${JSON.stringify(toFile(parseRecipes(readFileSync(SOURCE, 'utf8'))), null, 2)}\n`;

if (fileURLToPath(import.meta.url) === process.argv[1]) {
  const text = render();
  if (process.argv.includes('--check')) {
    if (readFileSync(OUT, 'utf8') !== text) {
      console.error('site/code-cookbook/recipes.json is out of date: run npm run code-cookbook');
      process.exit(1);
    }
    console.log('recipes.json is up to date');
  } else {
    writeFileSync(OUT, text);
    console.log(`Wrote ${JSON.parse(text).recipes.length} recipes to site/code-cookbook/recipes.json`);
  }
}
