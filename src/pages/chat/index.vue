<!--
  对话主页面（单会话）——两套模板的共用外壳
  - 视口 < 1024px：components/chat/ChatMobile.vue（消息区 scroll-view 内部滚动、底部悬浮输入胶囊）
  - 视口 >= 1024px：components/chat/ChatDesktop.vue（浏览器整页滚动、顶栏按钮贴视口两角、内容列限宽居中两侧留白）
  - 会话状态与交互逻辑（初始化、发送、SSE、滚动节流）都在本文件，两套模板通过 props / emits 共用；
    跨断点 resize 只切换模板，不重建会话
  - 进入页面：恢复本地会话 → 读取历史重建消息 → 活动运行续订 SSE；
    同时弹一层自绘的定位授权引导卡片（浏览器原生框我们控不住，见 LocationPromptDialog），
    用户同意后才采集，结果缓存供首轮消息自动携带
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
		:loc-text="locText"
		:loc-class="locClass"
		:demo-cards="demoCards"
		@new-session="onNewSession"
		@reconnect="onReconnect"
		@loc-refresh="onRelocate"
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
		:loc-text="locText"
		:loc-class="locClass"
		:demo-cards="demoCards"
		@new-session="onNewSession"
		@reconnect="onReconnect"
		@loc-refresh="onRelocate"
		@send="onSend"
		@stop="onStop"
		@send-text="onSendText"
		@location-submit="onLocationSubmit"
		@retry="onRetry"
	/>
	<!-- 定位授权引导层：进站点首次自动弹一次，点顶栏定位胶囊也会弹（采集失败时留在层内给开启指引） -->
	<LocationPromptDialog
		:visible="locPrompt.visible"
		:mode="locPrompt.mode"
		:status="locView.status"
		:error="locView.error"
		@grant="onPromptGrant"
		@decline="onPromptDecline"
	/>
</template>

<script setup>
import { ref, computed, watch, nextTick } from 'vue'
import { onLoad, onUnload } from '@dcloudio/uni-app'
import ChatMobile from '../../components/chat/ChatMobile.vue'
import ChatDesktop from '../../components/chat/ChatDesktop.vue'
import LocationPromptDialog from '../../components/chat/LocationPromptDialog.vue'
import { useChatSession } from '../../composables/useChatSession.js'
import { captureLocation } from '../../utils/amap.js'
import {
	initLocation, bootstrapLocation, subscribeLocation,
	shouldPromptLocation, grantLocation, declineLocation
} from '../../services/userLocation.js'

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
	{ label: '查找附近的充电站', prompt: '查找附近的充电站' }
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

/**
 * 顶栏定位状态胶囊：订阅 userLocation 单例的状态快照。
 * 整条采集链路原本是隐形的（采没采到、被拒还是降级到城市级，页面上一个字都没有），
 * 出问题时只能扒网络请求；这颗胶囊把它摊开，并且兼作手动重采入口。
 */
const locView = ref({ status: 'idle', location: null, error: null })
let unsubscribeLocation = null
const locText = computed(() => {
	const s = locView.value
	// 按需求统一文案：原本的状态词（精确 / 城市级 / 未授权 / 失败 / 未采集）全部改成动作语义
	// 「获取定位」，PC 与手机端同文案（不再加「定位·」前缀）；状态仍靠 locClass 的颜色区分。
	// 只保留采集进行中的「定位中…」：跟引导层按钮的 loading 同一道理，不然点完到出结果之间毫无反馈
	if (s.status === 'locating') return isDesktop.value ? '定位中…' : '定位中'
	return '获取定位'
})
const locClass = computed(() => {
	const s = locView.value
	if (s.status === 'locating') return 'busy'
	if (s.status === 'ready') return s.location && s.location.approximate ? 'coarse' : 'online'
	if (s.status === 'denied' || s.status === 'failed') return 'offline'
	return 'idle'
})

/**
 * 定位授权引导层：visible + 弹它的缘由（entry / relocate）。
 * 浏览器原生授权框只在系统权限为 prompt 时出现，用户早已点过「允许」的话就永远静默返回，
 * 前端无权撤销。而甲方要的是「进网站能看见一次明确的位置申请」，这一步只能由自绘卡片保证。
 */
const locPrompt = ref({ visible: false, mode: 'entry' })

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
			: '将清空当前页面记录并开始新会话，是否继续？',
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

/** 点击顶栏定位胶囊：先弹引导层确认，在层里走强制重采（采集失败时能看到原因与开启指引） */
function onRelocate() {
	locPrompt.value = { visible: true, mode: 'relocate' }
}

/**
 * 引导层里点了「使用我的位置」：
 *  - entry：正常采集一次（若系统权限还是 prompt，浏览器此刻才会叠上原生授权框）；
 *  - relocate：绕过缓存强制重采，取一个新的 capturedAt。
 * 成功就关层；失败把层留着，层内的橙色提示会告诉他怎么去浏览器里恢复权限（点「取消」随时能走）。
 */
async function onPromptGrant() {
	const relocate = locPrompt.value.mode === 'relocate'
	const loc = await grantLocation({ force: relocate })
	if (!loc) return
	locPrompt.value = { visible: false, mode: 'entry' }
	toast(loc.approximate ? '已定位（城市级精度）' : '已获取当前位置')
}

/** 引导层里点了「取消」（或点遮罩退出）：本会话内不再自动采集，首轮消息就不带位置 */
function onPromptDecline() {
	declineLocation()
	locPrompt.value = { visible: false, mode: 'entry' }
	// toast('已暂不使用位置，可点顶栏定位状态重新开启')
}

onLoad(() => {
	// 监听断点变化：窗口拖过 1024px 时切换手机端 / PC 端模板
	if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
		desktopMql = window.matchMedia(DESKTOP_QUERY)
		isDesktop.value = desktopMql.matches
		if (desktopMql.addEventListener) desktopMql.addEventListener('change', onViewportChange)
		else if (desktopMql.addListener) desktopMql.addListener(onViewportChange)
	}
	// 进站点先采集位置、不等后端下发定位卡片：本地没存过位置时先弹一层自绘引导卡片征求同意。
	// 位置结果持久在 localStorage，存过就不再弹层挡路（超出复用窗口只静默重采），
	// 只第一次使用 / 缓存被清才弹；「本次弹过没有 / 说过取消」只活当次浏览会话
	initLocation({ capture: captureLocation })
	// 先订阅再采集，否则第一次状态变化会漏给胶囊
	unsubscribeLocation = subscribeLocation((snapshot) => { locView.value = snapshot })
	if (shouldPromptLocation()) {
		locPrompt.value = { visible: true, mode: 'entry' }
	} else {
		bootstrapLocation().catch(() => {})
	}
	init().then(() => scrollToBottom(true))
})

onUnload(() => {
	if (unsubscribeLocation) {
		unsubscribeLocation()
		unsubscribeLocation = null
	}
	if (desktopMql) {
		if (desktopMql.removeEventListener) desktopMql.removeEventListener('change', onViewportChange)
		else if (desktopMql.removeListener) desktopMql.removeListener(onViewportChange)
		desktopMql = null
	}
	disconnect()
})
</script>
