/**
 * Unified Test Runner (Phases 1–4)
 * Run: npm test
 */

const path = require('path');
const { spawnSync } = require('child_process');

const suites = [
    'test-phase1-security.js',
    'test-phase2-integrity.js',
    'test-phase3-accounting.js',
    'test-phase4-scale.js',
    'test-phase5-readiness.js'
];

console.log('=======================================================');
console.log('  MAM Production Readiness Test Suite (Phases 1 - 5)');
console.log('=======================================================\n');

for (const file of suites) {
    const fullPath = path.join(__dirname, file);
    const res = spawnSync(process.execPath, [fullPath], {
        cwd: path.join(__dirname, '..'),
        stdio: 'inherit'
    });
    if (res.status !== 0) {
        console.error(`\n[FAILED] Suite ${file} exited with code ${res.status}`);
        process.exit(res.status || 1);
    }
    console.log('');
}

console.log('=======================================================');
console.log('  ALL 5 PHASE TEST SUITES PASSED 100%!');
console.log('=======================================================');
