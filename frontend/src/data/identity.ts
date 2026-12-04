import { allRows, listRows, saveRows } from './local-store'
import type { EntryRow } from './types'

// v2 样品身份映射：给每一条样品登记行分配稳定的实物身份（身份编号），
// 平行样品不再只凭显示编号引用原样，而是通过映射挂到唯一的实物身份上。
//
// 关键约束：
// - 身份按「模块 + 本地行号」确定生成（SP2-XXXX），同一行重复迁移、重新打开、
//   新旧版本并发打开得到的都是同一个身份，不会重复分配，也不会按显示编号合并实物。
// - 平行样的来源链接一旦确定（resolved / supplemented）就不再改写，
//   旧确认不会被改挂到另一原样。
// - 来源不唯一（多个样品同编号）或找不到来源的平行样：保留原始编号，
//   置为「待补认」，等待人工补认，迁移不会替它指派身份。

export const SPECIMEN_MODULE = 'specimen'
export const DUPLICATE_MODULE = 'duplicate'
export const IDENTITY_FIELD = '身份编号'
export const LINK_FIELD = '来源身份'
export const SUPPLEMENT_STATUS = '待补认'
export const CONFIRMED_STATUS = '已确认'
export const WITHDRAWN_STATUS = '已撤回'
export const REVIEW_STATUS = '待确认'
export const SYNC_TRACE_FIELD = '平行确认同步'

const MAPPING_KEY = 'field-sampler:identity-v2'

export type DuplicateLinkState = 'resolved' | 'ambiguous' | 'unmatched' | 'supplemented'

export type DuplicateLink = {
  /** 迁移时平行样「原始样品」字段里的旧值，永久保留用于回查。 */
  legacyRef: string
  state: DuplicateLinkState
  /** 已确定的实物身份；未确定时为 null。 */
  sid: string | null
  /** 歧义时的候选实物身份（迁移时的快照，仅供查阅）。 */
  candidates: string[]
  updatedAt: string
}

export type IdentityMapping = {
  version: 2
  /** 样品行号 -> 实物身份与迁移时的样品编号。 */
  specimens: Record<string, { sid: string; code: string }>
  /** 平行样行号 -> 来源链接。 */
  duplicates: Record<string, DuplicateLink>
}

export type SupplementCandidate = { sid: string; code: string; rowId: string }

export type SupplementOptions = {
  needed: boolean
  legacyRef: string
  state: DuplicateLinkState | null
  candidates: SupplementCandidate[]
}

/** 实物身份由本地行号确定生成：同一行永远得到同一个身份，与显示编号无关。 */
export function specimenSid(rowId: number | string): string {
  const n = Number(rowId) || 0
  return `SP2-${String(n).padStart(4, '0')}`
}

function emptyMapping(): IdentityMapping {
  return { version: 2, specimens: {}, duplicates: {} }
}

export function loadMapping(): IdentityMapping {
  if (typeof window === 'undefined' || !window.localStorage) {
    return emptyMapping()
  }
  try {
    const raw = window.localStorage.getItem(MAPPING_KEY)
    if (!raw) {
      return emptyMapping()
    }
    const parsed = JSON.parse(raw) as Partial<IdentityMapping>
    return {
      version: 2,
      specimens: { ...(parsed.specimens ?? {}) },
      duplicates: { ...(parsed.duplicates ?? {}) },
    }
  } catch {
    return emptyMapping()
  }
}

export function saveMapping(mapping: IdentityMapping): void {
  if (typeof window !== 'undefined' && window.localStorage) {
    window.localStorage.setItem(MAPPING_KEY, JSON.stringify(mapping))
  }
}

