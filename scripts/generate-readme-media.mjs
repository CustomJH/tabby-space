import { spawnSync } from 'node:child_process'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const projectRoot = path.resolve(__dirname, '..')
const repoRoot = path.resolve(projectRoot, '..')
const asgardOsDir = path.resolve(repoRoot, '../project/asgard-os')
const auditDir = path.join(projectRoot, 'dist', '.audit')
const demoHtml = path.join(auditDir, 'demo', 'index.html')
const assetsDir = path.join(projectRoot, 'docs', 'assets')
const diagramsDir = path.join(projectRoot, 'docs', 'diagrams')
const archSpec = path.join(diagramsDir, 'security.architecture.json')
const archHtml = path.join(diagramsDir, 'security.architecture.html')
const archSvg = path.join(assetsDir, 'security-architecture.svg')

fs.mkdirSync(assetsDir, { recursive: true })
fs.mkdirSync(diagramsDir, { recursive: true })

function run (cmd, args, cwd = repoRoot) {
    const res = spawnSync(cmd, args, { cwd, stdio: 'inherit' })
    if (res.status !== 0) {
        throw new Error(`Command failed (${res.status}): ${cmd} ${args.join(' ')}`)
    }
}

function ensureTool (name) {
    const res = spawnSync('which', [name], { encoding: 'utf8' })
    if (res.status !== 0) {
        throw new Error(`Required CLI tool not found on PATH: ${name}`)
    }
}

function deliverArchitectureDiagram (forceSvgExport) {
    if (!fs.existsSync(archSpec)) {
        throw new Error(`Missing architecture spec: ${archSpec}`)
    }
    run('asgard', [
        'skills', 'run', 'asgard-arch', '--',
        'deliver', 'architecture', archSpec,
        '--out', archHtml,
        '--quality', 'showcase',
        '--overwrite',
    ])
    if (forceSvgExport || !fs.existsSync(archSvg)) {
        const egoScript = `
const task = await taskSpace("tabby-arch-svg-export");
try {
  const page = (await task.pages())[0] ?? task.page("p1");
  await page.cdp('Emulation.setDeviceMetricsOverride', { width: 1440, height: 960, deviceScaleFactor: 1, mobile: false });
  await page.goto(${JSON.stringify(`file://${archHtml}`)});
  await page.waitForTimeout(400);
  const svg = await page.evaluate(() => {
    const src = document.querySelector('svg.diagram-svg') || document.querySelector('main svg') || document.querySelector('svg');
    if (!src) throw new Error('No architecture SVG element found');
    const clone = src.cloneNode(true);
    const inlineStyles = (from, to) => {
      const cs = getComputedStyle(from);
      const keys = ['fill', 'stroke', 'stroke-width', 'stroke-dasharray', 'stroke-linecap', 'stroke-linejoin',
        'font-family', 'font-size', 'font-weight', 'letter-spacing', 'opacity', 'text-anchor', 'dominant-baseline'];
      const parts = [];
      for (const k of keys) {
        const v = cs.getPropertyValue(k);
        if (v) parts.push(k + ':' + v);
      }
      if (parts.length) to.setAttribute('style', parts.join(';'));
      for (let i = 0; i < from.children.length; i++) {
        inlineStyles(from.children[i], to.children[i]);
      }
    };
    inlineStyles(src, clone);
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    const vb = (src.getAttribute('viewBox') || '0 0 1120 520').split(/\\s+/).map(Number);
    const bg = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
    bg.setAttribute('x', String(vb[0]));
    bg.setAttribute('y', String(vb[1]));
    bg.setAttribute('width', String(vb[2]));
    bg.setAttribute('height', String(vb[3]));
    bg.setAttribute('rx', '12');
    bg.setAttribute('fill', getComputedStyle(document.body).backgroundColor || '#ffffff');
    clone.insertBefore(bg, clone.firstChild);
    return new XMLSerializer().serializeToString(clone);
  });
  console.log('__SVG__' + JSON.stringify(svg) + '__END__');
} finally {
  await task.finish({ keep: [] });
}
`
        const res = spawnSync('ego-browser', ['nodejs'], {
            input: egoScript,
            encoding: 'utf8',
            maxBuffer: 16 * 1024 * 1024,
        })
        const combined = `${res.stdout || ''}\n${res.stderr || ''}`
        const match = combined.match(/__SVG__(.*?)__END__/s)
        if (res.status !== 0 || !match) {
            throw new Error(`ego-browser SVG export failed:\n${combined}`)
        }
        fs.writeFileSync(archSvg, JSON.parse(match[1]), 'utf8')
    }
}

function renderDemoMedia () {
    if (!fs.existsSync(demoHtml)) {
        throw new Error(`Missing authored demo composition: ${demoHtml}`)
    }
    const mp4Out = path.join(assetsDir, 'agent-workflow-demo.mp4')
    const gifOut = path.join(assetsDir, 'agent-workflow-demo.gif')
    run('asgard', [
        'skills', 'run', 'asgard-freyja-demo', '--',
        'render', demoHtml,
        '--out', mp4Out,
        '--replace',
    ])
    run('ffmpeg', [
        '-y', '-i', mp4Out,
        '-vf', 'fps=12,scale=880:-1:flags=lanczos,split[s0][s1];[s0]palettegen=max_colors=128:stats_mode=diff[p];[s1][p]paletteuse=dither=bayer:bayer_scale=4',
        '-loop', '0',
        gifOut,
    ])
}

function copyAuditScreenshots () {
    const shotsDir = path.join(auditDir, 'shots')
    const specs = [
        { src: 'ko-overview-1440.png', dst: 'overview-spaces.png', w: 1440, h: 760 },
        { src: 'ko-agent-hud-760.png', dst: 'agent-hud-live.png', w: 760, h: 520 },
        { src: 'ko-agent-timeline-1440.png', dst: 'timeline-drawer.png', w: 1440, h: 760 },
        { src: 'ko-settings-820.png', dst: 'settings-spaces-mcp.png', w: 820, h: 900 },
    ]
    const pyCrop = `
from PIL import Image
import sys
src, dst, w, h = sys.argv[1], sys.argv[2], int(sys.argv[3]), int(sys.argv[4])
img = Image.open(src).convert("RGB")
cw = min(img.width, w)
ch = min(img.height, h)
img.crop((0, 0, cw, ch)).save(dst, optimize=True)
`
    for (const spec of specs) {
        const src = path.join(shotsDir, spec.src)
        if (!fs.existsSync(src)) {
            throw new Error(`Missing audit screenshot ${src}. Run: npm run audit:layout -- --screenshots`)
        }
        const dst = path.join(assetsDir, spec.dst)
        const res = spawnSync('uv', ['run', '--project', asgardOsDir, 'python', '-c', pyCrop, src, dst, String(spec.w), String(spec.h)], {
            cwd: repoRoot,
            encoding: 'utf8',
        })
        if (res.status !== 0) {
            throw new Error(`Screenshot crop failed for ${spec.src}:\n${res.stderr || res.stdout}`)
        }
    }
}

function main () {
    const forceSvgExport = process.argv.includes('--arch-svg')
    ensureTool('asgard')
    ensureTool('ffmpeg')
    ensureTool('ego-browser')
    ensureTool('uv')
    deliverArchitectureDiagram(forceSvgExport)
    renderDemoMedia()
    copyAuditScreenshots()

    const files = fs.readdirSync(assetsDir).sort()
    for (const f of files) {
        const sizeKb = (fs.statSync(path.join(assetsDir, f)).size / 1024).toFixed(1)
        console.log(`asset: docs/assets/${f} (${sizeKb} KiB)`)
    }
}

main()
