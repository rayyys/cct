<!--
  Markdown 渲染组件
  - markdown-it 前端预解析为 HTML（npm 版 mp-html 不含 markdown 插件，故预解析后交由 mp-html 渲染）
  - 禁用内联 HTML（html: false），不执行脚本
  - 流式期间节流重解析，避免每个增量都整篇重建
-->
<template>
	<view class="md-block">
		<mp-html class="md-content" :content="renderedHtml" :tag-style="tagStyle" />
	</view>
</template>

<script setup>
import { ref, watch, onBeforeUnmount } from 'vue'
import MarkdownIt from 'markdown-it'
import mpHtml from 'mp-html/dist/uni-app/components/mp-html/mp-html.vue'
import { fsPx } from '../../utils/fontScale.js'

const props = defineProps({
	/** Markdown 文本（流式输出时为部分文本） */
	content: { type: String, default: '' }
})

/** markdown-it 实例：禁用内联 HTML，防注入 */
const md = new MarkdownIt({
	html: false,
	linkify: true,
	breaks: true
})

/** 解析节流窗口(ms) */
const PARSE_THROTTLE = 60

/** 表格外包一层滚动容器：宽表格单独横向滚动，不影响文本换行与窄表格撑满行为；
 *  markdown-it v15 块级标签默认无规则，用 renderToken 输出原生 <table> 标签 */
md.renderer.rules.table_open = (tokens, idx, options, env, self) =>
	`<div class="md-table-wrap">` + self.renderToken(tokens, idx, options)
md.renderer.rules.table_close = (tokens, idx, options, env, self) =>
	self.renderToken(tokens, idx, options) + `</div>`

const renderedHtml = ref(md.render(props.content || ''))
let lastParseAt = Date.now()
let pendingTimer = null

function parseNow() {
	lastParseAt = Date.now()
	renderedHtml.value = md.render(props.content || '')
}

watch(
	() => props.content,
	() => {
		const wait = PARSE_THROTTLE - (Date.now() - lastParseAt)
		if (wait <= 0) {
			if (pendingTimer) {
				clearTimeout(pendingTimer)
				pendingTimer = null
			}
			parseNow()
		} else if (!pendingTimer) {
			pendingTimer = setTimeout(() => {
				pendingTimer = null
				parseNow()
			}, wait)
		}
	}
)

onBeforeUnmount(() => {
	if (pendingTimer) clearTimeout(pendingTimer)
})

/**
 * rpx → px：mp-html 的 tag-style 会按 windowWidth/750 自行换算 rpx 且没有宽屏上限，
 * 桌面宽屏下会把 26rpx 算成 50+px；改用 uni.upx2px，与页面其它 rpx 文字共用同一套换算规则。
 */
function rpx(n) {
	return `${uni.upx2px(n)}px`
}

/**
 * 表格单元格样式：不换行（横向滚动由外层 .md-table-wrap 承担）；
 * 正文统一黑色，代码/表头底色靠与回复卡片背景 #F7F7F7 拉开亮度区分
 */
const tagStyle = {
	h3: `font-size: ${fsPx('heading')}; font-weight: 600; color: #000000; margin: ${rpx(8)} 0;`,
	p: `font-size: ${fsPx('body')}; line-height: 1.7; color: #000000; margin: ${rpx(10)} 0;`,
	strong: 'color: #000000; font-weight: 600;',
	em: 'color: #000000;',
	table: `border-collapse: collapse; width: max-content; min-width: 100%; font-size: ${fsPx('control')}; margin: ${rpx(14)} 0;`,
	thead: 'background: #FFFFFF;',
	th: `border: 1px solid #E3E6EA; padding: ${rpx(12)} ${rpx(22)}; background: #FFFFFF; white-space: nowrap; font-weight: 600; color: #000000; text-align: left;`,
	td: `border: 1px solid #E3E6EA; padding: ${rpx(12)} ${rpx(22)}; white-space: nowrap; color: #000000;`,
	ul: `padding-left: ${rpx(36)}; margin: ${rpx(10)} 0;`,
	ol: `padding-left: ${rpx(40)}; margin: ${rpx(10)} 0;`,
	li: `font-size: ${fsPx('body')}; line-height: 1.7; color: #000000;`,
	a: 'color: #4C6FFF;',
	blockquote: `border-left: ${rpx(6)} solid #4C6FFF; background: #F0F5FF; padding: ${rpx(12)} ${rpx(20)}; margin: ${rpx(12)} 0; color: #000000;`,
	code: `background: #ECEDEF; border-radius: ${rpx(6)}; padding: ${rpx(2)} ${rpx(10)}; font-size: ${fsPx('control')};`,
	pre: `background: #FFFFFF; border-radius: ${rpx(10)}; padding: ${rpx(16)}; overflow-x: auto;`
}
</script>

<style lang="scss" scoped>
.md-block {
	width: 100%;
	overflow: hidden;
	border-radius: 8rpx;
}

.md-content {
	display: block;
	width: 100%;
}

/* 表格滚动容器：宽表格单独横向滚动，文本布局不受影响 */
.md-content :deep(.md-table-wrap) {
	overflow-x: auto;
	-webkit-overflow-scrolling: touch;
}

/* 桌面端显示细横向滚动条；触摸端由系统惯性滚动与浮层滚动条接管 */
.md-content :deep(.md-table-wrap)::-webkit-scrollbar {
	height: 6px;
}

.md-content :deep(.md-table-wrap)::-webkit-scrollbar-thumb {
	background: #C9CFD8;
	border-radius: 3px;
}

.md-content :deep(.md-table-wrap)::-webkit-scrollbar-track {
	background: transparent;
}
</style>
