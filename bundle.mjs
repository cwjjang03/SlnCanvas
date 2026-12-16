import { build } from 'esbuild'
import { Resvg } from '@resvg/resvg-js'
import { mkdirSync, readFileSync, writeFileSync, readdirSync } from 'node:fs'
mkdirSync('dist', { recursive: true })
const mark = readFileSync('ui/mark.svg')
const sizes = [16, 24, 32, 48, 64, 128, 256]
const ico = Buffer.alloc(6 + 16 * sizes.length)
ico.writeUInt16LE(1, 2)
ico.writeUInt16LE(sizes.length, 4)
let offset = ico.length
const frames = sizes.map((w, i) => {
  const raster = new Resvg(mark, { fitTo: { mode: 'width', value: w } }).render()
  if (w === 64) writeFileSync('dist/icon.rgba', raster.pixels)
  const png = raster.asPng()
  const pos = 6 + i * 16
  ico[pos] = ico[pos + 1] = w % 256
  ico.writeUInt16LE(1, pos + 4)
  ico.writeUInt16LE(32, pos + 6)
  ico.writeUInt32LE(png.length, pos + 8)
  ico.writeUInt32LE(offset, pos + 12)
  offset += png.length
  return png
})
writeFileSync('dist/app.ico', Buffer.concat([ico, ...frames]))
const demo = {}
for (const item of readdirSync('example', { recursive: true })) {
  const path = item.replaceAll('\\', '/')
  if (/^(?:[\w.-]+\/)*[\w.-]+\.(?:sln|cs|csproj)$/.test(path) && !/(^|\/)(bin|obj)\//.test(path))
    demo[path] = readFileSync('example/' + path, 'utf8')
}
writeFileSync('dist/demo.json', JSON.stringify(demo))
await build({
  entryPoints: ['ui/app.js'],
  outfile: 'dist/app.js',
  bundle: true,
  format: 'iife',
  minify: true,
  target: 'chrome115',
  legalComments: 'eof',
  logLevel: 'info',
})
