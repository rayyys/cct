<!--
  单条消息容器
  - user：右侧气泡（附带位置时显示定位标记）
  - assistant：左侧头像 + 内容区（头像为 src/icon/大模型.svg 内联渲染，白色）
      · 过程提示：工具开始/结束、上下文压缩（不是聊天回复，仅作进度展示）
      · blocks 按首次出现顺序渲染：text / location_request / map_navigation，未知类型显示占位
      · 运行中：有内容时只在底部显示进度条，无内容时显示等待动效
      · 终态异常（失败/超时/中断/取消）：保留已有内容并显示提示，可重试
  - 消息正文显式放开 user-select：uni-app H5 的 framework/base.css 在 html,body 上全局禁选，
    而该属性可继承，不覆盖则气泡与卡片文字都无法选中复制；UI 控件仍保持禁选
-->
<template>
	<view class="message-item" :id="'msg-' + message.id">
		<!-- 用户消息 -->
		<view v-if="message.role === 'user'" class="user-row">
			<view class="user-bubble">
				<text class="user-text">{{ message.text }}</text>
				<view v-if="message.location" class="user-loc">
					<el-icon class="user-loc-icon"><LocationFilled /></el-icon>
					<text>已附带当前位置</text>
				</view>
			</view>
		</view>

		<!-- 助手消息 -->
		<view v-else class="assistant-row">
			<view class="avatar">
				<!-- 内联而非 <image> 引用：单 path 图标无 fill，靠 currentColor 才能由样式染白，
					也避开中文资源名在部署服务器上的 URL 编码问题 -->
				<svg class="avatar-icon" viewBox="0 0 1024 1024" xmlns="http://www.w3.org/2000/svg">
					<path fill="currentColor" d="M573.44 153.6h-102.4c-20.48 0-35.84 15.36-35.84 40.96 0 20.48 15.36 40.96 40.96 40.96h102.4c20.48 0 40.96-15.36 40.96-40.96-5.12-25.6-25.6-40.96-46.08-40.96z m296.96 496.64c0-194.56-30.72-404.48-353.28-404.48C194.56 250.88 153.6 460.8 153.6 650.24c0 174.08 158.72 220.16 363.52 220.16 215.04 0 353.28-46.08 353.28-220.16zM235.52 578.56c0-71.68 81.92-163.84 281.6-163.84 189.44 0 271.36 92.16 271.36 163.84 0 71.68-107.52 97.28-271.36 97.28-158.72 0-281.6-25.6-281.6-97.28zM399.36 512c0-20.48-15.36-35.84-35.84-35.84s-35.84 15.36-35.84 35.84v40.96c0 20.48 15.36 35.84 35.84 35.84s35.84-15.36 35.84-35.84V512z m302.08 0c0-20.48-15.36-35.84-35.84-35.84-20.48 0-35.84 15.36-35.84 35.84v40.96c0 20.48 15.36 35.84 35.84 35.84 20.48 0 35.84-15.36 35.84-35.84V512z m-189.44 30.72c25.6 0 51.2 20.48 51.2 51.2s-20.48 51.2-51.2 51.2c-25.6 0-51.2-20.48-51.2-51.2 0-5.12 0-15.36 5.12-20.48 5.12-5.12 5.12-10.24 10.24-15.36 5.12-5.12 10.24-10.24 15.36-10.24 10.24 0 15.36-5.12 20.48-5.12z m0 30.72h-10.24s-5.12 0-5.12 5.12l-5.12 5.12v10.24c0 10.24 10.24 20.48 20.48 20.48s20.48-10.24 20.48-20.48-5.12-20.48-20.48-20.48z" />
				</svg>
			</view>
			<view class="assistant-body">
				<!-- 过程提示 -->
				<view v-if="activityList.length" class="activities">
					<view v-for="item in activityList" :key="item.key" class="activity" :class="item.phase">
						<view class="activity-dot" :class="item.phase"></view>
						<text class="activity-text">{{ item.text }}</text>
					</view>
				</view>

				<!-- 尚无任何回复内容时的等待动效 -->
				<view v-if="running && !message.blocks.length" class="thinking-wrap">
					<view class="dot bounce-1"></view>
					<view class="dot bounce-2"></view>
					<view class="dot bounce-3"></view>
					<text class="thinking-text">{{ statusText || '正在思考…' }}</text>
				</view>

				<!-- 内容块 -->
				<view v-if="message.blocks.length" class="blocks-wrap">
					<template v-for="(block, index) in message.blocks" :key="block.id || index">
						<MarkdownBlock v-if="block.type === 'text'" :content="block.text || ''" />

						<LocationRequestCard
							v-else-if="block.type === 'location_request'"
							:block="block"
							:disabled="running"
							@submit="onLocationSubmit"
						/>

						<NavigationMapCard v-else-if="block.type === 'map_navigation'" :block="block" />

						<view v-else class="unknown-block">
							<text class="unknown-text">暂不支持的内容类型：{{ block.type }}</text>
						</view>
					</template>

					<!-- 运行中且已有内容：底部进度条 -->
					<view v-if="running" class="progress-row">
						<view class="dot bounce-1 small"></view>
						<text class="progress-text">{{ statusText || '正在生成…' }}</text>
					</view>
				</view>

				<!-- 终态异常提示：保留已有内容 -->
				<view v-if="!running && endTip" class="end-tip" :class="message.status">
					<text class="end-tip-text">{{ endTip }}</text>
					<view v-if="canRetry" class="retry-btn" @click="emit('retry', message)">
						<text class="retry-btn-text">重试</text>
					</view>
				</view>
			</view>
		</view>
	</view>
