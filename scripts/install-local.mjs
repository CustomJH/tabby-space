#!/usr/bin/env node
import { spawnSync } from 'node:child_process'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const repoDir = path.resolve(__dirname, '..')

function resolveTabbyPluginsRoot () {
    if (process.platform === 'darwin') {
        return path.join(os.homedir(), 'Library', 'Application Support', 'tabby', 'plugins')
    }
    if (process.platform === 'win32') {
        const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming')
        return path.join(appData, 'tabby', 'plugins')
    }
    const configHome = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config')
    return path.join(configHome, 'tabby', 'plugins')
}

function buildInstallPackageJson (pkg) {
    return {
        name: pkg.name,
        version: pkg.version,
        description: pkg.description,
        keywords: pkg.keywords,
        main: pkg.main,
        author: pkg.author,
        license: pkg.license,
    }
}

function copyDistAndMeta (distDir, destDir, installPkg) {
    fs.mkdirSync(destDir, { recursive: true })
    fs.writeFileSync(path.join(destDir, 'package.json'), JSON.stringify(installPkg, null, 2) + '\n', 'utf8')
    fs.cpSync(distDir, path.join(destDir, 'dist'), {
        recursive: true,
        filter: src => path.basename(src) !== '.audit',
    })
    for (const extra of ['README.md', 'LICENSE']) {
        const src = path.join(repoDir, extra)
        if (fs.existsSync(src)) {
            fs.copyFileSync(src, path.join(destDir, extra))
        }
    }
}

function ensurePluginsPackageJson (pluginsRoot) {
    const pkgPath = path.join(pluginsRoot, 'package.json')
    fs.mkdirSync(pluginsRoot, { recursive: true })
    if (!fs.existsSync(pkgPath)) {
        fs.writeFileSync(pkgPath, JSON.stringify({ dependencies: {} }, null, 2) + '\n', 'utf8')
        return
    }
    const parsed = JSON.parse(fs.readFileSync(pkgPath, 'utf8'))
    if (!parsed.dependencies || typeof parsed.dependencies !== 'object') {
        parsed.dependencies = {}
        fs.writeFileSync(pkgPath, JSON.stringify(parsed, null, 2) + '\n', 'utf8')
    }
}

function registerLocalTarball (pluginsRoot, distDir, installPkg) {
    const stageDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tabby-space-pack-'))
    const tarballsDir = path.join(pluginsRoot, '.local-tarballs')
    const tarballName = `${installPkg.name}-${installPkg.version}.tgz`
    const tarballPath = path.join(tarballsDir, tarballName)
    const relativeSpec = `./.local-tarballs/${tarballName}`

    try {
        copyDistAndMeta(distDir, stageDir, installPkg)
        const packRes = spawnSync('npm', ['pack', '--silent'], {
            cwd: stageDir,
            encoding: 'utf8',
            shell: process.platform === 'win32',
        })
        if (packRes.status !== 0) {
            throw new Error(`npm pack failed (${packRes.status}): ${(packRes.stderr || packRes.stdout || '').trim()}`)
        }
        const packedFile = (packRes.stdout || '').trim().split(/\r?\n/).pop() || tarballName
        const packedPath = path.join(stageDir, packedFile)
        if (!fs.existsSync(packedPath)) {
            throw new Error(`Packed tarball not found: ${packedPath}`)
        }
        fs.mkdirSync(tarballsDir, { recursive: true })
        fs.copyFileSync(packedPath, tarballPath)
    } finally {
        fs.rmSync(stageDir, { recursive: true, force: true })
    }

    ensurePluginsPackageJson(pluginsRoot)
    const installRes = spawnSync(
        'npm',
        ['install', '--no-audit', '--no-fund', '--legacy-peer-deps', relativeSpec],
        {
            cwd: pluginsRoot,
            encoding: 'utf8',
            shell: process.platform === 'win32',
        },
    )
    if (installRes.status !== 0) {
        console.warn(`Warning: npm install returned ${installRes.status}; registering ${installPkg.name} directly in plugins/package.json.`)
        const detail = (installRes.stderr || installRes.stdout || '').trim()
        if (detail) {
            console.warn(detail)
        }
        const pkgPath = path.join(pluginsRoot, 'package.json')
        const parsed = JSON.parse(fs.readFileSync(pkgPath, 'utf8'))
        parsed.dependencies = parsed.dependencies || {}
        parsed.dependencies[installPkg.name] = `file:.local-tarballs/${tarballName}`
        fs.writeFileSync(pkgPath, JSON.stringify(parsed, null, 2) + '\n', 'utf8')
    }
    return tarballPath
}

function main () {
    const distDir = path.join(repoDir, 'dist')
    if (!fs.existsSync(path.join(distDir, 'index.js'))) {
        console.error('dist/index.js not found. Run `npm run build` first.')
        process.exit(1)
    }

    const pluginsRoot = resolveTabbyPluginsRoot()
    const targetDir = path.join(pluginsRoot, 'node_modules', 'tabby-space')
    const pkg = JSON.parse(fs.readFileSync(path.join(repoDir, 'package.json'), 'utf8'))
    // Copy only package.json (without devDependencies) and dist/ so Tabby never loads duplicate Angular/tabby-core modules.
    const installPkg = buildInstallPackageJson(pkg)

    const tarballPath = registerLocalTarball(pluginsRoot, distDir, installPkg)

    // Always refresh node_modules/tabby-space so same-version rebuilds deploy the exact latest dist bytes.
    fs.rmSync(targetDir, { recursive: true, force: true })
    copyDistAndMeta(distDir, targetDir, installPkg)

    console.log(`Registered tarball: ${tarballPath}`)
    console.log(`Installed tabby-space into: ${targetDir}`)
    console.log('Restart Tabby completely (Cmd+Q then reopen) to activate.')
}

main()
