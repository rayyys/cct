<!--
  对话主页面（单会话）
  - 顶部栏：发起新会话（最左）+ 居中标题 + 连接状态（无图标）
  - 中部消息流：空对话欢迎态（示例提问）/ 消息列表，自动滚动到最新
  - 底部输入区：输入框 + 发送；运行中变为「停止」（调用取消接口，不是仅断开 SSE）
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
				<view class="welcome-desc">可以问我地点、搜索周边，或让我为你规划驾车路线。规划路线需要你的出发位置时，我会向你请求定位。</view>
				<view class="demo-cards">
					<view
						v-for="(card, index) in demoCards"
						:key="index"
						class="demo-card"
						@click="onSendText(card.prompt)"
					>
						<el-icon class="demo-card-icon"><LocationFilled /></el-icon>
						<view class="demo-card-texts">
							<text class="demo-card-label">{{ card.label }}</text>
						</view>
					</view>
				</view>
			</view>

			<!-- 消息列表 -->
			<view v-else class="message-list">
				<MessageItem
					v-for="msg in state.messages"
					:key="msg.id"
					:message="msg"
					@location-submit="onLocationSubmit"
					@retry="onRetry"
				/>
			</view>
			<view id="chat-bottom" class="chat-bottom-sentinel"></view>
		</scroll-view>

		<!-- 底部输入区 -->
		<view class="input-bar">
			<input
				v-model="inputText"
				class="chat-input"
				:disabled="!ready"
				confirm-type="send"
				placeholder="输入问题，例如：从我的位置导航到北京大学"
				placeholder-class="input-placeholder"
				@confirm="onSend"
			/>
			<view v-if="active" class="send-btn stop" @click="onStop">
				<view class="stop-square"></view>
				<text class="send-text">{{ state.runStatus === 'cancelling' ? '取消中' : '停止' }}</text>
			</view>
			<view v-else class="send-btn" :class="{ disabled: !ready || !inputText.trim() }" @click="onSend">
				<text class="send-text">{{ ready ? '发送' : (loading ? '连接中' : '重连') }}</text>
			</view>
		</view>
	</view>
</template>

<script setup>
import { ref, computed, watch, nextTick } from 'vue'
import { onLoad, onUnload } from '@dcloudio/uni-app'
import { LocationFilled } from '@element-plus/icons-vue'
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

async function onSendText(text) {
	const ok = await send(text)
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
	if (location.approximate) toast('已使用 IP 粗略定位，精度有限')
	const ok = await send(text, location)
	if (ok) scrollToBottom(true)
}

function onRetry(message) {
	// 历史里可拿到原始输入时按原文重试，否则发送通用重试文案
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
	onSendText(text)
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
	background: #FEFEFE;
	position: relative;
}

/* 顶部栏 */
.top-bar {
	background: rgba(254, 254, 254, 0.96);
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
	font-size: 22rpx;
	color: #4E5969;
}

.top-title {
	justify-self: center;
	font-size: 34rpx;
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
	font-size: 22rpx;
	color: #4E5969;
}

/* 消息流：flex 子项占满剩余高度，height:0 保证 scroll-view 正确收缩 */
.chat-scroll {
	flex: 1;
	height: 0;
	width: 100%;
}

.welcome {
	padding: 100rpx 48rpx 60rpx;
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
	font-size: 38rpx;
	font-weight: 600;
	color: #1D2129;
	margin-bottom: 14rpx;
}

.welcome-desc {
	font-size: 25rpx;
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
	font-size: 44rpx;
	color: #F53F3F;
	flex-shrink: 0;
}

.demo-card-texts {
	display: flex;
	flex-direction: column;
	gap: 6rpx;
	min-width: 0;
}

.demo-card-label {
	font-size: 28rpx;
	font-weight: 500;
	color: #1D2129;
}

.message-list {
	padding: 24rpx 28rpx 24rpx;
}

.chat-bottom-sentinel {
	height: 8rpx;
}

/* 底部输入区 */
.input-bar {
	display: flex;
	align-items: center;
	gap: 18rpx;
	padding: 18rpx 28rpx;
	padding-bottom: calc(18rpx + constant(safe-area-inset-bottom));
	padding-bottom: calc(18rpx + env(safe-area-inset-bottom));
	background: rgba(255, 255, 255, 0.96);
	backdrop-filter: blur(10px);
	border-top: 1rpx solid #EBEEF2;
	flex-shrink: 0;
	z-index: 10;
}

.chat-input {
	flex: 1;
	height: 76rpx;
	background: #F2F3F5;
	border-radius: 40rpx;
	padding: 0 32rpx;
	font-size: 27rpx;
	color: #1D2129;
}

.input-placeholder {
	color: #A8AEB8;
}

.send-btn {
	height: 76rpx;
	min-width: 140rpx;
	padding: 0 36rpx;
	border-radius: 40rpx;
	background: linear-gradient(135deg, #4C6FFF, #3B5BE8);
	display: flex;
	align-items: center;
	justify-content: center;
	gap: 10rpx;
	flex-shrink: 0;
	transition: opacity 0.15s ease;
}

.send-btn.disabled {
	opacity: 0.45;
}

.send-btn.stop {
	background: #E5E6EB;
}

.send-btn.stop .send-text {
	color: #4E5969;
}

.stop-square {
	width: 18rpx;
	height: 18rpx;
	background: #86909C;
	border-radius: 4rpx;
}

.send-text {
	color: #ffffff;
	font-size: 27rpx;
	font-weight: 500;
}
</style>
