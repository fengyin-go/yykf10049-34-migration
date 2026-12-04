import {
  duplicateLink,
  linkNewDuplicate,
  supplementDuplicate,
  supplementOptions as loadSupplementOptions,
  syncSpecimenReview,
  type SupplementOptions,
} from '@/data/identity'
import type { EntryRow } from '@/data/types'

export const MODULE = 'duplicate'
export const ENTITY = '平行样'
export const NAME = '平行样品'
export const OPERATION_TERM = "平行确认"
export const FIELDS = ["平行编号", "原始样品", "采样比例", "用途说明", "负责人", "附注", "来源身份"]
export const REQUIRED_FIELDS = ["平行编号", "原始样品", "采样比例"]
export const STATUS_ORDER = ["草稿", "待确认", "待补认", "已确认", "已撤回"]
export const ACTION_RULES: Record<string, string> = {"平行确认": "已确认", "提交确认": "待确认", "撤回记录": "已撤回"}

export function validate(values: Record<string, string>): string[] {
  return REQUIRED_FIELDS.filter((field) => !values[field]?.trim())
}

export function actionTarget(action: string): string | undefined {
  return ACTION_RULES[action]
}

/** 新登记平行样立即按样品身份映射解析来源；来源不唯一则保留原编号并待补认。 */
export function onCreate(entry: EntryRow): void {
  linkNewDuplicate(entry)
}

/** 平行确认必须挂在唯一的实物身份上：来源未确定的先补认，确认后不得改挂。 */
export function beforeAction(ctx: { row: EntryRow; action: string }): { ok: boolean; message?: string } | void {
  if (ctx.action !== '平行确认') {
    return
  }
  const link = duplicateLink(Number(ctx.row.id))
  if (!link || !link.sid) {
    return { ok: false, message: '该平行样的原始样品来源未唯一确定，请先补认来源再办理平行确认' }
  }
}

/** 平行确认落盘后，把确认结果沿身份映射同步到原样的待核清单。 */
export function afterAction(ctx: { row: EntryRow; action: string }): void {
  if (ctx.action !== '平行确认') {
    return
  }
  const link = duplicateLink(Number(ctx.row.id))
  if (!link?.sid) {
    return
  }
  syncSpecimenReview(link.sid, String(ctx.row['平行编号'] ?? ''))
}

export function supplementOptions(rowId: number): SupplementOptions {
  return loadSupplementOptions(rowId)
}

export function applySupplement(rowId: number, sid: string): { ok: boolean; message: string } {
  return supplementDuplicate(rowId, sid)
}

export function domainSnapshot(rows: EntryRow[]) {
  return {
    module: MODULE,
    entity: ENTITY,
    artifact: `${ENTITY}状态记录`,
    count: rows.length,
    abnormal: rows.filter((row) => row.abnormal).length,
    byStatus: Object.fromEntries(
      STATUS_ORDER.map((status) => [status, rows.filter((row) => row.status === status).length]),
    ),
  }
}
