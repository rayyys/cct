<!--
  单条消息容器（聊天区白底 #FFFFFF）
  - user：右侧气泡（背景 #0265FE + 白字，附带位置时显示白色定位标记）
  - assistant：内容卡片（背景 #F7F7F7 + 黑字），不再在左侧渲染大模型头像
      · 过程提示：工具开始/结束、上下文压缩（不是聊天回复，仅作进度展示）
      · blocks 按首次出现顺序渲染，未知类型显示占位；定位卡与导航卡统一受时序门控：
        本轮结束后才呈现，且固定排在文字块之后（见 orderedBlocks）
      · 运行中：有内容时只在底部显示进度条，无内容时显示等待动效
      · 终态异常（失败/超时/中断）：保留已有内容并显示浅红底提示块，可重试
      · 取消（用户主动停止）：同样保留已有内容，但不是异常，不用色块，
        在回复卡片内退化为小灰点 + 灰字一行，文案「已取消本次回答」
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
			<!-- 卡片列：回复卡片 + 卡片外下方的快捷胶囊 -->
			<view class="assistant-main">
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
					<template v-for="(block, index) in orderedBlocks" :key="block.id || index">
						<MarkdownBlock v-if="block.type === 'text'" :content="block.text || ''" />

						<LocationRequestCard
							v-else-if="block.type === 'location_request'"
							:block="block"
							:disabled="running"
							:ref="el => setLocCardRef(block.id, el)"
							@submit="onLocationSubmit"
							@failed="onLocFailed"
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

			<!-- 真实定位失败后的降级入口：与导航建议胶囊同在回答卡片外侧下方，同样仅限最新一条；
			     点击回调定位卡暴露的 submitFallback 完成提交与锁卡 -->
			<view v-if="locFailedBlock && isLatest" class="suggest-row">
				<QuickActionChip :text="locationFallbackText(locFailedBlock.purpose)" @click="onFallbackChip" />
			</view>

			<!-- 周边充电站搜索完成后的快捷入口：本轮调用过 charging_search_nearby_stations
			     且回答里真的给出了充电站表格才显示，位于回复卡片外部下方；
			     胶囊外观与交互封装在 QuickActionChip，特殊处理后续统一加在那里 -->
			<view v-if="showNavChip" class="suggest-row">
				<QuickActionChip :text="NAV_CHIP_TEXT" @click="onSuggest" />
			</view>
			</view>
		</view>
	</view>
</template>

<script setup>
import { computed, ref } from 'vue'
import { LocationFilled } from '@element-plus/icons-vue'
import QuickActionChip from '../common/QuickActionChip.vue'
import MarkdownBlock from './MarkdownBlock.vue'
import LocationRequestCard from './LocationRequestCard.vue'
import NavigationMapCard from './NavigationMapCard.vue'
import { runStatusLabel, isFinalStatus, hasStationTable, locationFallbackText } from '../../services/chatStore.js'

const props = defineProps({
	/** 消息对象：user 为 {id, role, text, location}；assistant 为 createAssistantMessage 结构 */
	message: { type: Object, required: true },
	/** 是否是全列表最后一条消息：卡片外的快捷胶囊（导航建议 / 定位降级）只显示在最新回答下方，
	    新一轮开始后旧胶囊随之消失，避免历史消息上挂着过时入口 */
	isLatest: { type: Boolean, default: false }
})

const emit = defineEmits(['location-submit', 'retry', 'suggest'])

/** 周边充电站搜索工具名与快捷导航胶囊文案 */
const CHARGING_SEARCH_TOOL = 'charging_search_nearby_stations'
const NAV_CHIP_TEXT = '好的，帮我导航到最近的充电站'

/** 本轮是否调用过周边充电站搜索（过程事件来自后端 tool.started/finished） */
const hasChargingSearch = computed(() =>
	Object.values(props.message.activities || {}).some(a => a && a.tool_name === CHARGING_SEARCH_TOOL)
)

function onSuggest() {
	emit('suggest', NAV_CHIP_TEXT)
}

/** 该消息所属运行是否仍在执行 */
const running = computed(() => props.message.role === 'assistant' && !isFinalStatus(props.message.status))

