// Starter app: the page. It builds the copy-paste command and lists the template's files. No network,
// no wallet. Everything shown is text (textContent), never HTML.

import { FILES, cleanFolder, getCommand } from '../lib/tools/starter-app/src/starter-app.js';

const $ = (id) => document.getElementById(id);

function update() {
  try {
    cleanFolder($('folder').value);
    $('command').textContent = getCommand($('folder').value);
    $('command-unix').textContent = getCommand($('folder').value, { windows: false });
    $('folder-status').textContent = '';
    $('folder-status').className = 'result';
  } catch (e) {
    // No line to copy until the name is fixed, so an old one is never copied by mistake.
    $('command').textContent = '';
    $('command-unix').textContent = '';
    $('folder-status').textContent = e.message;
    $('folder-status').className = 'result bad';
  }
}

for (const f of FILES) {
  const li = document.createElement('li');
  const name = document.createElement('code');
  name.textContent = f.name;
  li.append(name, ` ${f.what}`);
  $('files').append(li);
}
$('folder').addEventListener('input', update);
update();
