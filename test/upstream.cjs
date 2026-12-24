const assert = require('node:assert/strict');
const fs = require('node:fs');
const read = path => fs.readFileSync(path, 'utf8').replace(/\r\n/g, '\n');
const nav = read('upstream/src/navigation.tsx');
assert.deepEqual([...nav.matchAll(/<Tabs.Screen\s+name="(\w+)"/g)].map(m=>m[1]), ['Items','Craft','Monitor','Chat','Settings']);
const generated = read('horizon/MainTabs.tsx');
assert.ok(generated.includes(nav.slice(nav.indexOf('    <Tabs.Navigator'), nav.indexOf('export default function RootNavigator')).trim()));
assert.doesNotMatch(generated, /useConfig|openStream|\.\.\/upstream\/src\/net/);
console.log('PASS  上游五栏结构和样式一致');
