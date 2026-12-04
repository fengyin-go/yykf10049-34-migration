import { registerSpecimenIdentity } from '@/data/identity'
import type { EntryRow } from '@/data/types'

export const MODULE = 'specimen'
export const ENTITY = '样品'
export const NAME = '样品登记'
export const OPERATION_TERM = "样品确认"
export const FIELDS = ["样品编号", "样品类型", "采集深度", "采集重量", "负责人", "附注", "身份编号"]
export const REQUIRED_FIELDS = ["样品编号", "样品类型", "采集深度"]
export const STATUS_ORDER = ["草稿", "待确认", "已确认", "已撤回"]
export const ACTION_RULES: Record<string, string> = {"样品确认": "已确认", "提交确认": "待确认", "撤回记录": "已撤回"}

export function validate(values: Record<string, string>): string[] {
  return REQUIRED_FIELDS.filter((field) => !values[field]?.trim())
}

export function actionTarget(action: string): string | undefined {
  return ACTION_RULES[action]
}

/** 新登记样品立即分配 v2 实物身份；编号重复的不同实物各自持有独立身份。 */
export function onCreate(entry: EntryRow): void {
  registerSpecimenIdentity(entry)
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
