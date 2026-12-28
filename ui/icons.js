import {
  createElement,
  Boxes,
  Box,
  FolderOpen,
  Folder,
  PanelsTopLeft,
  Palette,
  BookOpen,
  ArrowDownRight,
  RefreshCw,
  Save,
  ChevronsDownUp,
  ChevronLeft,
  CornerLeftUp,
  ChevronDown,
  ChevronRight,
  PanelLeft,
  PanelsLeftRight,
  Search,
  X,
  Workflow,
  CodeXml,
  ScanSearch,
  ArrowRightLeft,
  ArrowUpRight,
  Download,
  Maximize2,
  Minimize2,
  Minus,
  Plus,
  Scan,
  Copy,
  SquareTerminal,
  ArrowUp,
  Square,
  GitBranch,
  Waypoints,
  Layers,
  Globe,
  Database,
  Send,
  Braces,
  Cpu,
  FlaskConical,
  Server,
  Cog,
  FileCode2,
  Package,
  TriangleAlert,
  UserRound,
} from 'lucide'
const icons = {
  account: UserRound,
  palette: Palette,
  book: BookOpen,
  dive: ArrowDownRight,
  launch: ArrowUpRight,
  left: ChevronLeft,
  up: CornerLeftUp,
  solution: Boxes,
  box: Box,
  open: FolderOpen,
  folder: Folder,
  down: ChevronDown,
  right: ChevronRight,
  refresh: RefreshCw,
  save: Save,
  fold: ChevronsDownUp,
  panel: PanelLeft,
  reading: PanelsLeftRight,
  search: Search,
  x: X,
  graph: Workflow,
  code: CodeXml,
  focus: ScanSearch,
  orient: ArrowRightLeft,
  download: Download,
  expand: Maximize2,
  shrink: Minimize2,
  minus: Minus,
  plus: Plus,
  fit: Scan,
  copy: Copy,
  bot: SquareTerminal,
  send: ArrowUp,
  stop: Square,
  branch: GitBranch,
  link: Waypoints,
  layers: Layers,
  web: Globe,
  data: Database,
  mail: Send,
  shared: Braces,
  cpu: Cpu,
  test: FlaskConical,
  server: Server,
  worker: Cog,
  file: FileCode2,
  package: Package,
  warn: TriangleAlert,
  ui: PanelsTopLeft,
}
export function icon(name, size = 16, color) {
  const svg = createElement(icons[name] || Box)
  svg.setAttribute('width', size)
  svg.setAttribute('height', size)
  svg.setAttribute('stroke-width', '1.8')
  if (color) svg.style.color = color
  return svg
}
export function setIcon(btn, name) {
  btn.replaceChildren(icon(name))
}
export function projectStyle(project) {
  const name = project.name.toLowerCase()
  if (project.warning && !project.files.length) return ['warn', 'var(--warm)']
  if (/test|spec/.test(name)) return ['test', 'var(--secondary)']
  if (/api|web|http/.test(name)) return ['web', 'var(--detail)']
  if (/worker|jobs|batch/.test(name)) return ['worker', 'var(--secondary)']
  if (/data|storage|persistence|repo/.test(name)) return ['data', 'var(--warm)']
  if (/messag|notification|mail|event/.test(name)) return ['mail', 'var(--detail)']
  if (/shared|common|util/.test(name)) return ['shared', 'var(--secondary)']
  if (/core|domain|runtime/.test(name)) return ['layers', 'var(--primary)']
  if (/editor|ui|client/.test(name)) return ['ui', 'var(--detail)']
  if (project.lang === 'C++') return ['cpu', 'var(--detail)']
  return ['package', 'var(--secondary)']
}