function buildLink(legacyRef: string, specimenRows: EntryRow[]): DuplicateLink {
  const now = new Date().toISOString()
  const matches = legacyRef
    ? specimenRows.filter((row) => String(row['样品编号'] ?? '') === legacyRef)
    : []
  const sids = matches.map((row) => String(row[IDENTITY_FIELD] ?? '')).filter(Boolean)
  if (sids.length === 1) {
    return { legacyRef, state: 'resolved', sid: sids[0], candidates: sids, updatedAt: now }
  }
  if (sids.length > 1) {
    return { legacyRef, state: 'ambiguous', sid: null, candidates: sids, updatedAt: now }
  }
  return { legacyRef, state: 'unmatched', sid: null, candidates: [], updatedAt: now }
}

/** 把链接状态落到平行样行上：来源身份列 + 待补认状态；原始编号字段永不改写。 */
function applyLinkToRow(row: EntryRow, link: DuplicateLink): EntryRow {
  const patch: Record<string, string | boolean> = {}
  const sidValue = link.sid ?? ''
  if (row[LINK_FIELD] === undefined || String(row[LINK_FIELD]) !== sidValue) {
    patch[LINK_FIELD] = sidValue
  }
  const needsSupplement = link.state === 'ambiguous' || link.state === 'unmatched'
  if (needsSupplement && row.status !== CONFIRMED_STATUS && row.status !== SUPPLEMENT_STATUS) {
    // 办结的旧确认保持原状仍可查；其余未确定来源的一律待补认。
    patch.status = SUPPLEMENT_STATUS
    patch.pending = true
  }
  if (!needsSupplement && link.sid && row.status === SUPPLEMENT_STATUS) {
    // 链接已在别处（如另一个标签页）补认完成，本机行状态自愈跟上。
    patch.status = REVIEW_STATUS
    patch.pending = true
  }
  if (Object.keys(patch).length === 0) {
    return row
  }
  return { ...row, ...patch }
}

/**
 * v1 -> v2 迁移。幂等：重复执行、重新打开、新旧版本并发打开都收敛到同一份映射。
 * 只在有变化时写盘。
 */
export function migrateToV2(): { changed: boolean } {
  allRows() // 确保 localStorage 已播种
  const mapping = loadMapping()
  let mappingChanged = false
  let rowsChanged = false

  // 1. 样品登记：每一行（每一个实物）一个身份，编号重复的行各自独立。
  const specimenRows = listRows(SPECIMEN_MODULE)
  const nextSpecimens = specimenRows.map((row) => {
    const key = String(row.id)
    let entry = mapping.specimens[key]
    if (!entry) {
      entry = { sid: specimenSid(row.id), code: String(row['样品编号'] ?? '') }
      mapping.specimens[key] = entry
      mappingChanged = true
    }
    if (String(row[IDENTITY_FIELD] ?? '') !== entry.sid) {
      rowsChanged = true
      return { ...row, [IDENTITY_FIELD]: entry.sid }
    }
    return row
  })
  if (rowsChanged) {
    saveRows(SPECIMEN_MODULE, nextSpecimens)
  }
  const effectiveSpecimens = rowsChanged ? nextSpecimens : specimenRows

  // 2. 平行样品：按旧引用解析来源身份；已有链接的绝不改写。
  const duplicateRows = listRows(DUPLICATE_MODULE)
  let duplicateChanged = false
  const nextDuplicates = duplicateRows.map((row) => {
    const key = String(row.id)
    let link = mapping.duplicates[key]
    if (!link) {
      link = buildLink(String(row['原始样品'] ?? ''), effectiveSpecimens)
      mapping.duplicates[key] = link
      mappingChanged = true
    }
    const patched = applyLinkToRow(row, link)
    if (patched !== row) {
      duplicateChanged = true
      return patched
    }
    return row
  })
  if (duplicateChanged) {
    saveRows(DUPLICATE_MODULE, nextDuplicates)
    rowsChanged = true
  }

  if (mappingChanged) {
    saveMapping(mapping)
  }
  return { changed: mappingChanged || rowsChanged }
}

/** 新登记样品：立即分配实物身份并登记进映射。 */
export function registerSpecimenIdentity(entry: EntryRow): void {
  const sid = specimenSid(entry.id)
  entry[IDENTITY_FIELD] = sid
  const mapping = loadMapping()
  mapping.specimens[String(entry.id)] = { sid, code: String(entry['样品编号'] ?? '') }
  saveMapping(mapping)
}

