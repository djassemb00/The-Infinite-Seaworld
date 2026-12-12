/**
 * Bundles index.html + vendor/three.min.js + game.js into ONE portable file:
 *   infinite-seaworld.html   (works offline, no server needed — just open it)
 *
 * Usage: node build.js
 */
const fs = require('fs');
const path = require('path');

const root = __dirname;
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const three = fs.readFileSync(path.join(root, 'vendor', 'three.min.js'), 'utf8');
const game = fs.readFileSync(path.join(root, 'game.js'), 'utf8');

const inline = (src) => src.replace(/<\/script/gi, '<\\/script');

let out = html
  .replace(/<script src="vendor\/three\.min\.js[^"]*"><\/script>/, () => `<script>\n${inline(three)}\n</script>`)
  .replace(/<script src="game\.js[^"]*"><\/script>/, () => `<script>\n${inline(game)}\n</script>`);

out = out.replace(
  '<title>',
  '<!-- Built with build.js: single-file, fully offline build (Three.js r149, MIT) -->\n<title>'
);

const target = path.join(root, 'infinite-seaworld.html');
fs.writeFileSync(target, out);
console.log('wrote', target, (out.length / 1024).toFixed(0) + ' KB');
