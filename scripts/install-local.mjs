#!/usr/bin/env node
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { fileURLToPath } from 'url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const repoDir = path.resolve(__dirname, '..')

function resolveTabbyPluginsDir () {
    if (process.platform === 'darwin') {
        return path.join(os.homedir(), 'Library', 'Application Support', 'tabby', 'plugins', 'node_modules', 'tabby-space')
    }
    if (process.platform === 'win32') {
        const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming')
        return path.join(appData, 'tabby', 'plugins', 'node_modules', 'tabby-space')
    }
    const configHome = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config')
    return path.join(configHome, 'tabby', 'plugins', 'node_modules', 'tabby-space')
}

function main () {
    const distDir = path.join(repoDir, 'dist')
    if (!fs.existsSync(path.join(distDir, 'index.js'))) {
        console.error('dist/index.js not found. Run `npm run build` first.')
        process.exit(1)
    }

    const targetDir = resolveTabbyPluginsDir()
    fs.rmSync(targetDir, { recursive: true, force: true })
    fs.mkdirSync(targetDir, { recursive: true })

    // Copy only package.json (without devDependencies) and dist/ so Tabby never loads duplicate Angular/tabby-core modules.
    const pkg = JSON.parse(fs.readFileSync(path.join(repoDir, 'package.json'), 'utf8'))
    const installPkg = {
        name: pkg.name,
        version: pkg.version,
        description: pkg.description,
        keywords: pkg.keywords,
        main: pkg.main,
        author: pkg.author,
        license: pkg.license,
    }
    fs.writeFileSync(path.join(targetDir, 'package.json'), JSON.stringify(installPkg, null, 2) + '\n', 'utf8')
    fs.cpSync(distDir, path.join(targetDir, 'dist'), {
        recursive: true,
        filter: src => path.basename(src) !== '.audit',
    })

    console.log(`Installed tabby-space into: ${targetDir}`)
    console.log('Restart Tabby completely (Cmd+Q then reopen) to activate.')
}

main()