/** 新登记平行样：立即按当前样品登记解析来源链接。 */
export function linkNewDuplicate(entry: EntryRow): void {
  const mapping = loadMapping()
  const link = buildLink(String(entry['原始样品'] ?? ''), listRows(SPECIMEN_MODULE))
  mapping.duplicates[String(entry.id)] = link
  saveMapping(mapping)
  const patched = applyLinkToRow(entry, link)
  Object.assign(entry, patched)
}

export function duplicateLink(rowId: number | string): DuplicateLink | null {
  return loadMapping().duplicates[String(rowId)] ?? null
}

/**
 * 补认：仅限来源未确定（ambiguous / unmatched）的平行样，且只能补认一次。
 * 已确定来源的链接拒绝改挂，保证旧确认不会被挪到另一原样。
 */
export function supplementDuplicate(
  rowId: number,
  sid: string,
): { ok: boolean; message: string } {
  migrateToV2()
  const mapping = loadMapping()
  const link = mapping.duplicates[String(rowId)]
  if (!link) {
    return { ok: false, message: '没有找到该平行样的迁移记录' }
  }
  if (link.state === 'resolved' || link.state === 'supplemented') {
    return { ok: false, message: '该平行样来源已确定，不能改挂其他原样' }
  }
  const options = supplementOptions(rowId)
  if (!options.candidates.some((item) => item.sid === sid)) {
    return { ok: false, message: `身份 ${sid} 不在可补认的实物候选中` }
  }
  mapping.duplicates[String(rowId)] = {
    ...link,
    state: 'supplemented',
    sid,
    updatedAt: new Date().toISOString(),
  }
  saveMapping(mapping)
  const rows = listRows(DUPLICATE_MODULE)
  const index = rows.findIndex((row) => Number(row.id) === rowId)
  if (index >= 0) {
    const next = [...rows]
    next[index] = { ...rows[index], [LINK_FIELD]: sid, status: REVIEW_STATUS, pending: true }
    saveRows(DUPLICATE_MODULE, next)
  }
  return { ok: true, message: `平行样已补认来源 ${sid}，原编号 ${link.legacyRef} 保留可查` }
}

/** 补认弹窗所需的候选实物列表；不需要补认时 needed=false。 */
export function supplementOptions(rowId: number): SupplementOptions {
  const link = duplicateLink(rowId)
  if (!link || (link.state !== 'ambiguous' && link.state !== 'unmatched')) {
    return { needed: false, legacyRef: link?.legacyRef ?? '', state: link?.state ?? null, candidates: [] }
  }
  const specimenRows = listRows(SPECIMEN_MODULE)
  const pool =
    link.state === 'ambiguous'
      ? specimenRows.filter((row) => String(row['样品编号'] ?? '') === link.legacyRef)
      : specimenRows
  return {
    needed: true,
    legacyRef: link.legacyRef,
    state: link.state,
    candidates: pool.map((row) => ({
      sid: String(row[IDENTITY_FIELD] ?? ''),
      code: String(row['样品编号'] ?? ''),
      rowId: String(row.id),
    })),
  }
}

/** 平行确认结果同步到样品待核清单：原样回到待确认并挂上追溯记录。 */
export function syncSpecimenReview(sid: string, duplicateCode: string): void {
  const rows = listRows(SPECIMEN_MODULE)
  const index = rows.findIndex((row) => String(row[IDENTITY_FIELD] ?? '') === sid)
  if (index < 0) {
    return
  }
  const row = rows[index]
  if (row.status === WITHDRAWN_STATUS) {
    return
  }
  const next = [...rows]
  next[index] = {
    ...row,
    status: REVIEW_STATUS,
    pending: true,
    [SYNC_TRACE_FIELD]: `平行样 ${duplicateCode} 已确认`,
  }
  saveRows(SPECIMEN_MODULE, next)
}
