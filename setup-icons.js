const fs = require('fs');
const path = require('path');

const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M/wHwAEgwJ/l9Q9WQAAAABJRU5ErkJggg==',
  'base64'
);
fs.writeFileSync(path.join(__dirname, 'icon.png'), png);
console.log('Wrote icon.png');
