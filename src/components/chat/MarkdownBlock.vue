<!--
  Markdown 渲染组件
  - markdown-it 前端预解析为 HTML（npm 版 mp-html 不含 markdown 插件，故预解析后交由 mp-html 渲染）
  - 禁用内联 HTML（html: false），不执行脚本
  - 流式期间节流重解析，避免每个增量都整篇重建
-->
<template>
	<view class="md-block">
		<scroll-view scroll-x class="md-scroll" :show-scrollbar="false">
			<mp-html class="md-content" :content="renderedHtml" :tag-style="tagStyle" />
		</scroll-view>
	</view>
</template>

<script setup>
import { ref, watch, onBeforeUnmount } from 'vue'
import MarkdownIt from 'markdown-it'
import mpHtml from 'mp-html/dist/uni-app/components/mp-html/mp-html.vue'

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

/** 表格样式：不换行 + max-width 撑出横向滚动 */
const tagStyle = {
	h3: 'font-size: 30rpx; font-weight: 600; color: #1D2129; margin: 8rpx 0;',
	p: 'font-size: 26rpx; line-height: 1.7; color: #363B45; margin: 10rpx 0;',
	strong: 'color: #1D2129; font-weight: 600;',
	em: 'color: #363B45;',
	table:
		'border-collapse: collapse; width: max-content; min-width: 100%; font-size: 24rpx; margin: 14rpx 0;',
	thead: 'background: #F5F7FA;',
	th: 'border: 1rpx solid #E3E6EA; padding: 12rpx 22rpx; background: #F5F7FA; white-space: nowrap; font-weight: 600; color: #1D2129; text-align: left;',
	td: 'border: 1rpx solid #E3E6EA; padding: 12rpx 22rpx; white-space: nowrap; color: #363B45;',
	ul: 'padding-left: 36rpx; margin: 10rpx 0;',
	ol: 'padding-left: 40rpx; margin: 10rpx 0;',
	li: 'font-size: 26rpx; line-height: 1.7; color: #363B45;',
	a: 'color: #4C6FFF;',
	blockquote:
		'border-left: 6rpx solid #4C6FFF; background: #F0F5FF; padding: 12rpx 20rpx; margin: 12rpx 0; color: #4E5969;',
	code: 'background: #F2F3F5; border-radius: 6rpx; padding: 2rpx 10rpx; font-size: 24rpx;',
	pre: 'background: #F7F8FA; border-radius: 10rpx; padding: 16rpx; overflow-x: auto;'
}
</script>

<style lang="scss" scoped>
.md-block {
	width: 100%;
	overflow: hidden;
	border-radius: 8rpx;
}

.md-scroll {
	width: 100%;
}

.md-content {
	display: block;
	width: 100%;
}
</style>
