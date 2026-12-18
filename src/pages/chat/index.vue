<!--
  对话主页面（单会话）
  - 顶部栏：发起新会话（最左）+ 居中标题 + 连接状态（无图标）
  - 中部消息流：空对话欢迎态（示例提问）/ 消息列表，自动滚动到最新
  - 底部输入区：悬浮在消息流之上的白色圆角胶囊（外层 .input-bar 绝对定位、无背景），内嵌输入框 + 右侧圆形发送按钮（蓝底白色上箭头）；运行中按钮变「停止」（调用取消接口，不是仅断开 SSE）；消息列表预留等高的底部留白，最后一条能完全滚到胶囊上方
  - 进入页面：恢复本地会话 → 读取历史重建消息 → 活动运行续订 SSE
-->
<template>
	<view class="chat-page">
		<view class="top-bar" :style="{ paddingTop: statusBarHeight + 'px' }">
			<view class="top-bar-inner">
				<!-- 最左侧发起新会话：协议无删除会话接口，这里只是换一个新 session_id，旧会话仍留在后端 -->
				<view class="new-session-btn" :class="{ disabled: resetting }" @click="onNewSession">
					<text class="new-session-text">{{ resetting ? '创建中…' : '发起新会话' }}</text>
				</view>
				<text class="top-title">沧充停助手</text>
				<view class="conn-tag" :class="connClass" @click="onReconnect">
					<view class="conn-dot"></view>
					<text class="conn-text">{{ connText }}</text>
				</view>
			</view>
		</view>

		<scroll-view
			scroll-y
			class="chat-scroll"
			:scroll-into-view="scrollIntoId"
			:scroll-with-animation="scrollAnimated"
		>
			<!-- 欢迎态 -->
			<view v-if="!state.messages.length" class="welcome">
				<view class="welcome-icon">
					<AgentMark class="welcome-mark" />
				</view>
				<view class="welcome-title">你好，我是沧充停助手</view>
				<view class="welcome-desc">可以问我地点、搜索周边充电站，让我为你规划驾车路线</view>
				<view class="demo-cards">
					<view
						v-for="(card, index) in demoCards"
						:key="index"
						class="demo-card"
						@click="onSendText(card.prompt)"
					>
						<el-icon class="demo-card-icon"><LocationFilled /></el-icon>
						<text class="demo-card-label">{{ card.label }}</text>
					</view>
				</view>
			</view>

			<!-- 消息列表 -->
			<view v-else class="message-list">
				<MessageItem
					v-for="(msg, i) in state.messages"
					:key="msg.id"
					:message="msg"
					:is-latest="i === state.messages.length - 1"
					@location-submit="onLocationSubmit"
					@retry="onRetry"
					@suggest="onSendText"
				/>
			</view>
			<view id="chat-bottom" class="chat-bottom-sentinel"></view>
		</scroll-view>

		<!-- 底部输入区：圆角容器把输入框与发送按钮包成一行 -->
		<view class="input-bar">
			<view class="input-shell">
				<input
					v-model="inputText"
					class="chat-input"
					:disabled="!ready"
					confirm-type="send"
					placeholder="请在此处输入问题"
					placeholder-class="input-placeholder"
					@confirm="onSend"
				/>
				<view
					v-if="active"
					class="send-btn stop"
					:class="{ dim: state.runStatus === 'cancelling' }"
					@click="onStop"
				>
					<view class="stop-square"></view>
				</view>
				<view v-else class="send-btn" :class="{ disabled: !ready || !inputText.trim() }" @click="onSend">
					<el-icon class="send-icon"><Top /></el-icon>
				</view>
			</view>
		</view>
	</view>
</template>

<script setup>
import { ref, computed, watch, nextTick } from 'vue'
import { onLoad, onUnload } from '@dcloudio/uni-app'
import { LocationFilled, Top } from '@element-plus/icons-vue'
import MessageItem from '../../components/chat/MessageItem.vue'
import AgentMark from '../../components/common/AgentMark.vue'
import { useChatSession } from '../../composables/useChatSession.js'

/** 状态栏高度（App 端沉浸式） */
const statusBarHeight = ref(0)
try {
	const sys = uni.getSystemInfoSync()
	statusBarHeight.value = sys.statusBarHeight || 0
} catch (e) {
	statusBarHeight.value = 0
}

const { state, loading, ready, active, init, reset, send, cancel, disconnect, restoreHistory } = useChatSession()

const inputText = ref('')
const scrollIntoId = ref('')
/** 新会话创建中，用于按钮置灰防重复点击 */
const resetting = ref(false)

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

