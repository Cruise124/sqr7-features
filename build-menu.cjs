/* Extract UI metadata without executing any of the input Lua code. */
const fs = require('node:fs');
const path = require('node:path');
const cp = require('node:child_process');
const crypto = require('node:crypto');

if (process.argv[2] === '--serve') {
  const http = require('node:http');
  const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml' };
  http.createServer((request, response) => {
    try {
      const pathname = decodeURIComponent(new URL(request.url, 'http://127.0.0.1').pathname);
      if (pathname.split('/').some(part => part.startsWith('.'))) { response.writeHead(403); response.end(); return; }
      const filename = path.resolve(__dirname, '.' + (pathname === '/' ? '/index.html' : pathname));
      if (!filename.startsWith(__dirname + path.sep)) { response.writeHead(403); response.end(); return; }
      fs.readFile(filename, (error, content) => {
        if (error) { response.writeHead(404); response.end('Not found'); return; }
        response.writeHead(200, { 'Content-Type': mime[path.extname(filename)] || 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }); response.end(content);
      });
    } catch { response.writeHead(400); response.end('Bad request'); }
  }).listen(4173, '127.0.0.1', () => console.log('Sqr7 preview: http://127.0.0.1:4173'));
  return;
}

const sourcePath = path.resolve(process.argv[2] || path.join(__dirname, '../REM/SQR7 РЕМ.txt'));
const astExe = path.resolve(process.argv[3] || path.join(__dirname, '../.tools/luau/luau-ast.exe'));
// Some Luau Windows releases require an ASCII/8.3 path.
let inputPath = sourcePath;
if (process.platform === 'win32' && /[^\x00-\x7f]/.test(inputPath)) {
  const command = 'for %I in ("' + inputPath + '") do @echo %~sI';
  const short = cp.spawnSync('cmd.exe', ['/d', '/s', '/c', command], { encoding: 'utf8', windowsVerbatimArguments: true });
  if (short.status !== 0) throw new Error('Cannot resolve source path');
  inputPath = short.stdout.trim();
}
const parsed = cp.spawnSync(astExe, [inputPath], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
if (parsed.status !== 0) throw new Error(parsed.stderr || 'Luau AST extraction failed');
const tree = JSON.parse(parsed.stdout).root;
const source = fs.readFileSync(sourcePath, 'utf8');
const bindings = new Map(), constants = new Map(), cache = new WeakMap();
const tabs = [], controls = [], unresolved = [];
let serial = 0;
const plain = value => String(value ?? '').replace(/<[^>]*>/g, '').trim();
const key = node => node?.type === 'AstExprGlobal' ? 'g:' + node.global
  : node?.type === 'AstExprLocal' ? 'l:' + node.local.location
  : node?.type === 'AstExprIndexName' ? key(node.expr) + '.' + node.index
  : node?.type === 'AstExprIndexExpr' ? key(node.expr) + '.' + value(node.index) : '';
const fields = node => Object.fromEntries((node?.items || []).filter(i => i.key).map(i => [value(i.key), i.value]));

function value(node, depth = 0) {
  if (!node || depth > 12) return undefined;
  const recur = n => value(n, depth + 1);
  if (['AstExprConstantString', 'AstExprConstantNumber', 'AstExprConstantBool'].includes(node.type)) return node.value;
  if (node.type === 'AstExprConstantNil') return null;
  if (node.type === 'AstExprGroup') return recur(node.expr);
  if (node.type === 'AstExprGlobal' || node.type === 'AstExprLocal') return constants.get(key(node));
  if (node.type === 'AstExprUnary' && node.op === 'Minus') return -recur(node.expr);
  if (node.type === 'AstExprBinary') {
    const a = recur(node.left), b = recur(node.right);
    if (node.op === 'Concat') return (a ?? '') + String(b ?? '');
    if (node.op === 'Or') return a || b;
    if (node.op === 'Add' && Number.isFinite(a) && Number.isFinite(b)) return a + b;
  }
  if (node.type === 'AstExprTable') {
    if (node.items.every(i => !i.key)) return node.items.map(i => recur(i.value)).filter(v => v !== undefined);
    return Object.fromEntries(node.items.filter(i => i.key).map(i => [recur(i.key), recur(i.value)]));
  }
  if (node.type === 'AstExprIndexName') {
    if (key(node.expr).startsWith('g:Enum.')) return node.index;
    const object = recur(node.expr);
    return object && typeof object === 'object' ? object[node.index] : undefined;
  }
  if (node.type === 'AstExprCall' && node.func?.index === 'fromRGB') {
    const rgb = node.args.map(recur);
    if (rgb.length === 3 && rgb.every(Number.isFinite)) return '#' + rgb.map(c => Math.round(c).toString(16).padStart(2, '0')).join('');
  }
  return undefined;
}

const kinds = { AddCheckbox: 'toggle', AddToggle: 'toggle', AddSlider: 'slider', AddDropdown: 'dropdown', AddInput: 'input', AddKeyPicker: 'keybind', AddColorPicker: 'color', AddButton: 'button', AddLabel: 'label', AddDivider: 'divider' };
const newControl = (host, kind, options) => {
  const control = { uid: 'control-' + (++serial), kind, ...options };
  host.controls.push(control); controls.push(control); return control;
};
const numbers = (n, fallback) => Number.isFinite(Number(n)) && n !== null ? Number(n) : fallback;

function resolve(expr) {
  if (!expr) return null;
  if (expr.type === 'AstExprGroup' || expr.type === 'AstExprTypeAssertion') return resolve(expr.expr);
  if (cache.has(expr)) return cache.get(expr);
  if (expr.type !== 'AstExprCall') return bindings.get(key(expr)) || null;
  const method = expr.func?.index;
  const args = expr.args || [];
  if (method === 'AddTab' && expr.func.expr?.global === 'Window') {
    const f = fields(args[0]);
    const tab = { kind: 'page', id: 'tab-' + (tabs.length + 1), name: plain(value(f.Name) || value(args[0])), description: plain(value(f.Description)), icon: value(f.Icon) || 'box', sections: [] };
    tabs.push(tab); cache.set(expr, tab); return tab;
  }
  const host = resolve(expr.func?.expr);
  if (!host) return null;
  if (['AddLeftGroupbox', 'AddRightGroupbox', 'AddGroupbox', 'AddLeftTabbox', 'AddRightTabbox'].includes(method)) {
    const f = fields(args[0]), tabbed = method.includes('Tabbox');
    const section = { kind: tabbed ? 'tabbox' : 'group', id: 'section-' + (++serial), name: plain(value(f.Name) || value(args[0])), icon: value(args[1]) || value(f.IconName) || 'box', side: method.includes('Right') || value(f.Side) === 'Right' ? 'right' : 'left', controls: [], panes: [] };
    host.sections.push(section); cache.set(expr, section); return section;
  }
  if (method === 'AddTab' && host.kind === 'tabbox') {
    const pane = { kind: 'pane', id: 'pane-' + (++serial), name: plain(value(args[0])), icon: value(args[1]) || 'box', controls: [] };
    host.panes.push(pane); cache.set(expr, pane); return pane;
  }
  if (!kinds[method]) return host;
  const kind = kinds[method];
  let f = fields(args[1]);
  if (kind === 'button' && args[0]?.type === 'AstExprTable') f = fields(args[0]);
  let id = ['button', 'label', 'divider'].includes(kind) ? '' : value(args[0]);
  if (id === 'Sqr7_Figure_' || id === 'CoconutLayout_') return null;
  let label = plain(value(f.Text) || value(f.Title) || (kind === 'label' || kind === 'button' ? value(args[0]) : id));
  if (kind === 'label' && (!label || label.length > 180)) return null;
  if (/Good (Morning|Afternoon|Evening)|Account Age:|User ID:|Current time:|Uptime:|Players:|Total Kicks:/.test(label)) return null;
  const controlHost = host.kind && !['group', 'pane'].includes(host.kind) ? host.host : host;
  if (!controlHost?.controls) return null;
  const values = value(f.Values);
  const defaultValue = value(f.Default);
  const dynamicPlayers = kind === 'dropdown' && !Array.isArray(values) && /player|target|select/i.test(label + String(id));
  const control = newControl(controlHost, kind, {
    id: typeof id === 'string' ? id : '', label: label || 'Action',
    tooltip: plain(value(f.Tooltip)), default: defaultValue,
    values: Array.isArray(values) ? values : dynamicPlayers ? ['Player One [PlayerOne]', 'Player Two [PlayerTwo]', 'Player Three [PlayerThree]'] : [],
    dynamicPlayers, multi: Boolean(value(f.Multi)),
    min: numbers(value(f.Min), 0), max: numbers(value(f.Max), 100),
    rounding: numbers(value(f.Rounding), 0), suffix: plain(value(f.Suffix)),
    placeholder: plain(value(f.Placeholder)), numeric: Boolean(value(f.Numeric)),
    visible: value(f.Visible) !== false, defaultMode: value(f.Mode) || 'Toggle',
  });
  if (kind === 'keybind' || kind === 'color') {
    if (host.kind && kinds[host.method]) control.attachTo = host.uid;
    if (host.uid) control.attachTo = host.uid;
  }
  control.host = controlHost; control.method = method;
  cache.set(expr, control); return control;
}

function walk(node) {
  if (!node || typeof node !== 'object') return;
  if (node.type === 'AstStatAssign' || node.type === 'AstStatLocal') {
    const vars = node.vars || [], values = node.values || [];
    vars.forEach((variable, i) => {
      const sym = variable.type === 'AstLocal' ? 'l:' + variable.location : key(variable);
      const expr = values[i];
      if (!expr) return;
      if (variable.global === 'Tabs' && expr.type === 'AstExprTable') {
        for (const item of expr.items) { const result = resolve(item.value); if (result) bindings.set('g:Tabs.' + value(item.key), result); }
      }
      const result = resolve(expr); if (result) bindings.set(sym, result);
      const literal = value(expr); if (literal !== undefined && !result) constants.set(sym, literal);
    });
  }
  if (node.type === 'AstExprCall') {
    const method = node.func?.index;
    const result = resolve(node);
    if (kinds[method] && method !== 'AddLabel' && !result && value(node.args[0]) !== 'Sqr7_Figure_' && value(node.args[0]) !== 'CoconutLayout_') unresolved.push({ method, at: node.location, id: value(node.args[0]) });
    // The figure editor creates its fields through two small local helper functions.
    const helper = node.func?.local?.name;
    if (helper === 'slider' && typeof value(node.args[0]) === 'string') {
      const target = [...bindings.entries()].find(([k, v]) => k.startsWith('l:') && v.kind === 'pane' && v.name === 'Settings')?.[1];
      const name = value(node.args[0]);
      if (target) newControl(target, 'slider', { id: 'Sqr7_Figure_' + name, label: plain(value(node.args[1])), min: value(node.args[2]), max: value(node.args[3]), rounding: value(node.args[4]) ?? 1, default: ({ X: 0, Y: 0, Z: 0, Pitch: 0, Yaw: 0, Roll: 0, Radius: 2.5, Spacing: 1, Height: 3, RingScale: 1.7, RingTilt: 25, PlanetScale: 0.55, Twists: 2, ShieldDepth: 1, CrownTeeth: 5, CrownHeight: 1.2, WingSpan: 4, WingLift: 1, FlapSpeed: 1.2, FlapAngle: 35, RotationSpeed: 45, BobAmount: 0.3, BobSpeed: 1, Transparency: 0.7 })[name] });
    }
    if (helper === 'toggle' && typeof value(node.args[1]) === 'string') {
      const host = resolve(node.args[0]); const name = value(node.args[1]);
      if (host) newControl(host, 'toggle', { id: 'Sqr7_Figure_' + name, label: plain(value(node.args[2])), default: name === 'Animate' });
    }
  }
  for (const [k, child] of Object.entries(node)) {
    if (k === 'local' || k === 'vars' && node.type === 'AstStatLocal') continue;
    if (Array.isArray(child)) child.forEach(walk); else if (child && typeof child === 'object') walk(child);
  }
}
walk(tree);
// Add UI supplied by the enabled ThemeManager and SaveManager addons.
const preferences = tabs.find(t => t.name === 'Preferences');
if (preferences) {
  preferences.sections = preferences.sections.filter(section => section.kind !== 'tabbox' || section.panes.some(pane => pane.controls.length));
  const theme = { kind: 'group', id: 'demo-theme', name: 'Theme studio', icon: 'palette', side: 'left', controls: [], panes: [] };
  for (const [label, id, color] of [['Background color', 'demo-background', '#09070d'], ['Main color', 'demo-main', '#120d1a'], ['Accent color', 'demo-accent', '#7d50be'], ['Outline color', 'demo-outline', '#2b1e3c'], ['Font color', 'demo-text', '#ebe6f5']]) newControl(theme, 'color', { id, label, default: color });
  preferences.sections.push(theme);
  const config = { kind: 'group', id: 'demo-config', name: 'Demo profiles', icon: 'folder-input', side: 'right', controls: [], panes: [] };
  newControl(config, 'input', { id: 'demo-profile-name', label: 'Profile name', placeholder: 'My Sqr7 setup' });
  for (const [label, action] of [['Save profile', 'save-profile'], ['Load profile', 'load-profile'], ['Export JSON', 'export'], ['Import JSON', 'import'], ['Restore defaults', 'reset']]) newControl(config, 'button', { label, action });
  preferences.sections.push(config);
}
for (const control of controls) { delete control.host; delete control.method; }
const corner = controls.find(control => control.label === 'Corner Radius');
if (corner) {
  let radius = 15;
  const findRadius = node => {
    if (!node || typeof node !== 'object') return;
    if (node.type === 'AstExprCall' && node.func?.index === 'CreateWindow') radius = value(fields(node.args[0]).CornerRadius) ?? radius;
    for (const child of Object.values(node)) if (Array.isArray(child)) child.forEach(findRadius); else if (child && typeof child === 'object') findRadius(child);
  };
  findRadius(tree); corner.default = radius;
}
const seen = new Set();
for (const control of controls) if (control.id) { if (seen.has(control.id)) throw new Error('Duplicate extracted ID: ' + control.id); seen.add(control.id); }
if (unresolved.length) throw new Error('Unresolved UI hosts: ' + JSON.stringify(unresolved));
if (tabs.length !== 12 || seen.size < 240) throw new Error('Incomplete extraction: ' + tabs.length + ' tabs, ' + seen.size + ' controls; ' + JSON.stringify(controls.reduce((acc, c) => (acc[c.kind] = (acc[c.kind] || 0) + 1, acc), {})));
const data = { brand: 'Sqr7', author: 'Cruise', version: 'Interactive preview', sourceHash: crypto.createHash('sha256').update(source).digest('hex'), tabs, stats: { tabs: tabs.length, controls: controls.filter(c => !['label', 'divider'].includes(c.kind)).length, sections: tabs.reduce((n, t) => n + t.sections.length, 0) } };
fs.writeFileSync(path.join(__dirname, 'menu-data.js'), '/* UI metadata only. No Roblox code is executed here. */\nwindow.SQR7_MENU = ' + JSON.stringify(data, null, 2) + ';\n');
// Version every asset URL so a deployed layout update is not mixed with cached metadata.
const htmlPath = path.join(__dirname, 'index.html');
let html = fs.readFileSync(htmlPath, 'utf8');
for (const asset of ['styles.css', 'menu-data.js', 'app.js']) {
  const revision = crypto.createHash('sha256').update(fs.readFileSync(path.join(__dirname, asset))).digest('hex').slice(0, 12);
  const escapedAsset = asset.replace(/\./g, '\\.');
  html = html.replace(new RegExp('(["\x27])' + escapedAsset + '(?:\\?v=[^"\x27]*)?\\1', 'g'), '"' + asset + '?v=' + revision + '"');
}
fs.writeFileSync(htmlPath, html);
console.log(JSON.stringify({ ...data.stats, sourceHash: data.sourceHash, ids: seen.size }));
