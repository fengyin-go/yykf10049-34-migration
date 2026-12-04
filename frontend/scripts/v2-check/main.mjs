// v2 样品身份映射验收脚本：migrate / reopen / clobber 三个场景。
import './shim.mjs'
import assert from 'node:assert/strict'
import fs from 'node:fs'

import {
  applySupplement,
  createEntry,
  listEntries,
  runAction,
  supplementOptions,
} from '@/api/local-service'
import {
  duplicateLink,
  loadMapping,
  migrateToV2,
} from '@/data/identity'
import { SEED_ROWS } from '@/data/seed'

const scenario = process.argv[2]
const snapshotFile = process.env.V2_SNAPSHOT

function entries() {
  return JSON.parse(globalThis.localStorage.getItem('field-sampler:entries'))
}

function specimenRow(id) {
  return entries().specimen.find((row) => row.id === id)
}

function duplicateRow(id) {
  return entries().duplicate.find((row) => row.id === id)
}

function saveSnapshot() {
  fs.writeFileSync(
    snapshotFile,
    JSON.stringify({ mapping: loadMapping(), entries: entries() }, null, 2),
  )
}

function loadSnapshot() {
  return JSON.parse(fs.readFileSync(snapshotFile, 'utf8'))
}

function assertIdentitiesMatch(snapshot) {
  for (const row of snapshot.entries.specimen) {
    const current = specimenRow(row.id)
    assert.equal(current['身份编号'], row['身份编号'], `样品行 ${row.id} 的身份编号变了`)
  }
  const mapping = loadMapping()
  assert.deepEqual(mapping, snapshot.mapping, '身份映射表在重开/并发后被改写')
}