/** 本轮回答里是否给出了充电站表格（定位/查询失败时只有工具事件、没有可用列表，不配出导航胶囊） */
const hasTable = computed(() => hasStationTable(props.message.blocks))

/** 搜索过、回答含充电站表格、该轮已结束且是最新一条回答（运行中/历史消息均不显示） */
const showNavChip = computed(() => hasChargingSearch.value && hasTable.value && !running.value && props.isLatest)

const statusText = computed(() => runStatusLabel(props.message.status))

/** 卡片类块（定位请求 / 地图导航）统一采用手动规定的呈现约定：
    固定排在正文块之后，且本轮未结束（running）前完全不呈现，等终态后再显示；
    其余块按后端首次出现顺序正常渲染 */
const CARD_BLOCK_TYPES = ['location_request', 'map_navigation']
const orderedBlocks = computed(() => {
	const blocks = props.message.blocks || []
	const cards = []
	const rest = []
	blocks.forEach(b => (CARD_BLOCK_TYPES.includes(b.type) ? cards : rest).push(b))
	// 流式期间先只上文字，卡片等正文渲染完（本轮结束）再出现；多张卡时保留彼此原始先后顺序
	if (running.value) return rest
	return rest.concat(cards)
})

/** 已知工具名 → 中文提示；仅在 tool.started 未下发 description 时作为兼容回退 */
const TOOL_LABELS = {
	maps_search_places: '搜索地点',
	maps_request_location: '请求定位',
	maps_create_navigation_card: '生成路线卡片',
	charging_search_nearby_stations: '搜索周边充电站',
	charging_query_station_info: '查询站点信息'
}

/**
 * 过程事件列表：工具 + 上下文压缩，按出现顺序。
 * 工具行优先展示后端 tool.started 下发的 description（例如「正在查询天气」），
 * 没有时回退到 TOOL_LABELS / tool_name。运行中只显文案本身，
 * 结束后拼上 · 完成/失败/已取消（圆点颜色同步反馈状态）。
 */
