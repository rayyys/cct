<!--
  手机端对话模板（视口 < 1024px）
  - 消息区用 scroll-view 内部滚动（自动滚到底靠 scroll-into-view 哨兵）
  - 顶栏：发起新会话（左）+ 居中标题 + 连接状态（右）
  - 底部悬浮输入胶囊（绝对定位在页面底部）
  会话状态与交互由 pages/chat/index.vue 通过 props / emits 驱动，本文件只负责模板与样式
-->
<template>
	<view class="chat-page">
		<view class="top-bar" :style="{ paddingTop: statusBarHeight + 'px' }">
			<view class="top-bar-inner">
				<!-- 最左侧发起新会话：协议无删除会话接口，这里只是换一个新 session_id，旧会话仍留在后端 -->
				<view class="new-session-btn" :class="{ disabled: resetting }" @click="emit('new-session')">
					<text class="new-session-text">{{ resetting ? '创建中…' : '发起新会话' }}</text>
				</view>
				<text class="top-title"></text>
				<view class="top-right">
					<view class="conn-tag" :class="connClass" @click="emit('reconnect')">
						<view class="conn-dot"></view>
						<text class="conn-text">{{ connText }}</text>
					</view>
					<!-- 定位状态：采没采到、精确还是城市级原本在页面上一个字都没有，现在摊到顶栏，点一下手动重采 -->
					<view class="loc-tag" :class="locClass" @click="emit('loc-refresh')">
						<view class="loc-dot"></view>
						<text class="loc-text">{{ locText }}</text>
					</view>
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
				<view class="welcome-title">你好，我是沧充停助手·{{ SIDE_LABEL }}</view>
				<view class="welcome-desc">可以问我地点、搜索周边充电站，让我为你规划驾车路线</view>
				<view class="demo-cards">
					<view
						v-for="(card, index) in demoCards"
						:key="index"
						class="demo-card"
						@click="emit('send-text', card.prompt)"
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
					@location-submit="(text, location) => emit('location-submit', text, location)"
					@retry="m => emit('retry', m)"
					@suggest="text => emit('send-text', text)"
				/>
			</view>
			<view id="chat-bottom" class="chat-bottom-sentinel"></view>
		</scroll-view>

		<!-- 底部输入区：圆角容器把输入框与发送按钮包成一行 -->
		<view class="input-bar">
			<view class="input-shell">
				<textarea
					v-model="inputText"
					class="chat-input"
					:disabled="!ready"
					:maxlength="-1"
					:auto-height="true"
					:show-confirm-bar="false"
					confirm-type="send"
					placeholder="请在此处输入问题"
					placeholder-class="input-placeholder"
					@confirm="emit('send')"
				/>
				<view
					v-if="active"
					class="send-btn stop"
					:class="{ dim: state.runStatus === 'cancelling' }"
					@click="emit('stop')"
				>
					<view class="stop-square"></view>
				</view>
				<view v-else class="send-btn" :class="{ disabled: !ready || !inputText.trim() }" @click="emit('send')">
					<el-icon class="send-icon"><Top /></el-icon>
				</view>
			</view>
		</view>
	</view>
</template>

<script setup>
import { ref, computed, nextTick, onMounted } from 'vue'
import { LocationFilled, Top } from '@element-plus/icons-vue'
import MessageItem from './MessageItem.vue'
import AgentMark from '../common/AgentMark.vue'
import { SIDE_LABEL } from '../../utils/side.js'

const props = defineProps({
	/** 会话状态（chatStore 创建，父页面持有） */
	state: { type: Object, required: true },
	ready: { type: Boolean, default: false },
	active: { type: Boolean, default: false },
	resetting: { type: Boolean, default: false },
	connText: { type: String, default: '' },
	connClass: { type: String, default: '' },
	locText: { type: String, default: '' },
	locClass: { type: String, default: '' },
	demoCards: { type: Array, default: () => [] }
})

const emit = defineEmits(['new-session', 'reconnect', 'loc-refresh', 'send', 'send-text', 'location-submit', 'retry', 'stop'])

/** 输入框文本：与父页面双向绑定 */
const inputText = defineModel('inputText', { type: String, default: '' })

/** 状态栏高度（App 端沉浸式） */
const statusBarHeight = ref(0)
try {
	const sys = uni.getSystemInfoSync()
	statusBarHeight.value = sys.statusBarHeight || 0
} catch (e) {
	statusBarHeight.value = 0
}

const scrollIntoId = ref('')
/** 流式期间关闭跟随滚动动画，避免节流窗口短于动画时长造成抖动 */
const scrollAnimated = computed(() => !props.active)

