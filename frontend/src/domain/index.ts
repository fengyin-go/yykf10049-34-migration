import type { SupplementOptions } from '@/data/identity'
import type { EntryRow } from '@/data/types'

import * as location from './location'
import * as specimen from './specimen'
import * as bag from './bag'
import * as photo from './photo'
import * as route from './route'
import * as env_cond from './env_cond'
import * as stratum from './stratum'
import * as tool from './tool'
import * as contamination from './contamination'
import * as chain from './chain'
import * as label from './label'
import * as preserve from './preserve'
import * as checklist from './checklist'
import * as sync from './sync'
import * as duplicate from './duplicate'
import * as blind from './blind'
import * as borehole from './borehole'
import * as water_sample from './water_sample'
import * as gas from './gas'
import * as geo_desc from './geo_desc'

export type ActionContext = {
  key: string
  row: EntryRow
  action: string
}

export type BeforeActionResult = { ok: boolean; message?: string }

/**
 * 领域模块的统一形状。除 validate / actionTarget 外的钩子都可缺省：
 * - onCreate：登记落盘前补齐系统维护字段（如样品身份、平行样来源链接）。
 * - beforeAction：动作执行前拦截，返回 { ok: false } 阻止流转。
 * - afterAction：动作落盘后联动（如平行确认同步样品待核清单）。
 * - supplementOptions / applySupplement：补认能力（目前仅平行样品实现）。
 */
export interface DomainModule {
  MODULE: string
  ENTITY: string
  NAME: string
  OPERATION_TERM: string
  FIELDS: string[]
  REQUIRED_FIELDS: string[]
  STATUS_ORDER: string[]
  ACTION_RULES: Record<string, string>
  validate(values: Record<string, string>): string[]
  actionTarget(action: string): string | undefined
  domainSnapshot(rows: EntryRow[]): unknown
  onCreate?(entry: EntryRow): void
  beforeAction?(ctx: ActionContext): BeforeActionResult | void
  afterAction?(ctx: ActionContext): void
  supplementOptions?(rowId: number): SupplementOptions
  applySupplement?(rowId: number, sid: string): { ok: boolean; message: string }
}

const DOMAINS: Record<string, DomainModule> = {
  location,
  specimen,
  bag,
  photo,
  route,
  env_cond,
  stratum,
  tool,
  contamination,
  chain,
  label,
  preserve,
  checklist,
  sync,
  duplicate,
  blind,
  borehole,
  water_sample,
  gas,
  geo_desc,
}

export function domainFor(key: string): DomainModule {
  const domain = DOMAINS[key]
  if (!domain) throw new Error(`没有登记名为 ${key} 的本地领域模块`)
  return domain
}
