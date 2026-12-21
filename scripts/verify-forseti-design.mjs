import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const projectRoot = path.resolve(__dirname, '..')
const repoRoot = path.resolve(projectRoot, '..')
const assetsDir = path.join(projectRoot, 'docs', 'assets')
const diagramsDir = path.join(projectRoot, 'docs', 'diagrams')
const demoDir = path.join(projectRoot, 'dist', '.audit', 'demo')
const evalDir = path.join(projectRoot, 'dist', '.audit', 'forseti-eval')
const visionDir = '/Users/yun/develop/personal_space/project/asgard-os/dist/forseti-10-vision'
const asgardOsDir = path.resolve(repoRoot, '../project/asgard-os')

const GEO_NAMES = [
    'right_px', 'text_right_px', 'in_flow_right_px', 'nonfixed_right_px', 'nonfixed_text_right_px',
    'unclipped_right_px', 'unclipped_text_right_px', 'clipped_right_px', 'clipped_text_right_px',
    'absolute_right_px', 'fixed_right_px', 'transformed_right_px', 'flex_right_px', 'flex_item_right_px',
    'grid_right_px', 'nowrap_text_right_px', 'media_right_px', 'margin_edge_px', 'padding_edge_px',
    'child_beyond_parent_px', 'text_beyond_parent_px', 'max_clipped_px', 'max_width_px', 'max_text_width_px',
    'min_left_px', 'min_text_left_px', 'max_margin_left_px', 'max_margin_right_px', 'min_margin_px',
    'max_padding_left_px', 'max_padding_right_px', 'max_border_left_px', 'max_border_right_px',
    'max_min_width_px', 'max_column_gap_px', 'max_width_ratio', 'max_text_width_ratio', 'max_left_ratio',
    'elements', 'text_fragments', 'past_edge', 'text_past_edge', 'clipped', 'flex_items', 'absolute',
    'fixed', 'transformed', 'clip_containers', 'viewport_width_px',
]

function runJson (cmd, args, cwd = repoRoot) {
    const res = spawnSync(cmd, args, {
        cwd,
        encoding: 'utf8',
        maxBuffer: 16 * 1024 * 1024,
    })
    const stdout = (res.stdout || '').trim()
    const stderr = (res.stderr || '').trim()
    if (res.status !== 0) {
        throw new Error(`Command failed (${res.status}): ${cmd} ${args.join(' ')}\nSTDOUT:\n${stdout}\nSTDERR:\n${stderr}`)
    }
    try {
        return JSON.parse(stdout)
    } catch (err) {
        throw new Error(`Invalid JSON from ${cmd} ${args.join(' ')}: ${err.message}\nSTDOUT:\n${stdout}`)
    }
}

function runEgo (script) {
    const res = spawnSync('ego-browser', ['nodejs'], {
        input: script,
        encoding: 'utf8',
        maxBuffer: 16 * 1024 * 1024,
    })
    const combined = `${res.stdout || ''}\n${res.stderr || ''}`
    if (res.status !== 0) {
        throw new Error(`ego-browser failed (${res.status}):\n${combined}`)
    }
    const match = combined.match(/__RESULT__(.*?)__END__/s)
    if (!match) {
        throw new Error(`Missing __RESULT__ marker from ego-browser:\n${combined}`)
    }
    return JSON.parse(match[1])
}

