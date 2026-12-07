const fs = require('fs');
const p = 'E:/QA-develop/temp_cleanup2.js';
if (fs.existsSync(p)) fs.unlinkSync(p);
console.log('CLEANED');
