const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const files = [
  'main.js',
  'preload.js',
  ...['renderer', 'src'].flatMap((dir) =>
    fs
      .readdirSync(path.join(root, dir))
      .filter((f) => /\.(html|js)$/.test(f))
      .map((f) => dir + '/' + f)
  )
];
for (const file of files) {
  const target = path.join(root, file);
  const text = fs.readFileSync(target, 'utf8');
  if (file.endsWith('.html')) {
    for (const [, ref] of text.matchAll(/<(?:link|script|img)\b[^>]*?\b(?:href|src)="([^"]+)"/g)) {
      if (!ref.includes(':')) fs.accessSync(path.resolve(path.dirname(target), ref));
    }
  } else {
    for (const [, name] of text.matchAll(/require\(['"](\.[^'"]+)['"]\)/g)) {
      require.resolve(path.resolve(path.dirname(target), name));
    }
  }
}
for (const view of ['index', 'settings', 'kanban', 'timesheet', 'nag', 'pet', 'checkpointReview']) {
  fs.accessSync(path.join(root, 'renderer', view + '.html'));
}
const preload = fs.readFileSync(path.join(root, 'preload.js'), 'utf8');
for (const file of files.filter((f) => f.startsWith('renderer/') && f.endsWith('.js'))) {
  for (const [, method] of fs
    .readFileSync(path.join(root, file), 'utf8')
    .matchAll(/window\.api\.(\w+)/g)) {
    if (!preload.includes(method + ':')) throw Error(file + ' needs preload method ' + method);
  }
}
console.log('Local imports, views, resources and renderer bridge names present');
