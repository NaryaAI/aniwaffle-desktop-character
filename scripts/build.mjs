// Cross-platform build steps for package.json `build` (works in bash, cmd.exe, and PowerShell).
import fs from 'node:fs'
import path from 'node:path'

const mode = process.argv[2]
if (mode === '--clean') {
  fs.rmSync('dist', { recursive: true, force: true })
} else if (mode === '--copy') {
  const srcDir = path.join('src', 'renderer')
  const outDir = path.join('dist', 'renderer')
  fs.mkdirSync(outDir, { recursive: true })
  for (const entry of fs.readdirSync(srcDir)) {
    if (entry.endsWith('.html') || entry.endsWith('.css')) {
      fs.copyFileSync(path.join(srcDir, entry), path.join(outDir, entry))
    }
  }
} else {
  throw new Error(`Usage: node scripts/build.mjs <--clean|--copy>`)
}
