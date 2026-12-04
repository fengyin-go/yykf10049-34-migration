// 文件版 localStorage：让多个 node 进程共享同一份“浏览器存储”，模拟重新打开与多标签。
import fs from 'node:fs'

const file = process.env.V2_STORAGE
if (!file) {
  throw new Error('缺少 V2_STORAGE 环境变量')
}

let data = {}
try {
  data = JSON.parse(fs.readFileSync(file, 'utf8'))
} catch {
  data = {}
}

function persist() {
  // 原子写入：模拟真实 localStorage 的按键原子性，避免测试脚本自身写出半截文件
  const tmp = `${file}.${process.pid}.tmp`
  fs.writeFileSync(tmp, JSON.stringify(data))
  fs.renameSync(tmp, file)
}

const storage = {
  getItem: (k) => (k in data ? data[k] : null),
  setItem: (k, v) => {
    data[k] = String(v)
    persist()
  },
  removeItem: (k) => {
    delete data[k]
    persist()
  },
  clear: () => {
    data = {}
    persist()
  },
  key: (i) => Object.keys(data)[i] ?? null,
  get length() {
    return Object.keys(data).length
  },
}

globalThis.window = { localStorage: storage }
globalThis.localStorage = storage
