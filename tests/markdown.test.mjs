/**
 * Markdown 渲染单测：CJK 场景下的粗体闭合（markdown-it-cjk-friendly）
 * 运行：node --test tests/
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createMarkdown } from '../src/utils/markdown.js'

const md = createMarkdown()

test('闭合 ** 前为中文标点、后紧跟汉字时仍渲染为粗体', () => {
  const html = md.render(
    '根据您本轮提供的位置，您当前位于**北京市海淀区北下关街道北京交通大学（高梁桥斜街 48 号）**附近；该地址仅供参考。'
  )
  assert.match(html, /<strong>北京市海淀区北下关街道北京交通大学（高梁桥斜街 48 号）<\/strong>附近/)
  assert.ok(!html.includes('**'))
})

test('闭合 ** 后接逗号等常规标点正常渲染', () => {
  const html = md.render('比如附近的**充电站或停车场**，我再为您查询。')
  assert.match(html, /<strong>充电站或停车场<\/strong>，/)
})

test('内联 HTML 仍被转义，表格仍外包滚动容器', () => {
  const html = md.render('<img src=x onerror=alert(1)>\n\n| A | B |\n| - | - |\n| 1 | 2 |')
  assert.ok(!html.includes('<img'))
  assert.ok(html.includes('&lt;img'))
  assert.ok(html.includes('<div class="md-table-wrap"><table>'))
  assert.match(html, /<\/table>\s*<\/div>/)
})