</template>

<script setup>
import { computed } from 'vue'
import { LocationFilled } from '@element-plus/icons-vue'
import MarkdownBlock from './MarkdownBlock.vue'
import LocationRequestCard from './LocationRequestCard.vue'
import NavigationMapCard from './NavigationMapCard.vue'
import { runStatusLabel, isFinalStatus } from '../../services/chatStore.js'

const props = defineProps({
	/** 消息对象：user 为 {id, role, text, location}；assistant 为 createAssistantMessage 结构 */
	message: { type: Object, required: true }
})

const emit = defineEmits(['location-submit', 'retry'])

/** 该消息所属运行是否仍在执行 */
const running = computed(() => props.message.role === 'assistant' && !isFinalStatus(props.message.status))

const statusText = computed(() => runStatusLabel(props.message.status))

/** 已知工具名 → 中文提示；未知工具显示原名 */
const TOOL_LABELS = {
	maps_search_places: '搜索地点',
	maps_request_location: '请求定位',
	maps_create_navigation_card: '生成路线卡片'
}

/** 过程事件列表：工具 + 上下文压缩，按出现顺序 */
const activityList = computed(() => {
	const list = []
	const activities = props.message.activities || {}
	Object.keys(activities).forEach(callId => {
		const item = activities[callId]
		const label = TOOL_LABELS[item.tool_name] || item.tool_name || '工具'
		let phaseText = '进行中'
		let phase = 'running'
		if (item.phase === 'tool.finished') {
			phase = item.status === 'succeeded' ? 'done' : 'failed'
			phaseText = item.status === 'succeeded' ? '完成' : (item.status === 'cancelled' ? '已取消' : '失败')
		}
		list.push({ key: callId, text: `${label} · ${phaseText}`, phase })
	})
	const compaction = props.message.compaction
	if (compaction) {
		if (compaction.phase === 'compaction.started') {
			list.push({ key: 'compaction', text: '整理上下文中…', phase: 'running' })
		} else {
			const ok = compaction.status === 'succeeded'
			list.push({ key: 'compaction', text: ok ? '上下文已整理' : '上下文整理未完成', phase: ok ? 'done' : 'failed' })
		}
	}
	return list
})

/** 终态异常时的提示文案（成功不显示） */
const endTip = computed(() => {
	const status = props.message.status
	if (status === 'succeeded' || !status) return ''
	const base = runStatusLabel(status)
	const detail = props.message.error && props.message.error.message
	return detail ? `${base}：${detail}` : base
})

const canRetry = computed(() => props.message.status === 'interrupted' || props.message.status === 'failed')

function onLocationSubmit(text, location) {
	emit('location-submit', text, location)
}
</script>

<style lang="scss" scoped>
.message-item {
	margin-bottom: 36rpx;
}

/* 用户消息 */
.user-row {
	display: flex;
	justify-content: flex-end;
}

