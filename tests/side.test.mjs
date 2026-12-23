/**
 * side.js 单测：端前缀派生与存储 key 隔离
 * 运行：node --test tests/
 * node ESM 里 import.meta.env 为 undefined，detectSide 缺省回退 'b'，
 * 因此这里断言的是「B 端默认形态」，同时验证模块能被 node 安全导入（不抛错）。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { SIDE, SIDE_PREFIX, SIDE_LABEL, sideKey, DEPLOY_BASE, AMAP_PREFIX } from '../src/utils/side.js'

test('node 环境缺省按 B 端，不抛错', () => {
  assert.equal(SIDE, 'b')
})

test('存储 key 带端前缀，满足 cct_b:xxx 形式', () => {
  assert.equal(SIDE_PREFIX, 'cct_b')
  assert.equal(sideKey('session_id'), 'cct_b:session_id')
  assert.equal(sideKey('user_location'), 'cct_b:user_location')
  assert.equal(sideKey('user_location_consent'), 'cct_b:user_location_consent')
})

test('不同逻辑键互不覆盖', () => {
  assert.notEqual(sideKey('session_id'), sideKey('user_location'))
})

test('B 端欢迎语标识与部署前缀', () => {
  assert.equal(SIDE_LABEL, '商家版')
  assert.equal(DEPLOY_BASE, '/cct_b/')
  assert.equal(AMAP_PREFIX, '/cct_b/amap')
})