const activityList = computed(() => {
	const list = []
	const activities = props.message.activities || {}
	Object.keys(activities).forEach(callId => {
		const item = activities[callId]
		const finished = item.phase === 'tool.finished'
		let phase = 'running'
		let phaseText = '进行中'
		if (finished) {
			phase = item.status === 'succeeded' ? 'done' : 'failed'
			phaseText = item.status === 'succeeded' ? '完成' : (item.status === 'cancelled' ? '已取消' : '失败')
		}
		const raw = typeof item.description === 'string' ? item.description.trim() : ''
		let text
		if (raw) {
			// 后端句子默认带“正在…”，运行时直接展示即可；结束后去掉“正在”避免与“完成/失败”语义矛盾
			text = finished ? `${raw.replace(/^正在/, '')} · ${phaseText}` : raw
		} else {
			const label = TOOL_LABELS[item.tool_name] || item.tool_name || '工具'
			text = `${label} · ${phaseText}`
		}
		list.push({ key: callId, text, phase })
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
	// 取消是用户主动停止，文案单独措辞；不改 chatStore.runStatusLabel（还被运行中的进度行共用）
	const base = status === 'cancelled' ? '已取消本次回答' : runStatusLabel(status)
	const detail = props.message.error && props.message.error.message
	return detail ? `${base}：${detail}` : base
})

const canRetry = computed(() => props.message.status === 'interrupted' || props.message.status === 'failed')

function onLocationSubmit(text, location) {
	emit('location-submit', text, location)
}

/** 定位卡实例登记（block.id → 组件），供卡片外部的降级胶囊回调 submitFallback */
const locCards = new Map()
function setLocCardRef(blockId, el) {
	if (el) locCards.set(blockId, el)
	else locCards.delete(blockId)
}

/** 定位失败的块（至多一张卡处于待降级状态），非空时卡片外下方渲染降级胶囊 */
const locFailedBlock = ref(null)
function onLocFailed(block) {
	locFailedBlock.value = block
}

function onFallbackChip() {
	const block = locFailedBlock.value
	if (!block) return
	// 先收起胶囊再触发提交，避免提交失败前可连点；失败态下卡片主按钮已锁死，无重复入口
	locFailedBlock.value = null
	const card = locCards.get(block.id)
	if (card && typeof card.submitFallback === 'function') card.submitFallback()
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
	background: #0265FE;
	border-radius: 24rpx 24rpx 8rpx 24rpx;
	padding: 20rpx 28rpx;
	display: flex;
	flex-direction: column;
	/* 覆盖框架 body 级的禁选，显式值对后代生效，Markdown 与卡片文字随之可选 */
	-webkit-user-select: text;
	user-select: text;
}

.user-text {
	color: #FFFFFF;
	font-size: var(--fs-body, 32rpx);
	line-height: 1.6;
	word-break: break-all;
}

.user-loc {
	margin-top: 8rpx;
	display: flex;
	align-items: center;
	gap: 8rpx;
	font-size: var(--fs-aux, 24rpx);
	/* 蓝底气泡上只能走白字：纯白会抢正文的注意力，用 88% 白（对比度 ~7:1） */
	color: rgba(255, 255, 255, 0.88);
}

/* 定位标记：蓝底上红色对比度不够，跟文字一起用白 */
.user-loc-icon {
	font-size: var(--fs-aux, 24rpx);
	color: #FFFFFF;
}

/* 助手消息 */
.assistant-row {
	display: flex;
	align-items: flex-start;
}

.assistant-main {
	flex: 1;
	min-width: 0;
	display: flex;
	flex-direction: column;
	align-items: flex-start;
}

.assistant-body {
	/* 项目默认 content-box，width:100% 仅指内容宽，叠加左右 24rpx padding 会撑出容器，
	   这里显式 border-box 让宽度包含内边距（原 flex:1 会自动计入 padding，改 width 后需补回） */
	box-sizing: border-box;
	width: 100%;
	min-width: 0;
	display: flex;
	flex-direction: column;
	align-items: flex-start;
	/* 回复卡片：白底聊天区上的浅灰底，内部白卡片靠边框区分 */
	background: #F7F7F7;
	border-radius: 20rpx;
	padding: 20rpx 24rpx;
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
	font-size: var(--fs-aux, 24rpx);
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
	font-size: var(--fs-control, 28rpx);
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
	font-size: var(--fs-aux, 24rpx);
	color: #86909C;
}

.unknown-block {
	padding: 16rpx 20rpx;
	background: #ECEDEF;
	border-radius: 12rpx;
	margin: 12rpx 0;
}

.unknown-text {
	font-size: var(--fs-aux, 24rpx);
	color: #86909C;
}

/* 终态异常提示（失败 / 超时 / 中断）：浅红底块，带错误详情与重试入口 */
.end-tip {
	display: flex;
	align-items: center;
	flex-wrap: wrap;
	gap: 14rpx;
	margin-top: 8rpx;
	padding: 14rpx 22rpx;
	background: #FFECE8;
	border-radius: 14rpx;
}

/* 取消是用户主动行为，不是异常：不用色块，退化成与运行中进度行同构的一行小字 */
.end-tip.cancelled {
	background: transparent;
	/* 卡片内紧跟正文（或空卡片时紧跟卡片顶部），不留基类的上外边距 */
	margin-top: 0;
	padding: 6rpx 0 0;
	gap: 10rpx;
}

.end-tip.cancelled::before {
	content: '';
	width: 12rpx;
	height: 12rpx;
	border-radius: 50%;
	background: #C9CDD4;
	flex-shrink: 0;
}

.end-tip.cancelled .end-tip-text {
	font-size: var(--fs-mini, 22rpx);
	color: #86909C;
}

.end-tip-text {
	font-size: var(--fs-tip, 26rpx);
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
	font-size: var(--fs-aux, 24rpx);
	color: #4C6FFF;
}

/* 快捷导航胶囊行：胶囊本体样式已封装进 QuickActionChip，这里只管排布 */
.suggest-row {
	display: flex;
	flex-wrap: wrap;
	gap: 14rpx;
	margin-top: 16rpx;
}
</style>