/** 流式期间关闭跟随滚动动画，避免节流窗口短于动画时长造成抖动 */
const scrollAnimated = computed(() => !active.value)

let lastScrollTs = 0
function scrollToBottom(force = false) {
	const now = Date.now()
	if (!force && now - lastScrollTs < 200) return
	lastScrollTs = now
	nextTick(() => {
		scrollIntoId.value = ''
		setTimeout(() => {
			scrollIntoId.value = 'chat-bottom'
		}, 30)
	})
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
	init().then(() => scrollToBottom(true))
})

onUnload(() => {
	disconnect()
})
</script>

<style lang="scss" scoped>
.chat-page {
	/* dvh 跟随移动端可视区变化，不支持的浏览器回退 100vh */
	height: 100vh;
	height: 100dvh;
	display: flex;
	flex-direction: column;
	background: #FFFFFF;
	position: relative;
}

/* PC 端（宽视口）：根容器限宽居中，两侧留白。
   顶栏、消息流与绝对定位的 .input-bar 都在根容器内，随列宽一起收窄 */
@media (min-width: 768px) {
	.chat-page {
		max-width: 750px;
		margin: 0 auto;
	}
}

/* 顶部栏 */
.top-bar {
	background: rgba(255, 255, 255, 0.96);
	backdrop-filter: blur(10px);
	z-index: 10;
	flex-shrink: 0;
}

.top-bar-inner {
	height: 100rpx;
	/* 三列网格：两侧各占 1fr，标题才能真居中，不会被左右宽度差推偏 */
	display: grid;
	grid-template-columns: 1fr auto 1fr;
	align-items: center;
	padding: 0 28rpx;
}

/* 发起新会话：与右侧连接状态同一胶囊规格 */
.new-session-btn {
	justify-self: start;
	display: flex;
	align-items: center;
	padding: 8rpx 20rpx;
	border-radius: 28rpx;
	background: #ffffff;
	border: 2rpx solid #E3E6EA;
	transition: transform 0.12s ease, opacity 0.12s ease;
}

.new-session-btn:active {
	transform: scale(0.96);
	opacity: 0.8;
}

.new-session-btn.disabled {
	opacity: 0.45;
}

.new-session-text {
	font-size: var(--fs-aux, 24rpx);
	color: #4E5969;
}

.top-title {
	justify-self: center;
	font-size: var(--fs-heading, 36rpx);
	font-weight: 600;
	color: #1D2129;
	white-space: nowrap;
}

.conn-tag {
	justify-self: end;
	display: flex;
	align-items: center;
	gap: 8rpx;
	padding: 8rpx 20rpx;
	border-radius: 28rpx;
	background: #ffffff;
	border: 2rpx solid #E3E6EA;
}

.conn-dot {
	width: 12rpx;
	height: 12rpx;
	border-radius: 50%;
	background: #A8AEB8;
}

.conn-tag.online .conn-dot {
	background: #00B42A;
}

.conn-tag.busy .conn-dot {
	background: #4C6FFF;
	animation: dot-blink 1s infinite ease-in-out;
}

.conn-tag.offline .conn-dot {
	background: #F53F3F;
}

@keyframes dot-blink {
	0%,
	100% {
		opacity: 0.3;
	}
	50% {
		opacity: 1;
	}
}

.conn-text {
	font-size: var(--fs-aux, 24rpx);
	color: #4E5969;
}

/* 消息流：flex 子项占满剩余高度，height:0 保证 scroll-view 正确收缩 */
.chat-scroll {
	/* 自成一个层叠上下文：高德地图容器/标记内部的高 z-index 不会跳出消息区
	   盖到悬浮的输入胶囊上（.chat-scroll 自身 z-index 0，低于 .input-bar 的 10） */
	position: relative;
	z-index: 0;
	flex: 1;
	height: 0;
	width: 100%;
}

.welcome {
	padding: 100rpx 48rpx 60rpx;
	padding-bottom: calc(220rpx + constant(safe-area-inset-bottom));
	padding-bottom: calc(220rpx + env(safe-area-inset-bottom));
	display: flex;
	flex-direction: column;
	align-items: center;
}