function buildStaticHtml (htmlFile, cssFile) {
    const css = fs.readFileSync(cssFile, 'utf8')
    let html = fs.readFileSync(htmlFile, 'utf8')
    html = html.replace(/<link[^>]*href=["']demo\.css["'][^>]*>/i, `<style>${css}</style>`)
    html = html.replace(/<script\b[\s\S]*?<\/script>/gi, '')
    return html
}

function ensureRgb390x844 (pngPath) {
    const py = `
from PIL import Image
import sys
p = sys.argv[1]
img = Image.open(p)
if img.size != (390, 844):
    raise SystemExit(f"Expected 390x844, got {img.size} for {p}")
if img.mode != "RGB":
    img.convert("RGB").save(p, format="PNG")
`
    const res = spawnSync('uv', ['run', '--project', asgardOsDir, 'python', '-c', py, pngPath], {
        cwd: repoRoot,
        encoding: 'utf8',
    })
    if (res.status !== 0) {
        throw new Error(`RGB 390x844 check failed for ${pngPath}: ${res.stderr || res.stdout}`)
    }
}

function checkEdge12 () {
    const targets = [
        path.join(assetsDir, 'overview-spaces.png'),
        path.join(assetsDir, 'agent-hud-live.png'),
        path.join(assetsDir, 'timeline-drawer.png'),
        path.join(assetsDir, 'settings-spaces-mcp.png'),
        path.join(evalDir, 'poster-wide.png'),
        path.join(evalDir, 'selected-390.png'),
    ]
    const results = []
    for (const file of targets) {
        assert.ok(fs.existsSync(file), `Missing screenshot: ${file}`)
        const out = runJson('asgard', ['forseti', 'design', file, '--json'])
        assert.equal(out.model, 'v10-edge-12')
        assert.equal(out.review, false, `edge-12 flagged ${path.basename(file)}: score=${out.score} >= ${out.threshold}`)
        results.push({ file: path.basename(file), score: out.score, threshold: out.threshold, review: out.review })
    }
    return results
}

function checkLayout14 () {
    const cssPath = path.join(demoDir, 'demo.css')
    const cases = [
        { width: 390, html: buildStaticHtml(path.join(demoDir, 'compact.html'), cssPath) },
        { width: 768, html: buildStaticHtml(path.join(demoDir, 'index.html'), cssPath) },
        { width: 1280, html: buildStaticHtml(path.join(demoDir, 'index.html'), cssPath) },
    ]
    const policy = "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"
    const egoScript = `
const cases = ${JSON.stringify(cases)};
const names = ${JSON.stringify(GEO_NAMES)};
const policy = ${JSON.stringify(policy)};

const task = await taskSpace("forseti-layout-14-verify");
try {
  const page = (await task.pages())[0] ?? task.page("p1");
  await page.goto('about:blank');
  const out = [];
  for (const c of cases) {
    await page.cdp('Emulation.setDeviceMetricsOverride', {
      width: c.width,
      height: 844,
      deviceScaleFactor: 1,
      mobile: false,
    });
    const measured = await page.evaluate(async ({ html, width, names, policy }) => {
      document.documentElement.style.margin = '0';
      document.documentElement.style.padding = '0';
      document.body.style.margin = '0';
      document.body.style.padding = '0';
      document.body.innerHTML = '';
      const iframe = document.createElement('iframe');
      iframe.setAttribute('sandbox', 'allow-same-origin');
      iframe.style.cssText = 'position:fixed;left:0;top:0;width:' + width + 'px;height:844px;border:0';
      const meta = '<meta http-equiv="Content-Security-Policy" content="' + policy + '">';
      const srcdoc = html.replace(/<head([^>]*)>/i, '<head$1>' + meta);
      const done = new Promise(resolve => iframe.addEventListener('load', resolve, { once: true }));
      iframe.srcdoc = srcdoc;
      document.body.appendChild(iframe);
      await done;

      const win = iframe.contentWindow;
      const doc = iframe.contentDocument;
      await doc.fonts.ready;
      for (const a of doc.getAnimations()) {
        a.pause();
        a.currentTime = 1000;
      }
      win.scrollTo({ top: 0, left: 0, behavior: 'instant' });
      const values = { viewport_width_px: width };
      const max = (key, n) => { if (Number.isFinite(n)) values[key] = Math.max(values[key] ?? -Infinity, n); };
      const min = (key, n) => { if (Number.isFinite(n)) values[key] = Math.min(values[key] ?? Infinity, n); };
      const count = key => { values[key] = (values[key] || 0) + 1; };
      const edge = (key, x) => max(key, x - width);
      const px = s => parseFloat(s) || 0;
      const range = doc.createRange();
      const boxes = new Map();
      const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        const node = walker.currentNode;
        const parent = boxes.get(node.parentElement);
        const limit = parent?.limit ?? Infinity;
        if (node.nodeType === Node.TEXT_NODE) {
          if (!node.data.trim()) continue;
          range.selectNodeContents(node);
          for (const rect of range.getClientRects()) {
            if (!rect.width) continue;
            count('text_fragments');
            edge('text_right_px', rect.right);
            min('min_text_left_px', rect.left);
            max('max_text_width_px', rect.width);
            max('max_text_width_ratio', rect.width / width);
            if (rect.right > width) count('text_past_edge');
            if (!parent?.fixed) edge('nonfixed_text_right_px', Math.min(rect.right, limit));
            if (parent?.nowrap) edge('nowrap_text_right_px', rect.right);
            if (parent?.rect) max('text_beyond_parent_px', rect.right - parent.rect.right);
            edge(rect.right > limit ? 'clipped_text_right_px' : 'unclipped_text_right_px', rect.right);
          }
          continue;
        }
        const s = win.getComputedStyle(node);
        const rect = node.getBoundingClientRect();
        const fixed = s.position === 'fixed' || !!parent?.fixed;
        const abs = s.position === 'absolute';
        const transformed = s.transform !== 'none' || s.translate !== 'none' ||
          s.scale !== 'none' || s.rotate !== 'none' || !!parent?.transformed;
        const bl = px(s.borderLeftWidth), br = px(s.borderRightWidth);
        const clipped = s.overflowX !== 'visible' && s.display !== 'contents' && s.display !== 'inline';
        const flex = s.display.includes('flex');
        boxes.set(node, {
          rect: s.display === 'contents' ? null : rect,
          fixed, transformed, flex,
          nowrap: s.whiteSpace === 'nowrap' || s.whiteSpace === 'pre',
          limit: clipped ? Math.min(limit, rect.right - br) : limit,
        });
        if (!rect.width && !rect.height) continue;
        const { right, left } = rect;
        count('elements');
        edge('right_px', right);
        if (right > width) count('past_edge');
        if (right > limit) {
          count('clipped');
          edge('clipped_right_px', right);
          max('max_clipped_px', right - limit);
        } else edge('unclipped_right_px', right);
        if (clipped) count('clip_containers');
        if (!fixed) edge('nonfixed_right_px', Math.min(right, limit));
        if (!fixed && !abs) edge('in_flow_right_px', right);
        if (abs) { count('absolute'); edge('absolute_right_px', right); }
        if (fixed) { count('fixed'); edge('fixed_right_px', right); }
        if (transformed) { count('transformed'); edge('transformed_right_px', right); }
        if (flex) edge('flex_right_px', right);
        if (parent?.flex) { count('flex_items'); edge('flex_item_right_px', right); }
        if (s.display.includes('grid')) edge('grid_right_px', right);
        if (node.matches('img,svg,video,canvas,table,input,textarea,select')) edge('media_right_px', right);
        if (parent?.rect) max('child_beyond_parent_px', right - parent.rect.right);
        const ml = px(s.marginLeft), mr = px(s.marginRight);
        edge('margin_edge_px', right + mr);
        edge('padding_edge_px', right - br);
        max('max_width_px', rect.width);
        min('min_left_px', left);
        max('max_margin_left_px', ml);
        max('max_margin_right_px', mr);
        min('min_margin_px', Math.min(ml, mr));
        max('max_padding_left_px', px(s.paddingLeft));
        max('max_padding_right_px', px(s.paddingRight));
        max('max_border_left_px', bl);
        max('max_border_right_px', br);
        if (s.minWidth.endsWith('px')) max('max_min_width_px', px(s.minWidth));
        max('max_column_gap_px', px(s.columnGap));
        max('max_width_ratio', rect.width / width);
        max('max_left_ratio', left / width);
      }
      const geo = names.map(name => values[name] ?? 0);
      const { clientWidth, scrollWidth } = doc.documentElement;
      return { geo, overflow: Math.max(0, scrollWidth - clientWidth), clientWidth, scrollWidth };
    }, { html: c.html, width: c.width, names, policy });
    out.push({ width: c.width, ...measured });
  }
  console.log("__RESULT__" + JSON.stringify(out) + "__END__");
} finally {
  await task.finish({ keep: [] });
}
`
    const measuredRows = runEgo(egoScript)
    const results = []
    for (let i = 0; i < measuredRows.length; i++) {
        const row = measuredRows[i]
        const src = cases[i]
        assert.equal(row.overflow, 0, `Horizontal overflow at ${row.width}px: ${row.scrollWidth} > ${row.clientWidth}`)
        assert.equal(row.geo.length, 49)
        assert.equal(row.geo[48], row.width)
        const payloadPath = path.join(evalDir, `layout-${row.width}.json`)
        fs.writeFileSync(payloadPath, JSON.stringify({ html: src.html, width: row.width, geo: row.geo }), 'utf8')
        const out = runJson('asgard', ['forseti', 'design', payloadPath, '--task', 'layout', '--json'])
        assert.equal(out.model, 'v10-layout-14')
        assert.equal(out.review, false, `layout-14 flagged ${row.width}px: score=${out.score} >= ${out.threshold}`)
        results.push({ width: row.width, overflow: row.overflow, score: out.score, threshold: out.threshold, review: out.review })
    }
    return results
}

function checkPreference16 () {
    const beforePath = path.join(evalDir, 'before-390.png')
    const afterPath = path.join(evalDir, 'selected-390.png')
    assert.ok(fs.existsSync(beforePath), `Missing baseline image: ${beforePath}`)
    assert.ok(fs.existsSync(afterPath), `Missing selected image: ${afterPath}`)
    ensureRgb390x844(beforePath)
    ensureRgb390x844(afterPath)
    const out = runJson('asgard', [
        'forseti', 'design', beforePath,
        '--against', afterPath,
        '--vision-dir', visionDir,
        '--json',
    ])
    assert.equal(out.model, 'v10-preference-16')
    assert.equal(out.scope, 'full')
    assert.equal(out.action, 'after', `Expected selected-390 to beat before-390, got action=${out.action} score=${out.score}`)
    assert.ok(out.score > 0.5, `Expected score > 0.5, got ${out.score}`)
    return out
}

function checkMotion17 () {
    const motionUrl = `file://${path.join(evalDir, 'motion-check.html')}`
    const egoScript = `
const url = ${JSON.stringify(motionUrl)};
const readMatrix = async (page) => page.evaluate(() => {
  const svg = document.querySelector('#motion-refresh svg');
  const cs = getComputedStyle(svg);
  const m = new DOMMatrixReadOnly(cs.transform === 'none' ? undefined : cs.transform);
  const durRaw = cs.transitionDuration || '0s';
  const durMs = durRaw.endsWith('ms') ? parseFloat(durRaw) : parseFloat(durRaw) * 1000;
  return {
    matrix: [m.a, m.b, m.c, m.d, m.e, m.f].map(v => Number(v.toFixed(6))),
    duration: Number.isFinite(durMs) ? Math.round(durMs) : 0,
  };
});

const task = await taskSpace("forseti-motion-17-verify");
try {
  const page = (await task.pages())[0] ?? task.page("p1");
  await page.cdp('Emulation.setDeviceMetricsOverride', { width: 320, height: 240, deviceScaleFactor: 1, mobile: false });
  const trace = {};
  for (const [mode, reducedMotion] of [['normal', 'no-preference'], ['reduced', 'reduce']]) {
    await page.cdp('Emulation.setEmulatedMedia', {
      features: [{ name: 'prefers-reduced-motion', value: reducedMotion }],
    });
    await page.goto(url);
    await page.waitForTimeout(80);
    await page.mouse.move(280, 200);
    await page.waitForTimeout(260);
    const startSample = await readMatrix(page);

    const box = await page.evaluate(() => {
      const r = document.querySelector('#motion-refresh').getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    });
    await page.mouse.move(box.x, box.y);
    await page.waitForTimeout(80);
    const hoverMid = await readMatrix(page);
    await page.waitForTimeout(240);
    const hoverEnd = await readMatrix(page);

    await page.mouse.move(280, 200);
    await page.waitForTimeout(260);
    await page.evaluate(() => document.querySelector('#motion-refresh').focus());
    await page.waitForTimeout(80);
    const focusMid = await readMatrix(page);
    await page.waitForTimeout(240);
    const focusEnd = await readMatrix(page);

    trace[mode] = {
      start: { mid: startSample.matrix, end: startSample.matrix, duration: 0 },
      hover: { mid: hoverMid.matrix, end: hoverEnd.matrix, duration: hoverEnd.duration },
      focus: { mid: focusMid.matrix, end: focusEnd.matrix, duration: focusEnd.duration },
    };
  }
  console.log("__RESULT__" + JSON.stringify(trace) + "__END__");
} finally {
  await task.finish({ keep: [] });
}
`
    const trace = runEgo(egoScript)
    const motionPath = path.join(evalDir, 'motion.json')
    fs.writeFileSync(motionPath, JSON.stringify({ label: 'refresh', trace }, null, 2), 'utf8')
    const out = runJson('asgard', ['forseti', 'design', motionPath, '--task', 'motion', '--json'])
    assert.equal(out.model, 'v10-motion-17')
    assert.equal(out.passes, true, `motion-17 failed: ${JSON.stringify(out)} (trace=${JSON.stringify(trace)})`)
    return { ...out, trace }
}

function checkFreyjaAndSlop () {
    const freyja = runJson('asgard', [
        'freyja-gate',
        '--path', path.join('tabby-space-mcp', 'dist', '.audit', 'demo', 'index.html'),
        '--path', path.join('tabby-space-mcp', 'dist', '.audit', 'demo', 'compact.html'),
        '--path', path.join('tabby-space-mcp', 'dist', '.audit', 'demo', 'demo.css'),
        '--json',
    ])
    assert.equal(freyja.blocking.length, 0, `freyja-gate blocking findings: ${JSON.stringify(freyja.blocking)}`)

    const slopCli = runJson('asgard', [
        'slop', '--all',
        '--path', path.join('tabby-space-mcp', 'dist', '.audit', 'demo', 'index.html'),
        '--path', path.join('tabby-space-mcp', 'dist', '.audit', 'demo', 'compact.html'),
        '--path', path.join('tabby-space-mcp', 'dist', '.audit', 'demo', 'demo.css'),
        '--path', path.join('tabby-space-mcp', 'dist', '.audit', 'forseti-eval', 'motion-check.html'),
        '--json',
    ])
    assert.equal((slopCli.findings || []).length, 0, `asgard slop findings: ${JSON.stringify(slopCli.findings)}`)

    const scanTargets = [
        path.join(demoDir, 'index.html'),
        path.join(demoDir, 'compact.html'),
        path.join(demoDir, 'demo.css'),
        path.join(assetsDir, 'security-architecture.svg'),
        path.join(projectRoot, 'src', 'ui', 'styles.ts'),
    ]
    const pyCode = `
import json, pathlib, sys
from asgard.slop.rules import scan_text
hits = []
for p in sys.argv[1:]:
    text = pathlib.Path(p).read_text(encoding='utf-8')
    for f in scan_text(p, text):
        hits.append({"path": p, "rule": getattr(f, "rule", str(f)), "detail": getattr(f, "detail", "")})
print(json.dumps(hits))
`
    const pyRes = spawnSync('uv', ['run', '--project', asgardOsDir, 'python', '-c', pyCode, ...scanTargets], {
        cwd: repoRoot,
        encoding: 'utf8',
    })
    assert.equal(pyRes.status, 0, `scan_text failed: ${pyRes.stderr || pyRes.stdout}`)
    const scanHits = JSON.parse((pyRes.stdout || '[]').trim())
    assert.equal(scanHits.length, 0, `scan_text findings: ${JSON.stringify(scanHits)}`)

    return {
        freyjaBlocking: freyja.blocking.length,
        slopCliFindings: (slopCli.findings || []).length,
        scanTextFindings: scanHits.length,
    }
}

function checkFreyjaDemoAndArch () {
    const wideGate = runJson('asgard', ['skills', 'run', 'asgard-freyja-demo', '--', 'gate', path.join(demoDir, 'index.html'), '--json'])
    assert.equal(wideGate.verdict, 'pass', `wide freyja-demo gate failed: ${wideGate.verdict}`)
    const compactGate = runJson('asgard', ['skills', 'run', 'asgard-freyja-demo', '--', 'gate', path.join(demoDir, 'compact.html'), '--json'])
    assert.equal(compactGate.verdict, 'pass', `compact freyja-demo gate failed: ${compactGate.verdict}`)

    const archSpec = path.join(diagramsDir, 'security.architecture.json')
    const archHtml = path.join(diagramsDir, 'security.architecture.html')
    const archSvg = path.join(assetsDir, 'security-architecture.svg')
    assert.ok(fs.existsSync(archHtml) && fs.statSync(archHtml).size > 0, `Missing ${archHtml}`)
    assert.ok(fs.existsSync(archSvg) && fs.statSync(archSvg).size > 0, `Missing ${archSvg}`)
    const arch = runJson('asgard', ['skills', 'run', 'asgard-arch', '--', 'validate', 'architecture', archSpec, '--quality', 'showcase', '--json'])
    assert.equal(arch.ok, true, `asgard-arch validate failed: ${JSON.stringify(arch)}`)
    const checks = Array.isArray(arch.checks) ? arch.checks : []
    const passedChecks = checks.filter(c => c.ok === true).length
    assert.ok(checks.length > 0 && passedChecks === checks.length, `asgard-arch check failed: ${JSON.stringify(checks)}`)
    const compSummary = arch.composition?.summary ?? {}
    assert.equal(arch.composition?.profile, 'showcase', `Expected showcase profile, got ${arch.composition?.profile}`)
    assert.equal(arch.composition?.status, 'pass', `Expected showcase pass, got ${arch.composition?.status}`)
    assert.equal(compSummary.errors, 0, `asgard-arch errors: ${JSON.stringify(compSummary)}`)
    assert.equal(compSummary.warnings, 0, `asgard-arch warnings: ${JSON.stringify(compSummary)}`)

    return {
        demoWide: `${wideGate.verdict} (${wideGate.demo?.checked}/${wideGate.demo?.expected})`,
        demoCompact: `${compactGate.verdict} (${compactGate.demo?.checked}/${compactGate.demo?.expected})`,
        archChecks: `${passedChecks}/${checks.length} showcase (errors=${compSummary.errors}, warnings=${compSummary.warnings})`,
    }
}

function main () {
    const edge = checkEdge12()
    const layout = checkLayout14()
    const pref = checkPreference16()
    const motion = checkMotion17()
    const gates = checkFreyjaAndSlop()
    const deliverables = checkFreyjaDemoAndArch()

    console.log(JSON.stringify({
        ok: true,
        edge12: edge,
        layout14: layout,
        preference16: pref,
        motion17: { model: motion.model, action: motion.action, passes: motion.passes, score: motion.score },
        gates,
        deliverables,
    }, null, 2))
}

main()
