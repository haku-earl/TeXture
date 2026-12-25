// インストーラに同梱する、第三者のライセンスの一覧を作る（SPEC.md §4.11）。
//   npm run licenses             src-tauri/licenses/THIRD_PARTY_LICENSES.txt を作り直す
//   npm run licenses -- --check  今の lockfile と合っているかだけを調べる（CI 用）
// 新しい部品にライセンス文が見つからなければ失敗する。そのときは SAME_AS か extra/ で補う。
import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const output = join(root, 'src-tauri/licenses/THIRD_PARTY_LICENSES.txt')
const extraDir = join(root, 'src-tauri/licenses/extra')

/** ライセンス文が入っていない部品と、同じ文を持つ部品 */
const SAME_AS = {
  'tantivy-bitpacker': 'tantivy',
  'tantivy-columnar': 'tantivy',
  'tantivy-common': 'tantivy',
  ownedbytes: 'tantivy',
  'tantivy-sstable': 'tantivy',
  'tantivy-stacker': 'tantivy',
  'tantivy-query-grammar': 'tantivy',
  'tantivy-tokenizer-api': 'tantivy',
  'alloc-stdlib': 'alloc-no-stdlib',
  selectors: 'cssparser', // MPL-2.0
  htmlescape: 'cssparser', // 3 つから選べるうちの MPL-2.0
  '@mathjax/mathjax-newcm-font': '@mathjax/src',
}
/** 配布元から写したライセンス文（extra/）を使う部品 */
const EXTRA = {
  'webview2-com': ['webview2-rs.txt'],
  'webview2-com-macros': ['webview2-rs.txt'],
  // Microsoft の WebView2Loader を含む
  'webview2-com-sys': ['webview2-rs.txt', 'webview2-sdk.txt'],
}
/** 別の作者のコードやデータを中に含むので、下のフォルダのライセンス文も集める部品 */
const NESTED = new Set(['aws-lc-sys', 'ring', 'pdfjs-dist'])
/** devDependencies だが、実行時の部分がアプリに入るもの */
const BUNDLED_DEV = ['svelte', 'esm-env']

const LICENSE_FILE = /^(licen[cs]e|copying|copyright|notice|unlicense)/i
const byText = (a, b) => (a < b ? -1 : a > b ? 1 : 0)

function licenseFiles(dir, nested) {
  return readdirSync(dir, { withFileTypes: true })
    .sort((a, b) => byText(a.name, b.name))
    .flatMap((entry) => {
      const path = join(dir, entry.name)
      if (entry.isDirectory()) return nested && entry.name !== 'node_modules' ? licenseFiles(path, true) : []
      return LICENSE_FILE.test(entry.name) ? [path] : []
    })
}

/** ビルドのときだけ使うものとテスト用を除いた、Windows 版に入る crate */
function rustPackages() {
  const metadata = JSON.parse(
    execFileSync(
      'cargo',
      ['metadata', '--format-version', '1', '--locked', '--filter-platform', 'x86_64-pc-windows-msvc'],
      { cwd: join(root, 'src-tauri'), encoding: 'utf-8', maxBuffer: 2 ** 28, stdio: ['ignore', 'pipe', 'inherit'] },
    ),
  )
  const nodes = new Map(metadata.resolve.nodes.map((node) => [node.id, node]))
  const used = new Set()
  const visit = (id) => {
    if (used.has(id)) return
    used.add(id)
    for (const dep of nodes.get(id).deps) {
      if (dep.dep_kinds.some(({ kind }) => kind === null)) visit(dep.pkg)
    }
  }
  visit(metadata.resolve.root)
  used.delete(metadata.resolve.root)
  return metadata.packages
    .filter(({ id }) => used.has(id))
    .map((p) => ({
      name: p.name,
      version: p.version,
      license: p.license ?? '',
      url: p.repository ?? `https://crates.io/crates/${p.name}`,
      dir: dirname(p.manifest_path),
    }))
}

function npmPackages() {
  const lock = JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf-8')).packages
  return Object.entries(lock)
    .map(([path, p]) => ({ path, name: path.split('node_modules/').pop(), ...p }))
    .filter((p) => p.path && !p.optional && (!p.dev || BUNDLED_DEV.includes(p.name)))
    .map((p) => ({
      name: p.name,
      version: p.version,
      license: p.license ?? '',
      url: `https://www.npmjs.com/package/${p.name}`,
      dir: join(root, p.path),
    }))
}

const packages = [...rustPackages(), ...npmPackages()].sort(
  (a, b) => byText(a.name, b.name) || byText(a.version, b.version),
)

function textsOf(p) {
  const files = EXTRA[p.name]?.map((name) => join(extraDir, name)) ?? licenseFiles(p.dir, NESTED.has(p.name))
  if (files.length > 0 || !SAME_AS[p.name]) return files
  const other = packages.find(({ name }) => name === SAME_AS[p.name])
  return other ? licenseFiles(other.dir, false) : []
}

/** 空白の違いだけの文は 1 つにまとめる */
const texts = new Map()
function add(label, file) {
  const text = readFileSync(file, 'utf-8').replace(/\r\n?/g, '\n').replace(/^\uFEFF/, '')
  const key = text.replace(/\s+/g, ' ').trim()
  if (!texts.has(key)) texts.set(key, { text: text.replace(/[ \t]+$/gm, '').replace(/^\n+|\n+$/g, ''), users: new Set() })
  texts.get(key).users.add(label)
}

const missing = []
add('Rust standard library', join(extraDir, 'rust-std.txt'))
for (const p of packages) {
  const files = textsOf(p)
  if (files.length === 0) missing.push(`${p.name} ${p.version} (${p.license}) ${p.url}`)
  for (const file of files) add(`${p.name} ${p.version}`, file)
}
if (missing.length > 0) {
  console.error(`ライセンス文が見つかりません。scripts/licenses.mjs の SAME_AS か EXTRA に足してください:\n${missing.join('\n')}`)
  process.exit(1)
}

const line = '='.repeat(78)
const result = [
  'TeXture が使っている第三者のソフトウェアとライセンス',
  '',
  'このファイルは npm run licenses で作ったものです。前半が部品の一覧、後半がライセンス文です。',
  '各部品のソースコード（MPL-2.0 のものを含む）は、一覧の URL から入手できます。',
  '',
  line,
  '',
  'Rust standard library (MIT OR Apache-2.0)\n    https://github.com/rust-lang/rust',
  ...packages.map((p) => `${p.name} ${p.version} (${p.license})\n    ${p.url}`),
  ...[...texts.values()].flatMap(({ text, users }) => ['', line, `対象: ${[...users].join(', ')}`, line, '', text]),
  '',
].join('\n')

if (process.argv.includes('--check')) {
  const current = existsSync(output) ? readFileSync(output, 'utf-8').replace(/\r\n/g, '\n') : ''
  if (current !== result) {
    console.error('ライセンスの一覧が今の依存関係と合っていません。npm run licenses で作り直してください。')
    process.exit(1)
  }
  console.log(`ライセンスの一覧は最新です（${packages.length} 件）`)
} else {
  writeFileSync(output, result)
  console.log(`${packages.length} 件の部品、${texts.size} 種類のライセンス文を書き出しました`)
}