if (scenario === 'migrate') {
  // 播种 v1 形状的存量数据：无身份字段、无映射表。
  globalThis.localStorage.setItem('field-sampler:entries', JSON.stringify(SEED_ROWS))

  const first = migrateToV2()
  assert.equal(first.changed, true, '首次迁移应有变化')

  // 1) 两个编号相同的旧样 -> 两个独立实物身份
  assert.equal(specimenRow(1)['样品编号'], 'SAMPLE-0001')
  assert.equal(specimenRow(4)['样品编号'], 'SAMPLE-0001')
  assert.equal(specimenRow(1)['身份编号'], 'SP2-0001')
  assert.equal(specimenRow(4)['身份编号'], 'SP2-0004')
  assert.notEqual(specimenRow(1)['身份编号'], specimenRow(4)['身份编号'], '同编号实物被合并')

  // 2) 歧义平行样：保留原编号 + 待补认，不分配来源身份
  assert.equal(duplicateRow(1)['原始样品'], 'SAMPLE-0001')
  assert.equal(duplicateRow(1).status, '待补认')
  assert.equal(duplicateRow(1)['来源身份'], '')
  assert.equal(duplicateLink(1).state, 'ambiguous')
  assert.deepEqual(duplicateLink(1).candidates.sort(), ['SP2-0001', 'SP2-0004'])

  // 3) 唯一来源平行样：升级后可直接确认
  assert.equal(duplicateRow(2).status, '待确认')
  assert.equal(duplicateRow(2)['来源身份'], 'SP2-0002')
  const blocked = runAction('duplicate', 1, '平行确认')
  assert.equal(blocked.ok, false, '待补认的平行样不应能直接平行确认')
  const confirmed = runAction('duplicate', 2, '平行确认')
  assert.equal(confirmed.ok, true, '唯一来源的旧平行样升级后应能平行确认')
  assert.equal(duplicateRow(2).status, '已确认')
  // 确认结果同步到样品待核清单
  assert.equal(specimenRow(2).status, '待确认')
  assert.equal(specimenRow(2).pending, true)
  assert.match(String(specimenRow(2)['平行确认同步']), /DUPL-0002/)

  // 4) 办结的旧确认仍可查
  const done = listEntries('duplicate', { 平行编号: 'DUPL-0003' })
  assert.equal(done.total, 1)
  assert.equal(done.items[0].status, '已确认')
  assert.equal(done.items[0]['来源身份'], 'SP2-0003')

  // 5) 历史记录沿原引用回查：流转链条等模块不被迁移触碰
  assert.equal(entries().chain[0]['样品编号'], 'SAMPLE-0001')
  assert.equal(entries().chain[0]['身份编号'], undefined)

  // 6) 幂等：再迁移一次不应有任何变化
  const second = migrateToV2()
  assert.equal(second.changed, false, '重复迁移应完全幂等')

  // 7) 补认：候选为两个同编号实物；补认后原值与实物都可查；不可改挂
  const options = supplementOptions('duplicate', 1)
  assert.equal(options.needed, true)
  assert.equal(options.legacyRef, 'SAMPLE-0001')
  assert.deepEqual(options.candidates.map((c) => c.sid).sort(), ['SP2-0001', 'SP2-0004'])
  const badPick = applySupplement('duplicate', 1, 'SP2-0002')
  assert.equal(badPick.ok, false, '候选之外的身份不能补认')
  const picked = applySupplement('duplicate', 1, 'SP2-0004')
  assert.equal(picked.ok, true)
  assert.equal(duplicateRow(1)['原始样品'], 'SAMPLE-0001', '补认后原编号必须保留')
  assert.equal(duplicateRow(1)['来源身份'], 'SP2-0004', '补认后实物身份可查')
  assert.equal(duplicateRow(1).status, '待确认')
  const repick = applySupplement('duplicate', 1, 'SP2-0001')
  assert.equal(repick.ok, false, '已补认的平行样不能改挂另一原样')
  const confirmAfter = runAction('duplicate', 1, '平行确认')
  assert.equal(confirmAfter.ok, true, '补认后应能办理平行确认')
  assert.equal(specimenRow(4).status, '待确认', '确认结果应同步到补认实物的待核清单')

  // 8) 已确定来源的链接不被后续迁移改挂
  migrateToV2()
  assert.equal(duplicateLink(1).sid, 'SP2-0004')
  assert.equal(duplicateLink(2).sid, 'SP2-0002')

  // 9) 新登记：样品立即获得身份；平行样按映射解析来源
  const made = createEntry('specimen', { 样品编号: 'SAMPLE-0002', 样品类型: '土样', 采集深度: '1m' })
  assert.equal(made.ok, true)
  assert.equal(specimenRow(5)['身份编号'], 'SP2-0005', '新样品应获得独立身份而非并入同编号实物')
  const dupUnique = createEntry('duplicate', { 平行编号: 'DUPL-9001', 原始样品: 'SAMPLE-0003', 采样比例: '1:1' })
  assert.equal(dupUnique.ok, true)
  assert.equal(duplicateRow(4)['来源身份'], 'SP2-0003')
  const dupNone = createEntry('duplicate', { 平行编号: 'DUPL-9002', 原始样品: 'NOPE-1', 采样比例: '1:1' })
  assert.equal(dupNone.ok, true)
  assert.equal(duplicateRow(5).status, '待补认')
  assert.equal(duplicateRow(5)['原始样品'], 'NOPE-1')

  saveSnapshot()
  console.log('migrate 场景通过')
} else if (scenario === 'reopen') {
  // 新进程 + 同一份存储 = 重新打开浏览器：身份与映射必须原样还在
  const snapshot = loadSnapshot()
  const result = migrateToV2()
  assert.equal(result.changed, false, '重新打开不应产生任何新分配')
  assertIdentitiesMatch(snapshot)
  assert.equal(duplicateLink(1).sid, 'SP2-0004', '重开后补认结果被改挂')
  assert.equal(duplicateRow(1)['原始样品'], 'SAMPLE-0001')
  console.log('reopen 场景通过')
} else if (scenario === 'clobber') {
  // 模拟旧版本标签页用升级前的缓存整包写回：身份字段丢失、状态回退，映射表不动
  const stored = entries()
  for (const row of stored.specimen) {
    delete row['身份编号']
    delete row['平行确认同步']
  }
  for (const row of stored.duplicate) {
    delete row['来源身份']
  }
  stored.duplicate[0].status = '草稿'
  stored.duplicate[1].status = '待确认'
  globalThis.localStorage.setItem('field-sampler:entries', JSON.stringify(stored))

  migrateToV2()
  const snapshot = loadSnapshot()
  assertIdentitiesMatch(snapshot)
  assert.equal(specimenRow(1)['身份编号'], 'SP2-0001', '旧版本写回后身份被重新分配')
  assert.equal(duplicateRow(1)['来源身份'], 'SP2-0004', '旧版本写回后来源身份应自愈')
  assert.equal(duplicateRow(2)['来源身份'], 'SP2-0002')
  console.log('clobber 场景通过')
} else if (scenario === 'migrate-only') {
  // 供并发场景使用：只执行迁移，不断言
  migrateToV2()
  console.log('migrate-only 完成')
} else if (scenario === 'check') {
  // 并发/任意交错执行后的不变量：每行恰好一个确定身份，链接与行数据一致
  const stored = entries()
  for (const row of stored.specimen) {
    assert.equal(row['身份编号'], `SP2-${String(row.id).padStart(4, '0')}`, `样品行 ${row.id} 身份不符合确定生成规则`)
  }
  const sids = stored.specimen.map((row) => row['身份编号'])
  assert.equal(new Set(sids).size, sids.length, '不同实物被合并到同一身份')
  const mapping = loadMapping()
  for (const row of stored.specimen) {
    assert.equal(mapping.specimens[String(row.id)]?.sid, row['身份编号'], `样品行 ${row.id} 出现多份身份映射`)
  }
  for (const row of stored.duplicate) {
    const link = mapping.duplicates[String(row.id)]
    assert.ok(link, `平行样 ${row.id} 缺少来源链接`)
    assert.equal(row['来源身份'], link.sid ?? '', `平行样 ${row.id} 行内来源身份与映射不一致`)
  }
  assert.equal(duplicateRow(1).status, '待补认')
  assert.equal(duplicateRow(1)['原始样品'], 'SAMPLE-0001')
  console.log('check 场景通过')
} else {
  throw new Error(`未知场景 ${scenario}`)
}
