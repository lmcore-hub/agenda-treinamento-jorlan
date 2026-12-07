const fs = require('node:fs');
const path = require('node:path');
function examSource() {
  return fs.readFileSync(path.join(__dirname, '../../assets/js/training-exams.js'), 'utf8');
}
function examCore() {
  return examSource()
    .replace(/^\(function \(\) \{\n/, '')
    .replace(/\n\}\)\(\);\s*$/, '')
    .replace(/\/\* TRAINING_EXAMS_AUTOSTART \*\/[\s\S]*?\/\* END_TRAINING_EXAMS_AUTOSTART \*\//, '');
}
module.exports = { examSource, examCore };