.user-bubble {
	max-width: 78%;
	background: linear-gradient(135deg, #4C6FFF, #3B5BE8);
	border-radius: 24rpx 24rpx 8rpx 24rpx;
	padding: 20rpx 28rpx;
	display: flex;
	flex-direction: column;
	/* 覆盖框架 body 级的禁选，显式值对后代生效，Markdown 与卡片文字随之可选 */
	-webkit-user-select: text;
	user-select: text;
}

.user-text {
	color: #ffffff;
	font-size: 28rpx;
	line-height: 1.6;
	word-break: break-all;
}

.user-loc {
	margin-top: 8rpx;
	display: flex;
	align-items: center;
	gap: 8rpx;
	font-size: 22rpx;
	color: rgba(255, 255, 255, 0.85);
}

/* 定位标记：与地图终点、失败态同一红色 */
.user-loc-icon {
	font-size: 24rpx;
	color: #F53F3F;
}

/* 助手消息 */
.assistant-row {
	display: flex;
	align-items: flex-start;
	gap: 16rpx;
}

.avatar {
	width: 64rpx;
	height: 64rpx;
	border-radius: 50%;
	background: linear-gradient(135deg, #6E85FF, #4C6FFF);
	display: flex;
	align-items: center;
	justify-content: center;
	flex-shrink: 0;
	box-shadow: 0 4rpx 12rpx rgba(76, 111, 255, 0.3);
}

/* 内联 svg 头像：尺寸给盒子，颜色由 currentColor 传给 path 的 fill */
.avatar-icon {
	display: block;
	width: 40rpx;
	height: 40rpx;
	color: #ffffff;
}

.assistant-body {
	flex: 1;
	min-width: 0;
	display: flex;
	flex-direction: column;
	align-items: flex-start;
	-webkit-user-select: text;
	user-select: text;
}

/* 过程提示 */
.activities {
	display: flex;
	flex-wrap: wrap;
	gap: 10rpx;
	margin-bottom: 12rpx;
}

.activity {
	display: flex;
	align-items: center;
	gap: 8rpx;
	padding: 6rpx 16rpx;
	border-radius: 20rpx;
	background: #ffffff;
	border: 1rpx solid #EBEEF2;
}

.activity-dot {
	width: 10rpx;
	height: 10rpx;
	border-radius: 50%;
	background: #A8AEB8;
}

.activity-dot.running {
	background: #4C6FFF;
}

.activity-dot.done {
	background: #00B42A;
}

.activity-dot.failed {
	background: #F53F3F;
}

.activity-text {
	font-size: 22rpx;
	color: #4E5969;
}

/* 等待动效 */
.thinking-wrap {
	display: flex;
	align-items: center;
	gap: 10rpx;
	padding: 16rpx 0;
}

.dot {
	width: 12rpx;
	height: 12rpx;
	border-radius: 50%;
	background: #4C6FFF;
	animation: dot-bounce 1s infinite ease-in-out;
}

.dot.small {
	width: 10rpx;
	height: 10rpx;
}

.bounce-2 {
	animation-delay: 0.15s;
}

.bounce-3 {
	animation-delay: 0.3s;
}

@keyframes dot-bounce {
	0%,
	100% {
		transform: translateY(0);
		opacity: 0.4;
	}
	50% {
		transform: translateY(-8rpx);
		opacity: 1;
	}
}

.thinking-text {
	margin-left: 8rpx;
	font-size: 25rpx;
	color: #86909C;
}

.blocks-wrap {
	width: 100%;
}

.progress-row {
	display: flex;
	align-items: center;
	gap: 10rpx;
	padding: 10rpx 0 0 4rpx;
}

.progress-text {
	font-size: 22rpx;
	color: #86909C;
}

.unknown-block {
	padding: 16rpx 20rpx;
	background: #F2F3F5;
	border-radius: 12rpx;
	margin: 12rpx 0;
}

.unknown-text {
	font-size: 22rpx;
	color: #86909C;
}

/* 终态异常提示 */
.end-tip {
	display: flex;
	align-items: center;
	flex-wrap: wrap;
	gap: 14rpx;
	margin-top: 8rpx;
	padding: 14rpx 22rpx;
	background: #FFF7E8;
	border-radius: 14rpx;
}

.end-tip.failed,
.end-tip.timed_out,
.end-tip.interrupted {
	background: #FFECE8;
}

.end-tip-text {
	font-size: 23rpx;
	color: #4E5969;
	line-height: 1.6;
	word-break: break-all;
}

.retry-btn {
	padding: 6rpx 22rpx;
	border-radius: 24rpx;
	background: #ffffff;
	border: 1rpx solid #E3E6EA;
}

.retry-btn-text {
	font-size: 22rpx;
	color: #4C6FFF;
}
</style>
