'use strict';
const {assign} = require('../src/historyRecovery');
const fs = require('node:fs');
if (require.main === module) {
  const [, , root, selection, flag] = process.argv;
  console.log(assign(root, JSON.parse(fs.readFileSync(selection)), flag === '--apply'));
}
module.exports = assign;