/** 滚到消息列表底部：先清空再赋值，保证连续滚动也能重新触发 */
function scrollToBottom() {
	nextTick(() => {
		scrollIntoId.value = ''
		setTimeout(() => {
			scrollIntoId.value = 'chat-bottom'
		}, 30)
	})
}

onMounted(() => {
	if (props.state.messages.length) scrollToBottom()
})

defineExpose({ scrollToBottom })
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

/* 顶部栏 */
.top-bar {
	background: rgba(255, 255, 255, 0.96);
	backdrop-filter: blur(10px);
	z-index: 10;
	flex-shrink: 0;
}

.top-bar-inner {
	height: 100rpx;
	/* 三列网格：两侧各占 1fr，标题才能真居中，不会被左右宽度差推偏；
	   中间列用 minmax(0, auto)，窄屏下标题可被压缩而不是把右侧胶囊挤到换行 */
	display: grid;
	grid-template-columns: 1fr minmax(0, auto) 1fr;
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
	/* 极窄屏下让位给两颗胶囊，宁可标题省略号也不能把胶囊挤成两行 */
	display: block;
	min-width: 0;
	overflow: hidden;
	text-overflow: ellipsis;
}

/* 右侧两颗胶囊（连接状态 + 定位状态）抱团：标题仍靠三列网格居中，不受两颗宽度差影响 */
.top-right {
	justify-self: end;
	display: flex;
	align-items: center;
	gap: 12rpx;
}

.conn-tag {
	display: flex;
	align-items: center;
	flex-shrink: 0;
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

/* 定位胶囊：与连接状态同规格，只多一个「城市级」的橙色档 */
.loc-tag {
	display: flex;
	align-items: center;
	flex-shrink: 0;
	gap: 8rpx;
	padding: 8rpx 20rpx;
	border-radius: 28rpx;
	background: #ffffff;
	border: 2rpx solid #E3E6EA;
}

.loc-dot {
	width: 12rpx;
	height: 12rpx;
	border-radius: 50%;
	background: #A8AEB8;
}

.loc-tag.online .loc-dot {
	background: #00B42A;
}

.loc-tag.coarse .loc-dot {
	background: #FF7D00;
}

.loc-tag.busy .loc-dot {
	background: #4C6FFF;
	animation: dot-blink 1s infinite ease-in-out;
}

.loc-tag.offline .loc-dot {
	background: #F53F3F;
}

.loc-text {
	font-size: var(--fs-aux, 24rpx);
	color: #4E5969;
	white-space: nowrap;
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
	/* Ask 模式（参考图二）：发送锁定右下角（flex-end），多行时不再随文字块居中而“错位”；
	   min-height 取发送按钮高（60rpx），使单行文字与按钮同轴居中 */
	align-items: flex-end;
	gap: 14rpx;
	min-height: 60rpx;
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
	/* 单行居中、多行靠顶：textarea 居中（center）使空态/单行与发送按钮同轴；
	   输入多行时 auto-height 向下生长填满容器，视觉上自然回到顶部对齐，
	   发送按钮始终锚右下角，不会再压在文字中间 */
	align-self: center;
	min-height: 44rpx;
	max-height: 280rpx;
	background: transparent;
	font-size: var(--fs-body, 32rpx);
	color: #000000;
	line-height: 44rpx;
}

/* auto-height 会把内层 wrapper 的 inline 高度撑到内容全高（无视 .chat-input 的 max-height），
   导致超长文本溢出胶囊。这里给 wrapper 补 max-height 封顶；
   内层真 textarea 被 uni 的 auto-height JS 写了行内 overflow-y:hidden，必须用
   !important 覆盖才能出竖向滚动条。类名选择器不会被编译期转成 uni-textarea，:deep 能命中。 */
:deep(.uni-textarea-wrapper) {
	max-height: 280rpx;
}
:deep(.uni-textarea-textarea) {
	overflow-y: auto !important;
}
/* 自定义细竖向滚动条：Chromium 默认是悬浮式（不滚动就隐藏），
   显式定义 ::-webkit-scrollbar 才会强制常驻可见，与参考图一致 */
:deep(.uni-textarea-textarea::-webkit-scrollbar) {
	width: 10rpx;
}
:deep(.uni-textarea-textarea::-webkit-scrollbar-track) {
	background: transparent;
}
:deep(.uni-textarea-textarea::-webkit-scrollbar-thumb) {
	background: #C6CBD4;
	border-radius: 5rpx;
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