.welcome-icon {
	width: 108rpx;
	height: 108rpx;
	border-radius: 50%;
	background: linear-gradient(135deg, #6E85FF, #4C6FFF);
	color: #ffffff;
	display: flex;
	align-items: center;
	justify-content: center;
	box-shadow: 0 12rpx 32rpx rgba(76, 111, 255, 0.35);
	margin-bottom: 32rpx;
}

/* 欢迎态大图标内的品牌标识图形 */
.welcome-mark {
	width: 76rpx;
	height: 76rpx;
}

.welcome-title {
	font-size: var(--fs-display, 40rpx);
	font-weight: 600;
	color: #1D2129;
	margin-bottom: 14rpx;
}

.welcome-desc {
	font-size: var(--fs-control, 28rpx);
	color: #86909C;
	text-align: center;
	line-height: 1.6;
	margin-bottom: 40rpx;
}

.demo-cards {
	width: 100%;
	display: flex;
	flex-direction: column;
	gap: 20rpx;
}

.demo-card {
	display: flex;
	align-items: center;
	gap: 22rpx;
	background: #ffffff;
	border-radius: 20rpx;
	padding: 28rpx 30rpx;
	box-shadow: 0 4rpx 16rpx rgba(31, 45, 61, 0.05);
	transition: transform 0.12s ease;
}

.demo-card:active {
	transform: scale(0.98);
}

.demo-card-icon {
	font-size: var(--fs-icon, 44rpx);
	color: #F53F3F;
	flex-shrink: 0;
}

.demo-card-label {
	font-size: var(--fs-subtitle, 30rpx);
	font-weight: 500;
	color: #1D2129;
	min-width: 0;
}

.message-list {
	padding: 24rpx 28rpx;
	/* 胶囊悬浮在列表之上，留白取「胶囊高 + 输入区上下内边距 + 一点余量」，最后一条消息才能滚到胶囊上方 */
	padding-bottom: calc(220rpx + constant(safe-area-inset-bottom));
	padding-bottom: calc(220rpx + env(safe-area-inset-bottom));
}

.chat-bottom-sentinel {
	height: 8rpx;
}

/* 底部输入区：绝对定位悬浮在消息流之上（不再占据 flex 高度把对话顶上去），
   自身不铺背景；pointer-events 交给 .input-shell，两侧的透明区不拦截列表滑动 */
.input-bar {
	position: absolute;
	left: 0;
	right: 0;
	bottom: 0;
	padding: 16rpx 24rpx;
	/* 离屏幕底留一段空间：胶囊不贴底，下沿投影也有地方展开 */
	padding-bottom: calc(24rpx + constant(safe-area-inset-bottom));
	padding-bottom: calc(24rpx + env(safe-area-inset-bottom));
	background: transparent;
	z-index: 10;
	pointer-events: none;
}

.input-shell {
	pointer-events: auto;
	position: relative;
	z-index: 1;
	display: flex;
	align-items: center;
	gap: 14rpx;
	min-height: 80rpx;
	/* 上下与右侧留白放宽（左侧保持 26rpx 不靠文字太边）；.input-shell 为 content-box，
	   实际高度 = min-height + 上下 padding + 边框 */
	padding: 16rpx 20rpx 16rpx 26rpx;
	background: #FFFFFF;
	border: 2rpx solid #ECEDEF;
	border-radius: 40rpx;
	/* 两层阴影叠加（轻、贴）：y 偏移取小正值，投影仍偏下但倾斜角度比之前靠上，
	   上侧也能分到一点；blur 仍紧贴 offset，10px 外散尽 */
	box-shadow:
		0 5rpx 10rpx rgba(31, 45, 61, 0.17),
		0 1rpx 4rpx rgba(31, 45, 61, 0.13);
}

.chat-input {
	flex: 1;
	min-width: 0;
	height: 60rpx;
	background: transparent;
	font-size: var(--fs-body, 32rpx);
	color: #000000;
}

.input-placeholder {
	color: #A8AEB8;
}

/* 圆形图标按钮：发送与停止同为 #0265FE 底，靠白色箭头 / 白色方块区分 */
.send-btn {
	width: 60rpx;
	height: 60rpx;
	border-radius: 50%;
	background: #0265FE;
	display: flex;
	align-items: center;
	justify-content: center;
	flex-shrink: 0;
	transition: opacity 0.15s ease, transform 0.12s ease;
}

.send-btn:active {
	transform: scale(0.94);
}

.send-btn.disabled {
	opacity: 0.4;
}

.send-btn.stop.dim {
	opacity: 0.55;
}

.send-icon {
	/* el-icon 尺寸跟 font-size，颜色靠 fill:currentColor 继承 */
	font-size: var(--fs-iconBtn, 36rpx);
	color: #FFFFFF;
}

.stop-square {
	width: 20rpx;
	height: 20rpx;
	background: #FFFFFF;
	border-radius: 4rpx;
}
</style>
