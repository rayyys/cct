<!--
  对话主页面（单会话）——两套模板的共用外壳
  - 视口 < 1024px：components/chat/ChatMobile.vue（消息区 scroll-view 内部滚动、底部悬浮输入胶囊）
  - 视口 >= 1024px：components/chat/ChatDesktop.vue（浏览器整页滚动、顶栏按钮贴视口两角、内容列限宽居中两侧留白）
  - 会话状态与交互逻辑（初始化、发送、SSE、滚动节流）都在本文件，两套模板通过 props / emits 共用；
    跨断点 resize 只切换模板，不重建会话
  - 进入页面：恢复本地会话 → 读取历史重建消息 → 活动运行续订 SSE
-->
<template>
	<ChatDesktop
		v-if="isDesktop"
		ref="viewRef"
		v-model:inputText="inputText"
		:state="state"
		:ready="ready"
		:active="active"
		:resetting="resetting"
		:conn-text="connText"
		:conn-class="connClass"
		:demo-cards="demoCards"
		@new-session="onNewSession"
		@reconnect="onReconnect"
		@send="onSend"
		@stop="onStop"
		@send-text="onSendText"
		@location-submit="onLocationSubmit"
		@retry="onRetry"
	/>
	<ChatMobile
		v-else
		ref="viewRef"
		v-model:inputText="inputText"
		:state="state"
		:ready="ready"
		:active="active"
		:resetting="resetting"
		:conn-text="connText"
		:conn-class="connClass"
		:demo-cards="demoCards"
		@new-session="onNewSession"
		@reconnect="onReconnect"
		@send="onSend"
		@stop="onStop"
		@send-text="onSendText"
		@location-submit="onLocationSubmit"
		@retry="onRetry"
	/>
</template>

<script setup>
import { ref, computed, watch, nextTick } from 'vue'
import { onLoad, onUnload } from '@dcloudio/uni-app'
import ChatMobile from '../../components/chat/ChatMobile.vue'
import ChatDesktop from '../../components/chat/ChatDesktop.vue'
import { useChatSession } from '../../composables/useChatSession.js'

/** PC 端判定断点：>= 1024px 走 PC 模板，以下走手机端模板 */
const DESKTOP_QUERY = '(min-width: 1024px)'

function isDesktopViewport() {
	return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
		? window.matchMedia(DESKTOP_QUERY).matches
		: false
}

/** 当前渲染哪套模板：跨断点 resize 时只切换模板，会话状态不重建 */
const isDesktop = ref(isDesktopViewport())
let desktopMql = null
function onViewportChange(e) {
	isDesktop.value = e.matches
}

const { state, loading, ready, active, init, reset, send, cancel, disconnect, restoreHistory } = useChatSession()

const inputText = ref('')
/** 新会话创建中，用于按钮置灰防重复点击 */
const resetting = ref(false)
/** 当前模板实例：只用于调用其暴露的 scrollToBottom（手机端与 PC 端滚动容器不同） */
const viewRef = ref(null)

/** 欢迎态示例提问：只保留项目最常用的一条（图标统一用 el-icon 渲染，不再走数据字段） */
const demoCards = [
	{ label: '查找沧州市附近的充电站', prompt: '查找沧州市附近的充电站' }
]

/** 顶部连接状态 */
const connText = computed(() => {
	if (loading.value) return '连接中'
	if (ready.value) return active.value ? '处理中' : '已连接'
	return '未连接'
})
const connClass = computed(() => {
	if (!ready.value) return 'offline'
	return active.value ? 'busy' : 'online'
})

let lastScrollTs = 0
/** 流式期间节流跟随滚动，并转发给当前模板（选择滚动容器的事留给模板） */
function scrollToBottom(force = false) {
	const now = Date.now()
	if (!force && now - lastScrollTs < 200) return
	lastScrollTs = now
	const run = () => {
		const view = viewRef.value
		if (view && typeof view.scrollToBottom === 'function') view.scrollToBottom()
	}
	if (viewRef.value) run()
	else nextTick(run)
}

/** 消息数或最后一条消息的内容块变化时跟随滚动 */
watch(
	() => {
		const last = state.messages[state.messages.length - 1]
		const textLen = last && last.blocks ? last.blocks.reduce((n, b) => n + (b.text || '').length, 0) : 0
		return `${state.messages.length}:${textLen}`
	},
	() => scrollToBottom()
)

function toast(title) {
	uni.showToast({ title, icon: 'none', duration: 2500 })
}

async function onSendText(text, location) {
	const ok = await send(text, location)
	if (ok) scrollToBottom(true)
}

function onSend() {
	const text = inputText.value.trim()
	if (!text) return
	inputText.value = ''
	onSendText(text)
}

/** 定位请求卡片回调：随下一条普通消息提交 location（格式与普通带定位消息相同） */
async function onLocationSubmit(text, location) {
	const ok = await send(text, location)
	if (ok) scrollToBottom(true)
}

function onRetry(message) {
	// 历史里可拿到原始输入时按原文重试（连原定位一起，否则又要重走一次定位卡片），否则用通用重试文案；
	// capturedAt 沿用原采集时间，不刷新成重试时刻（避免把旧定位谎报成新采集）
	const index = state.messages.indexOf(message)
	let text = '请重试上一条消息'
	let location = null
	if (index > 0) {
		const prev = state.messages[index - 1]
		if (prev && prev.role === 'user') {
			text = prev.text
			location = prev.location || null
		}
	}
	onSendText(text, location)
}

function onStop() {
	cancel()
}

/** 顶栏「发起新会话」：二次确认后换会话；进行中的轮次不再保留，旧 run 在后端自行结束 */
function onNewSession() {
	if (resetting.value) return
	uni.showModal({
		title: '发起新会话',
		content: active.value
			? '当前还有进行中的轮次，新会话会放弃它并清空页面记录，继续？'
			: '将清空当前页面记录并开始新会话，继续？',
		confirmText: '继续',
		cancelText: '取消',
		success: async (res) => {
			if (!res.confirm) return
			resetting.value = true
			try {
				await reset()
				toast('已开始新会话')
			} catch (e) {
				toast(`新建会话失败：${(e && e.message) || '请稍后重试'}`)
			} finally {
				resetting.value = false
			}
		}
	})
}

/** 点击顶部连接状态：未连接时重新初始化，已连接空闲时重新拉取历史 */
async function onReconnect() {
	if (!ready.value) {
		await init()
		return
	}
	if (active.value) return
	try {
		await restoreHistory()
		scrollToBottom(true)
	} catch (e) {
		toast(`恢复失败：${(e && e.message) || '请稍后重试'}`)
	}
}

onLoad(() => {
	// 监听断点变化：窗口拖过 1024px 时切换手机端 / PC 端模板
	if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
		desktopMql = window.matchMedia(DESKTOP_QUERY)
		isDesktop.value = desktopMql.matches
		if (desktopMql.addEventListener) desktopMql.addEventListener('change', onViewportChange)
		else if (desktopMql.addListener) desktopMql.addListener(onViewportChange)
	}
	init().then(() => scrollToBottom(true))
})

onUnload(() => {
	if (desktopMql) {
		if (desktopMql.removeEventListener) desktopMql.removeEventListener('change', onViewportChange)
		else if (desktopMql.removeListener) desktopMql.removeListener(onViewportChange)
		desktopMql = null
	}
	disconnect()
})
</script>
